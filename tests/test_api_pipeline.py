"""Pha 3: pipeline CRM. Quy tắc stage thuần, phạm vi theo chủ sở hữu, đổi stage ghi hoạt động, chuyển chủ ghi lịch sử phân công, đồng bộ khách thật."""
import pytest
from sqlalchemy import text

from services.api.pipeline.service import STAGES, auto_target, fact_stage
from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401


def test_fact_stage_picks_highest_proof():
    assert fact_stage(False, False, False) == 'registered'
    assert fact_stage(True, False, False) == 'verified'
    assert fact_stage(True, True, False) == 'funded'
    assert fact_stage(False, False, True) == 'active'


def test_auto_target_only_moves_forward_and_revives_inactive():
    assert auto_target('contacted', 'registered') == 'registered'
    assert auto_target('funded', 'verified') is None  # không kéo lùi card đã đặt tay
    assert auto_target('active', 'active') is None
    assert auto_target('inactive', 'verified') is None  # khách ngủ đông chưa nạp, không tự sống lại
    assert auto_target('inactive', 'funded') == 'funded'
    assert auto_target('interested', 'registered', 'registered') is None  # chưa có dữ kiện mới
    assert auto_target('registered', 'funded', 'registered') == 'funded'
    assert len(set(STAGES)) == 8


@pytest.fixture
def tc(make_client, world):
    with world['engine'].begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
        for t in ('teams', 'departments'):
            c.execute(text(f'TRUNCATE TABLE {t}'))
        c.execute(text('DELETE FROM branches WHERE id > 1'))
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))
        c.execute(text("INSERT INTO departments (id, branch_id, code, name) VALUES (1, 1, 'D', 'D')"))
        c.execute(text("INSERT INTO teams (id, department_id, code, name) VALUES (1, 1, 'T', 'T')"))
    for n, (role, uid) in {'tl': ('team_leader', 20), 's1': ('sales', 21), 's2': ('sales', 22), 'out': ('sales', 23)}.items():
        add_user(world, n, role, uid)
    with world['engine'].begin() as c:
        for uid, team in [(20, 1), (21, 1), (22, 1), (23, None)]:
            c.execute(text('INSERT INTO staff_profiles (user_id, branch_id, department_id, team_id) VALUES (:u, 1, :d, :t)'), {'u': uid, 'd': 1 if team else None, 't': team})
    return make_client()


def lead(tc, who, name='Khách A', **kw):
    r = tc.post('/v1/pipeline/leads', json={'full_name': name, **kw}, headers=bearer(tc, who))
    assert r.status_code == 201, r.text
    return r.json()['id']


def cards(tc, who):
    r = tc.get('/v1/pipeline/board', headers=bearer(tc, who))
    assert r.status_code == 200, r.text
    return {c['id']: c for col in r.json()['stages'] for c in col['cards']}


def test_sales_sees_only_own_cards_and_leader_sees_team(tc):
    a, b, o = lead(tc, 's1', 'Khách A'), lead(tc, 's2', 'Khách B'), lead(tc, 'out', 'Khách O')
    assert a in cards(tc, 's1') and b not in cards(tc, 's1') and o not in cards(tc, 's1')
    seen = cards(tc, 'tl')
    assert a in seen and b in seen and o not in seen
    assert o in cards(tc, 'admin')


def test_stage_change_any_direction_writes_activity_and_scope_blocks_others(tc):
    a = lead(tc, 's1')
    assert tc.patch(f'/v1/pipeline/leads/{a}', json={'stage': 'funded'}, headers=bearer(tc, 's1')).json()['changed'] is True
    assert tc.patch(f'/v1/pipeline/leads/{a}', json={'stage': 'contacted'}, headers=bearer(tc, 's1')).status_code == 200  # quay lại được
    assert tc.patch(f'/v1/pipeline/leads/{a}', json={'stage': 'active'}, headers=bearer(tc, 's2')).status_code == 403
    acts = tc.get(f'/v1/pipeline/leads/{a}/activities', headers=bearer(tc, 's1')).json()
    assert [x['to_value'] for x in acts if x['kind'] == 'stage_change'] == ['contacted', 'funded']


def test_only_assigners_can_transfer_and_target_must_be_in_scope(tc):
    a = lead(tc, 's1')
    assert tc.put(f'/v1/pipeline/leads/{a}/owner', json={'owner_user_id': 22}, headers=bearer(tc, 's1')).status_code == 403  # sales không có pipeline.assign
    assert tc.put(f'/v1/pipeline/leads/{a}/owner', json={'owner_user_id': 22}, headers=bearer(tc, 'tl')).json()['changed'] is True
    assert tc.put(f'/v1/pipeline/leads/{a}/owner', json={'owner_user_id': 23}, headers=bearer(tc, 'tl')).status_code == 403  # ngoài nhóm
    assert a in cards(tc, 's2') and a not in cards(tc, 's1')


def test_duplicate_email_is_409(tc):
    lead(tc, 's1', 'Khách A', email='dup@example.com')
    assert tc.post('/v1/pipeline/leads', json={'full_name': 'Khách B', 'email': 'DUP@example.com'}, headers=bearer(tc, 's2')).status_code == 409


def test_clients_enter_pipeline_and_owner_change_writes_assignment_history(tc, world):
    c1 = world['ids']['c1']
    with world['engine'].begin() as c:
        c.execute(text('UPDATE client_profiles SET assigned_to = 21 WHERE user_id = :u'), {'u': c1})
    seen = cards(tc, 's1')
    mine = [x for x in seen.values() if x['client_user_id'] == c1]
    assert mine and mine[0]['stage'] in ('registered', 'verified')
    r = tc.put(f"/v1/pipeline/leads/{mine[0]['id']}/owner", json={'owner_user_id': 22, 'reason': 'đổi người'}, headers=bearer(tc, 'tl'))
    assert r.status_code == 200, r.text
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT assigned_to FROM client_profiles WHERE user_id = :u'), {'u': c1}).scalar() == 22
        rows = c.execute(text('SELECT owner_user_id, status, effective_to IS NULL FROM client_assignments WHERE client_user_id = :u ORDER BY id'), {'u': c1}).all()
    assert [(r[0], r[1], bool(r[2])) for r in rows][-1] == (22, 'transferred', True)
    assert not rows[-2][2] if len(rows) > 1 else True


def test_funding_advances_stage_but_manual_stage_is_not_pulled_back(tc, world):
    c1 = world['ids']['c1']
    with world['engine'].begin() as c:
        c.execute(text('UPDATE client_profiles SET assigned_to = 21 WHERE user_id = :u'), {'u': c1})
    card = next(x for x in cards(tc, 's1').values() if x['client_user_id'] == c1)
    tc.patch(f"/v1/pipeline/leads/{card['id']}", json={'stage': 'interested'}, headers=bearer(tc, 's1'))
    assert cards(tc, 's1')[card['id']]['stage'] == 'interested'  # kéo tay xuống thấp hơn dữ kiện thì giữ nguyên, chưa có dữ kiện mới
    with world['engine'].begin() as c:
        c.execute(text("INSERT INTO funding_requests (user_id, kind, amount, status, idempotency_key, decided_by, decided_at) VALUES (:u, 'deposit', 100, 'completed', 'k1', 1, NOW(3))"), {'u': c1})
    assert cards(tc, 's1')[card['id']]['stage'] == 'funded'
