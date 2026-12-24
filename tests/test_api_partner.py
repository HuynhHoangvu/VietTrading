"""Pha 4: yêu cầu thành IB, xét duyệt bốn mắt, đình chỉ, đổi cây IB có ngày hiệu lực, lịch sử quan hệ, Trader Referral."""
from datetime import datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance.commission import IbNode
from services.api.partner.service import apply_move, chain_at, propose, transition_ok
from services.api.core.errors import ApiError
from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401

N = {1: IbNode(1, None, Decimal(8)), 2: IbNode(2, 1, Decimal(5)), 3: IbNode(3, 2, Decimal(2)), 4: IbNode(4, None, Decimal(9))}


def test_apply_move_with_and_without_subtree():
    assert apply_move(N, 2, 4, True)[3].parent_id == 2  # cây con đi theo
    m = apply_move(N, 2, 4, False)
    assert m[3].parent_id == 1 and m[2].parent_id == 4  # con trực tiếp nối lên cha cũ


def test_propose_rejects_cycle_and_rebate_above_parent():
    with pytest.raises(ApiError) as e:
        propose(N, 1, 3, True)  # 1 dưới 3 là hậu duệ của 1: vòng lặp
    assert e.value.code == 'invalid_ib_tree'
    assert propose(N, 1, 4, True)[1].parent_id == 4  # rebate 8 <= cha mới 9: hợp lệ
    with pytest.raises(ApiError):
        propose(N, 4, 1, True)  # rebate 9 > cha 8


def test_status_transitions():
    assert transition_ok('active', 'suspended') and transition_ok('suspended', 'active') and transition_ok('suspended', 'terminated')
    assert not transition_ok('terminated', 'active') and not transition_ok('rejected', 'active')


@pytest.fixture
def tc(make_client, world):
    add_user(world, 'boss', 'super_admin', 30)
    return make_client()


def apply_ib(tc, who='c1'):
    r = tc.post('/v1/partner/apply', json={'message': 'tôi muốn làm đối tác'}, headers=bearer(tc, who))
    assert r.status_code == 201, r.text


def test_apply_approve_makes_trader_an_ib_with_history_and_role(tc, world):
    apply_ib(tc)
    assert tc.post('/v1/partner/apply', json={}, headers=bearer(tc, 'c1')).status_code == 409
    d = tc.post(f"/v1/partner/applications/{world['ids']['c1']}/decision", json={'decision': 'approve', 'rebate_per_lot': '1.00', 'parent_user_id': world['ids']['ib2']}, headers=bearer(tc, 'manager'))
    assert d.status_code == 200, d.text
    me = tc.get('/v1/partner/me', headers=bearer(tc, 'c1')).json()
    assert me['ib_status'] == 'active' and me['ib']['referral_code']
    with world['engine'].connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM user_roles WHERE user_id = :u AND role_code = 'ib'"), {'u': world['ids']['c1']}).scalar() == 1
        assert c.execute(text('SELECT COUNT(*) FROM ib_relationship_history WHERE user_id = :u AND effective_to IS NULL'), {'u': world['ids']['c1']}).scalar() == 1
        assert c.execute(text('SELECT COUNT(*) FROM ib_closure WHERE descendant_id = :u'), {'u': world['ids']['c1']}).scalar() == 3  # chính nó, ib2, ib1


def test_reject_needs_reason_and_rejected_can_reapply_terminated_cannot(tc, world):
    apply_ib(tc)
    uid = world['ids']['c1']
    assert tc.post(f'/v1/partner/applications/{uid}/decision', json={'decision': 'reject'}, headers=bearer(tc, 'manager')).status_code == 422
    assert tc.post(f'/v1/partner/applications/{uid}/decision', json={'decision': 'reject', 'reason': 'thiếu hồ sơ'}, headers=bearer(tc, 'manager')).status_code == 200
    apply_ib(tc)  # nộp lại được
    tc.post(f'/v1/partner/applications/{uid}/decision', json={'decision': 'approve', 'rebate_per_lot': '1'}, headers=bearer(tc, 'manager'))
    assert tc.post(f'/v1/partner/{uid}/status', json={'status': 'terminated'}, headers=bearer(tc, 'manager')).status_code == 422  # cần lý do
    assert tc.post(f'/v1/partner/{uid}/status', json={'status': 'terminated', 'reason': 'vi phạm'}, headers=bearer(tc, 'manager')).status_code == 200
    assert tc.post('/v1/partner/apply', json={}, headers=bearer(tc, 'c1')).status_code == 409
    assert tc.post(f'/v1/partner/{uid}/status', json={'status': 'active'}, headers=bearer(tc, 'manager')).status_code == 409


def test_client_cannot_review_and_staff_without_permission_cannot_apply(tc, world):
    apply_ib(tc)
    assert tc.post(f"/v1/partner/applications/{world['ids']['c1']}/decision", json={'decision': 'approve', 'rebate_per_lot': '1'}, headers=bearer(tc, 'c2')).status_code == 403
    assert tc.post('/v1/partner/apply', json={}, headers=bearer(tc, 'manager')).status_code == 403


def test_tree_change_four_eyes_and_scheduled_effective_date(tc, world):
    ib2, ib3 = world['ids']['ib2'], world['ids']['ib3']
    future = (datetime.utcnow() + timedelta(days=1)).isoformat() + 'Z'
    r = tc.post('/v1/partner/tree-changes', json={'user_id': ib2, 'new_parent_user_id': ib3, 'effective_at': future}, headers=bearer(tc, 'manager'))
    assert r.status_code == 201, r.text
    rid = r.json()['id']
    assert tc.post(f'/v1/partner/tree-changes/{rid}/decision', json={'decision': 'approve'}, headers=bearer(tc, 'manager')).status_code == 403  # người tạo không tự duyệt
    assert tc.post(f'/v1/partner/tree-changes/{rid}/decision', json={'decision': 'approve'}, headers=bearer(tc, 'boss')).status_code == 200
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT parent_user_id FROM ib_nodes WHERE user_id = :u'), {'u': ib2}).scalar() == world['ids']['ib1']  # chưa tới hạn, cây chưa đổi
    with world['engine'].begin() as c:
        c.execute(text("UPDATE ib_tree_change_requests SET effective_at = NOW(3) - INTERVAL 1 MINUTE WHERE id = :i"), {'i': rid})
    assert tc.get('/v1/partner/tree-changes', headers=bearer(tc, 'manager')).json()[0]['status'] == 'applied'
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT parent_user_id FROM ib_nodes WHERE user_id = :u'), {'u': ib2}).scalar() == ib3
        with Session(world['engine']) as s:
            assert chain_at(s, ib2, datetime.utcnow() + timedelta(minutes=1)) == [ib2, ib3]  # cây tại thời điểm sau hiệu lực


def test_trader_code_registers_referral_without_ib(tc, world):
    code = tc.get('/v1/partner/me', headers=bearer(tc, 'c1')).json()['trader_code']
    body = {'email': 'newbie@example.com', 'password': 'Matkhau-Rat-Dai-9', 'full_name': 'Newbie', 'accept_terms': True, 'referral_code': code}
    assert tc.post('/v1/auth/register', json=body).status_code == 201
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT referrer_user_id FROM trader_referrals')).scalar() == world['ids']['c1']
        assert c.execute(text("SELECT ib_user_id FROM client_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.email = 'newbie@example.com'")).scalar() is None
