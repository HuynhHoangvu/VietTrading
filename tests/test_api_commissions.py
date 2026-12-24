"""Pha 5: vòng đời plan (nháp, kích hoạt bốn mắt, khóa, phiên bản mới), gán plan cho IB, duyệt dòng hoa hồng chờ."""
import pytest
from sqlalchemy import text

from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401

PLAN = {'plan_key': 'std', 'name': 'Chuẩn', 'calc_type': 'per_lot', 'budget_per_lot': '5', 'rules': [{'level': 1, 'rate': '3.00'}, {'level': 2, 'rate': '1.50'}]}


@pytest.fixture
def tc(make_client, world):
    add_user(world, 'boss', 'super_admin', 30)
    return make_client()


def mk(tc, who='manager', **kw):
    r = tc.post('/v1/commission/plans', json={**PLAN, **kw}, headers=bearer(tc, who))
    assert r.status_code == 201, r.text
    return r.json()['id']


def test_creator_cannot_activate_own_plan_but_another_person_can(tc):
    pid = mk(tc)
    assert tc.post(f'/v1/commission/plans/{pid}/activate', json={}, headers=bearer(tc, 'manager')).status_code == 403
    assert tc.post(f'/v1/commission/plans/{pid}/activate', json={}, headers=bearer(tc, 'boss')).status_code == 200
    assert tc.post(f'/v1/commission/plans/{pid}/activate', json={}, headers=bearer(tc, 'admin')).status_code == 409  # đã active


def test_invalid_plan_cannot_activate_and_active_plan_is_locked(tc):
    bad = mk(tc, budget_per_lot='4')
    r = tc.post(f'/v1/commission/plans/{bad}/activate', json={}, headers=bearer(tc, 'boss'))
    assert r.status_code == 422 and r.json()['code'] == 'plan_invalid'
    ok = mk(tc, plan_key='ok')
    tc.post(f'/v1/commission/plans/{ok}/activate', json={}, headers=bearer(tc, 'boss'))
    assert tc.put(f'/v1/commission/plans/{ok}', json={'name': 'Đổi tên'}, headers=bearer(tc, 'manager')).status_code == 409


def test_new_version_activation_archives_old_and_moves_assigned_ibs(tc, world):
    v1 = mk(tc)
    tc.post(f'/v1/commission/plans/{v1}/activate', json={}, headers=bearer(tc, 'boss'))
    ib = world['ids']['ib1']
    assert tc.put(f'/v1/commission/ib/{ib}/plan', json={'plan_id': v1}, headers=bearer(tc, 'manager')).status_code == 200
    v2 = tc.post(f'/v1/commission/plans/{v1}/new-version', headers=bearer(tc, 'manager')).json()
    assert v2['version'] == 2 and v2['status'] == 'draft'
    assert tc.post(f"/v1/commission/plans/{v2['id']}/activate", json={}, headers=bearer(tc, 'boss')).status_code == 200
    plans = {p['id']: p for p in tc.get('/v1/commission/plans', headers=bearer(tc, 'manager')).json()}
    assert plans[v1]['status'] == 'archived' and plans[v2['id']]['status'] == 'active' and plans[v2['id']]['assigned'] == 1
    assert tc.put(f'/v1/commission/ib/{ib}/plan', json={'plan_id': v1}, headers=bearer(tc, 'manager')).status_code == 422  # không gán plan đã lưu trữ


def test_pending_entry_review_and_reverse_rules(tc, world):
    ib = world['ids']['ib1']
    with world['engine'].begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))  # không dựng cả chuỗi order/position/trade chỉ để thử luật duyệt
        c.execute(text("INSERT INTO commissions (id, trade_id, ib_user_id, lots, rate, amount, status) VALUES (1, 1, :i, 1, 3, 3, 'pending'), (2, 2, :i, 1, 3, 3, 'accrued')"), {'i': ib})
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))
    assert tc.post('/v1/commission/entries/1/review', json={'decision': 'approve'}, headers=bearer(tc, 'manager')).json()['status'] == 'accrued'
    assert tc.post('/v1/commission/entries/1/review', json={'decision': 'reject'}, headers=bearer(tc, 'manager')).status_code == 409  # đã duyệt rồi
    assert tc.post('/v1/commission/entries/2/reverse', json={'reason': 'giao dịch lỗi'}, headers=bearer(tc, 'manager')).json()['status'] == 'reversed'
    mine = tc.get('/v1/commission/entries/mine', headers=bearer(tc, 'ib1')).json()
    assert mine['total'] == 2
