import pytest
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from services.api.core.rbac import Principal, assert_user_in_scope, get_db, get_principal, require_roles, visible_user_ids
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401


@pytest.fixture
def tc(make_client):
    c = make_client()
    r = APIRouter(prefix='/v1/t')

    @r.get('/users/{uid}')
    def user(uid: int, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
        assert_user_in_scope(db, p, uid)  # kiểm ở tầng dịch vụ
        return {'id': uid}

    @r.get('/visible')
    def visible(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
        v = visible_user_ids(db, p)
        return {'ids': None if v is None else sorted(v)}

    @r.get('/admin')
    def admin(p: Principal = Depends(require_roles('admin'))):
        return {'ok': True}

    @r.get('/staff')
    def staff(p: Principal = Depends(require_roles('admin', 'manager'))):
        return {'ok': True}

    @r.get('/boom')
    def boom():
        raise RuntimeError('chi-tiet-noi-bo-bi-mat-123')

    c.app.include_router(r)
    return c


def test_client_scope(tc, world):
    i = world['ids']
    h = bearer(tc, 'c1')
    assert tc.get(f"/v1/t/users/{i['c1']}", headers=h).status_code == 200
    r = tc.get(f"/v1/t/users/{i['c2']}", headers=h)
    assert r.status_code == 403 and r.json()['code'] == 'forbidden_scope'
    assert tc.get(f"/v1/t/users/{i['admin']}", headers=h).status_code == 403
    assert tc.get('/v1/t/visible', headers=h).json()['ids'] == [i['c1']]


def test_ib_scope_tree_only(tc, world):
    i = world['ids']
    h1, h2, h3 = bearer(tc, 'ib1'), bearer(tc, 'ib2'), bearer(tc, 'ib3')
    assert tc.get('/v1/t/visible', headers=h1).json()['ids'] == sorted([i['ib1'], i['ib2'], i['c1'], i['c4']])
    assert tc.get('/v1/t/visible', headers=h2).json()['ids'] == sorted([i['ib2'], i['c1']])
    assert tc.get('/v1/t/visible', headers=h3).json()['ids'] == sorted([i['ib3'], i['c2']])
    for target in ('ib1', 'ib3', 'c2', 'c3', 'c4'):
        assert tc.get(f"/v1/t/users/{i[target]}", headers=h2).status_code == 403, target
    assert tc.get(f"/v1/t/users/{i['ib2']}", headers=h1).status_code == 200
    assert tc.get(f"/v1/t/users/{i['ib1']}", headers=h3).status_code == 403


def test_manager_admin_see_all_and_role_gate(tc, world):
    i = world['ids']
    ha, hm, hc, hi = (bearer(tc, n) for n in ('admin', 'manager', 'c1', 'ib1'))
    assert tc.get('/v1/t/visible', headers=ha).json()['ids'] is None
    assert tc.get(f"/v1/t/users/{i['c3']}", headers=hm).status_code == 200
    assert tc.get('/v1/t/admin', headers=ha).status_code == 200
    for h in (hm, hc, hi):
        assert tc.get('/v1/t/admin', headers=h).status_code == 403
    assert tc.get('/v1/t/staff', headers=hm).status_code == 200
    assert tc.get('/v1/t/staff', headers=hc).status_code == 403
    assert tc.get('/v1/t/admin').status_code == 401


def test_demotion_immediate_and_revoked_blocked(tc, world):
    h = bearer(tc, 'admin')
    assert tc.get('/v1/t/admin', headers=h).status_code == 200
    with world['engine'].begin() as c:
        c.execute(text("UPDATE users SET role='client' WHERE email='admin@example.com'"))
    assert tc.get('/v1/t/admin', headers=h).status_code == 403  # claim cũ không còn tác dụng
    tc.post('/v1/auth/logout', headers=h)
    assert tc.get('/v1/t/visible', headers=h).status_code == 401


def test_no_internal_detail_on_500_and_no_validation_echo(tc):
    r = tc.get('/v1/t/boom')
    assert r.status_code == 500 and r.headers['content-type'].startswith('application/problem+json')
    assert 'chi-tiet-noi-bo' not in r.text and 'Traceback' not in r.text
    r = tc.post('/v1/auth/login', json={'email': 'a@b.co', 'password': 'short'})
    assert r.status_code == 422 and r.json()['code'] == 'validation_error' and 'short' not in r.text and r.json()['errors']
    r = tc.get('/v1/khong-co')
    assert r.status_code == 404 and r.headers['content-type'].startswith('application/problem+json')
    assert tc.post('/v1/auth/login', content='{bad', headers={'content-type': 'application/json'}).status_code == 422
