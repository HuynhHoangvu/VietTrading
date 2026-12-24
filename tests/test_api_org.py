"""Pha 2: cây tổ chức nhân sự, điều chuyển có lịch sử, quan hệ báo cáo chống vòng lặp, phạm vi nhóm, phòng, chi nhánh."""
import pytest
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from services.api.core.rbac import Principal, get_db, get_principal, visible_user_ids
from services.api.org.service import unit_chain_ok, would_cycle
from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401


@pytest.fixture
def tc(make_client, world):
    with world['engine'].begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
        for t in ('teams', 'departments'):
            c.execute(text(f'TRUNCATE TABLE {t}'))
        c.execute(text('DELETE FROM branches WHERE id > 1'))
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))
    for n, (role, uid) in {'sup': ('super_admin', 20), 'tl': ('team_leader', 21), 's1': ('sales', 22), 's2': ('sales', 23), 'dm': ('sales_manager', 24), 'bm': ('branch_manager', 25)}.items():
        add_user(world, n, role, uid)
    c = make_client(rl_login_ip=10000, rl_login_email=10000)  # nhiều lần đăng nhập trong một test
    r = APIRouter(prefix='/v1/t')

    @r.get('/visible')
    def visible(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
        v = visible_user_ids(db, p)
        return {'ids': None if v is None else sorted(v)}
    c.app.include_router(r)
    return c


def mk(tc, who, path, **body):
    r = tc.post(f'/v1/org{path}', json=body, headers=bearer(tc, who))
    assert r.status_code == 201, r.text
    return r.json()['id']


def place(tc, who, uid, **body):
    return tc.put(f'/v1/org/staff/{uid}/placement', json=body, headers=bearer(tc, who))


@pytest.fixture
def org(tc):
    """HQ(1) > phòng Kinh doanh > nhóm A, nhóm B. Chi nhánh 2 riêng."""
    d = mk(tc, 'admin', '/branches/1/departments', code='KD', name='Kinh doanh')
    ta, tb = mk(tc, 'admin', f'/departments/{d}/teams', code='A', name='Nhóm A'), mk(tc, 'admin', f'/departments/{d}/teams', code='B', name='Nhóm B')
    b2 = mk(tc, 'admin', '/branches', code='HN', name='Hà Nội')
    return {'dept': d, 'ta': ta, 'tb': tb, 'b2': b2}


def test_pure_cycle_and_chain():
    assert would_cycle({2: 1, 3: 2}, 1, 3) and would_cycle({}, 5, 5) and not would_cycle({2: 1}, 3, 2)
    ok = {'id': 1, 'status': 'active'}
    assert unit_chain_ok(ok, {'id': 2, 'branch_id': 1, 'status': 'active'}, {'id': 3, 'department_id': 2, 'status': 'active'}) is None
    assert unit_chain_ok(ok, {'id': 2, 'branch_id': 9, 'status': 'active'}, None) == 'org_unit_mismatch'
    assert unit_chain_ok(ok, None, {'id': 3, 'department_id': 2, 'status': 'active'}) == 'org_unit_mismatch'
    assert unit_chain_ok({'id': 1, 'status': 'closed'}, None, None) == 'org_unit_closed'


def test_view_vs_manage_permissions(tc, org):
    assert tc.get('/v1/org/tree', headers=bearer(tc, 'manager')).status_code == 200  # manager chỉ xem
    r = tc.post('/v1/org/branches', json={'code': 'X1', 'name': 'Xyz'}, headers=bearer(tc, 'manager'))
    assert r.status_code == 403
    assert tc.get('/v1/org/tree', headers=bearer(tc, 'ib1')).status_code == 403
    assert tc.post('/v1/org/branches', json={'code': 'HN', 'name': 'Trùng mã'}, headers=bearer(tc, 'admin')).json()['code'] == 'org_code_taken'


def test_backfilled_and_unplaced_staff(tc, world, org):
    j = tc.get('/v1/org/tree', headers=bearer(tc, 'admin')).json()
    un = {u['email'] for u in j['unplaced']}
    assert {'admin@example.com', 'manager@example.com', 'tl@example.com'} <= un  # world tạo sau migration nên chưa có hồ sơ
    assert 'c1@example.com' not in un and 'ib1@example.com' not in un  # khách và IB không thuộc cây nhân sự


def test_placement_history_and_rules(tc, world, org):
    i = world['ids']
    assert place(tc, 'admin', i['s1'], branch_id=1, department_id=org['dept'], team_id=org['ta'], job_title='Sales').status_code == 200
    again = place(tc, 'admin', i['s1'], branch_id=1, department_id=org['dept'], team_id=org['ta'], job_title='Sales').json()
    assert again['changed'] is False
    assert place(tc, 'admin', i['s1'], branch_id=1, department_id=org['dept'], team_id=org['tb'], reason='đổi nhóm').json()['changed'] is True
    h = tc.get(f"/v1/org/staff/{i['s1']}/history", headers=bearer(tc, 'admin')).json()
    assert [x['team_id'] for x in h['placements']] == [org['ta'], org['tb']] and h['placements'][0]['effective_to'] and h['placements'][1]['effective_to'] is None
    assert place(tc, 'admin', i['s1'], branch_id=org['b2'], department_id=org['dept']).json()['code'] == 'org_unit_mismatch'  # phòng thuộc chi nhánh khác
    assert place(tc, 'admin', i['s1'], branch_id=1, team_id=org['ta']).json()['code'] == 'org_unit_mismatch'  # nhóm cần có phòng
    assert place(tc, 'admin', i['c1'], branch_id=1).json()['code'] == 'not_employee'
    assert place(tc, 'admin', i['ib1'], branch_id=1).json()['code'] == 'not_employee'
    assert place(tc, 'admin', i['admin'], branch_id=1).json()['code'] == 'self_change_forbidden'
    assert place(tc, 'manager', i['s1'], branch_id=1).status_code == 403


def test_reporting_line_cycle_and_history(tc, world, org):
    i = world['ids']
    for n in ('tl', 's1', 's2'):
        assert place(tc, 'admin', i[n], branch_id=1, department_id=org['dept'], team_id=org['ta']).status_code == 200
    put = lambda u, m: tc.put(f"/v1/org/staff/{i[u]}/manager", json={'manager_user_id': i[m] if m else None}, headers=bearer(tc, 'admin'))  # noqa: E731
    assert put('s1', 'tl').json()['changed'] is True and put('s1', 'tl').json()['changed'] is False
    assert put('tl', 's1').json()['code'] == 'org_cycle'  # tl > s1 > tl
    assert put('tl', 'tl').status_code in (409, 422)
    assert put('s1', 's2').json()['changed'] is True  # đổi quản lý: dòng cũ được đóng
    assert put('s1', None).json()['manager_user_id'] is None
    lines = tc.get(f"/v1/org/staff/{i['s1']}/history", headers=bearer(tc, 'admin')).json()['reporting_lines']
    assert [x['manager_user_id'] for x in lines] == [i['tl'], i['s2']] and all(x['effective_to'] for x in lines)
    assert put('s1', 'c1').json()['code'] == 'not_employee'
    assert put('s2', 'dm').json()['code'] == 'org_unit_mismatch'  # dm chưa được xếp vào đơn vị


def test_tree_scope_by_team_department_branch(tc, world, org):
    i = world['ids']
    place(tc, 'admin', i['tl'], branch_id=1, department_id=org['dept'], team_id=org['ta'])
    place(tc, 'admin', i['s1'], branch_id=1, department_id=org['dept'], team_id=org['ta'])
    place(tc, 'admin', i['s2'], branch_id=1, department_id=org['dept'], team_id=org['tb'])
    place(tc, 'admin', i['dm'], branch_id=1, department_id=org['dept'])
    place(tc, 'admin', i['bm'], branch_id=1)

    def names(who):
        j = tc.get('/v1/org/tree', headers=bearer(tc, who)).json()
        ms = []
        for b in j['branches']:
            ms += [m['email'] for m in b['members']]
            for d in b['departments']:
                ms += [m['email'] for m in d['members']]
                for t in d['teams']:
                    ms += [m['email'] for m in t['members']]
        return sorted(ms), j
    ms, j = names('tl')
    assert ms == ['s1@example.com', 'tl@example.com'] and j['unplaced'] == []  # nhóm A thôi, không thấy nhóm B
    ms, _ = names('dm')
    assert ms == ['dm@example.com', 's1@example.com', 's2@example.com', 'tl@example.com']  # cả phòng
    ms, _ = names('bm')
    assert len(ms) == 5  # cả chi nhánh 1
    assert tc.get(f"/v1/org/staff/{i['s2']}/history", headers=bearer(tc, 'tl')).status_code == 403  # ngoài nhóm
    assert tc.get(f"/v1/org/staff/{i['s1']}/history", headers=bearer(tc, 'tl')).status_code == 200


def test_data_scope_follows_org(tc, world, org):
    i = world['ids']
    for n, t in (('tl', 'ta'), ('s1', 'ta'), ('s2', 'tb')):
        place(tc, 'admin', i[n], branch_id=1, department_id=org['dept'], team_id=org[t])
    place(tc, 'admin', i['dm'], branch_id=1, department_id=org['dept'])
    place(tc, 'admin', i['bm'], branch_id=1)
    with world['engine'].begin() as c:
        c.execute(text('UPDATE client_profiles SET assigned_to = :a WHERE user_id = :u'), {'a': i['s1'], 'u': i['c1']})
        c.execute(text('UPDATE client_profiles SET assigned_to = :a WHERE user_id = :u'), {'a': i['s2'], 'u': i['c2']})
    vis = lambda who: tc.get('/v1/t/visible', headers=bearer(tc, who)).json()['ids']  # noqa: E731
    assert vis('tl') == sorted([i['tl'], i['c1']])  # nhóm A: khách của s1, không có của s2
    assert vis('dm') == sorted([i['dm'], i['c1'], i['c2']])  # cả phòng
    assert vis('s1') == sorted([i['s1'], i['c1']])  # sales chỉ khách được phân công cho mình
    assert i['c2'] in vis('bm') and i['c3'] not in vis('bm')  # chi nhánh: khách của nhân viên trong chi nhánh, không phải khách chưa phân công


def test_close_unit_needs_empty(tc, world, org):
    i = world['ids']
    place(tc, 'admin', i['s1'], branch_id=1, department_id=org['dept'], team_id=org['ta'])
    r = tc.patch(f"/v1/org/teams/{org['ta']}", json={'status': 'closed'}, headers=bearer(tc, 'admin'))
    assert r.status_code == 409 and r.json()['code'] == 'org_unit_not_empty'
    assert tc.patch(f"/v1/org/teams/{org['tb']}", json={'status': 'closed', 'name': 'B cũ'}, headers=bearer(tc, 'admin')).json()['status'] == 'closed'
    assert place(tc, 'admin', i['s2'], branch_id=1, department_id=org['dept'], team_id=org['tb']).json()['code'] == 'org_unit_closed'
    assert tc.patch(f"/v1/org/departments/{org['dept']}", json={'status': 'closed'}, headers=bearer(tc, 'admin')).status_code == 409
