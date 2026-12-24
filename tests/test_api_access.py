"""Pha 1: đa vai trò, quyền theo bảng, phạm vi dữ liệu hợp nhiều vai trò, cấp/thu hồi vai trò, tách trách nhiệm theo người."""
import pytest
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from services.api.core.errors import ApiError
from services.api.core.rbac import Principal, assert_different_person, get_db, get_principal, require_permission, require_roles, visible_user_ids
from test_api_core_env import _HASH, bearer, infra, login, make_client, world  # noqa: F401

NEW = ('super_admin', 'branch_manager', 'sales_manager', 'team_leader', 'sales', 'master_ib', 'finance', 'compliance', 'customer_support', 'auditor')


def add_user(world, name, role, uid):
    with world['engine'].begin() as c:
        c.execute(text('INSERT INTO users (id, email, password_hash, full_name, role) VALUES (:i, :e, :h, :n, :r)'),
                  {'i': uid, 'e': f'{name}@example.com', 'h': _HASH, 'n': name.upper(), 'r': role})
    world['ids'][name] = uid


@pytest.fixture
def tc(make_client, world):
    for n, (role, uid) in {'sup': ('super_admin', 20), 'fin': ('finance', 21), 'aud': ('auditor', 22), 'sal': ('sales', 23), 'adm2': ('admin', 24)}.items():
        add_user(world, n, role, uid)
    c = make_client()
    r = APIRouter(prefix='/v1/t')

    @r.get('/visible')
    def visible(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
        v = visible_user_ids(db, p)
        return {'ids': None if v is None else sorted(v)}

    @r.get('/admin-only')
    def admin_only(p: Principal = Depends(require_roles('admin'))):
        return {'ok': True}

    @r.get('/payouts')
    def payouts(p: Principal = Depends(require_permission('payouts.manage'))):
        return {'ok': True}

    c.app.include_router(r)
    return c


def grant(tc, who, uid, role, **kw):
    return tc.post(f'/v1/staff/users/{uid}/roles', json={'role_code': role, **kw}, headers=bearer(tc, who))


def test_seed_has_all_roles_and_permissions(world):
    with world['engine'].connect() as c:
        codes = {r[0] for r in c.execute(text('SELECT code FROM roles'))}
        assert set(NEW) <= codes and {'admin', 'manager', 'ib', 'client', 'support', 'risk'} <= codes
        empty = [r[0] for r in c.execute(text('SELECT r.code FROM roles r LEFT JOIN role_permissions rp ON rp.role_code = r.code GROUP BY r.code HAVING COUNT(rp.permission_code) = 0'))]
        assert empty == []
        # backfill: mọi người dùng có dòng user_roles theo vai trò chính (world tạo sau migration nên chỉ kiểm cấu trúc)
        assert c.execute(text("SELECT COUNT(*) FROM role_permissions WHERE role_code = 'finance' AND permission_code = 'payouts.manage'")).scalar() == 1


def test_me_access_lists_roles_and_scopes(tc, world):
    j = tc.get('/v1/me/access', headers=bearer(tc, 'ib1')).json()
    assert j['primary_role'] == 'ib' and j['roles'] == ['ib']
    perms = {p['code']: p for p in j['permissions']}
    assert perms['customers.view']['scopes'] == ['network'] and 'roles.manage' not in perms
    adm = {p['code'] for p in tc.get('/v1/me/access', headers=bearer(tc, 'admin')).json()['permissions']}
    assert 'roles.manage' in adm


def test_new_role_has_no_legacy_powers(tc):
    h = bearer(tc, 'aud')  # auditor chỉ đọc
    assert tc.get('/v1/t/admin-only', headers=h).status_code == 403
    assert tc.get('/v1/t/payouts', headers=h).status_code == 403
    assert tc.get('/v1/t/visible', headers=h).json()['ids'] is None  # đọc toàn bộ
    assert grant(tc, 'aud', 3, 'finance').status_code == 403  # không có roles.manage


def test_permission_route_follows_table(tc):
    assert tc.get('/v1/t/payouts', headers=bearer(tc, 'fin')).status_code == 200
    assert tc.get('/v1/t/payouts', headers=bearer(tc, 'manager')).status_code == 200
    assert tc.get('/v1/t/payouts', headers=bearer(tc, 'ib1')).status_code == 403


def test_grant_extra_role_unions_scope_and_is_revocable(tc, world):
    i = world['ids']
    assert tc.get('/v1/t/visible', headers=bearer(tc, 'ib1')).json()['ids'] == sorted([i['ib1'], i['ib2'], i['c1'], i['c4']])
    r = grant(tc, 'admin', i['ib1'], 'finance', note='đối soát cuối tháng')
    assert r.status_code == 201, r.text
    assert tc.get('/v1/me/access', headers=bearer(tc, 'ib1')).json()['roles'] == ['finance', 'ib']
    assert tc.get('/v1/t/visible', headers=bearer(tc, 'ib1')).json()['ids'] is None  # hợp phạm vi: finance thấy tất cả
    assert tc.get('/v1/t/payouts', headers=bearer(tc, 'ib1')).status_code == 200
    assert grant(tc, 'admin', i['ib1'], 'finance').json()['code'] == 'role_already_granted'
    d = tc.delete(f"/v1/staff/users/{i['ib1']}/roles/finance", headers=bearer(tc, 'admin'))
    assert d.status_code == 204
    assert tc.get('/v1/t/visible', headers=bearer(tc, 'ib1')).json()['ids'] == sorted([i['ib1'], i['ib2'], i['c1'], i['c4']])
    hist = tc.get(f"/v1/staff/users/{i['ib1']}/roles", headers=bearer(tc, 'admin')).json()
    assert [x['role_code'] for x in hist['items'] if x['effective_to']] == ['finance']
    with world['engine'].connect() as c:
        acts = [r[0] for r in c.execute(text("SELECT action FROM audit_log WHERE action LIKE 'roles.%' ORDER BY id"))]
    assert acts == ['roles.grant', 'roles.revoke']


def test_grant_expired_role_does_not_count(tc, world):
    i = world['ids']
    r = grant(tc, 'admin', i['ib1'], 'finance', effective_from='2020-01-01T00:00:00', effective_to='2020-02-01T00:00:00')
    assert r.status_code == 201
    assert tc.get('/v1/me/access', headers=bearer(tc, 'ib1')).json()['roles'] == ['ib']
    assert grant(tc, 'admin', i['ib1'], 'finance', effective_from='2026-02-01T00:00:00', effective_to='2026-01-01T00:00:00').status_code == 422


def test_grant_rules(tc, world):
    i = world['ids']
    assert grant(tc, 'admin', i['admin'], 'finance').json()['code'] == 'self_change_forbidden'  # không tự cấp cho mình
    assert grant(tc, 'admin', i['c1'], 'finance').json()['code'] == 'role_not_allowed_for_trader'
    assert grant(tc, 'admin', i['manager'], 'khong_co').json()['code'] == 'role_unknown'
    assert grant(tc, 'admin', i['manager'], 'super_admin').json()['code'] == 'super_admin_only'
    assert grant(tc, 'sup', i['manager'], 'super_admin').status_code == 201  # chỉ Siêu quản trị mới cấp được
    assert grant(tc, 'admin', i['manager'], 'manager').json()['code'] == 'role_already_granted'  # đã là vai trò chính
    assert tc.delete(f"/v1/staff/users/{i['manager']}/roles/manager", headers=bearer(tc, 'admin')).json()['code'] == 'primary_role_locked'
    assert tc.delete(f"/v1/staff/users/{i['manager']}/roles/super_admin", headers=bearer(tc, 'admin')).json()['code'] == 'super_admin_only'
    assert tc.delete(f"/v1/staff/users/{i['manager']}/roles/finance", headers=bearer(tc, 'admin')).status_code == 404


def test_roles_catalogue(tc):
    items = tc.get('/v1/staff/roles', headers=bearer(tc, 'admin')).json()['items']
    assert {x['code'] for x in items} >= set(NEW) and all(x['permission_count'] > 0 for x in items)
    assert tc.get('/v1/staff/roles', headers=bearer(tc, 'manager')).status_code == 403


def test_assigned_scope_for_sales(tc, world):
    i = world['ids']
    with world['engine'].begin() as c:
        c.execute(text('UPDATE client_profiles SET assigned_to = :a WHERE user_id IN (:x, :y)'), {'a': i['sal'], 'x': i['c1'], 'y': i['c3']})
    assert tc.get('/v1/t/visible', headers=bearer(tc, 'sal')).json()['ids'] == sorted([i['sal'], i['c1'], i['c3']])


def test_maker_checker_is_by_person_not_role():
    me = Principal(5, 'admin', 'a@x', '', '', 0, frozenset({'admin', 'super_admin'}))
    with pytest.raises(ApiError) as e:
        assert_different_person(me, 5)  # kể cả Super Admin cũng không tự duyệt yêu cầu của mình
    assert e.value.code == 'self_approval_forbidden'
    assert_different_person(me, 6)
    assert_different_person(me, None)
