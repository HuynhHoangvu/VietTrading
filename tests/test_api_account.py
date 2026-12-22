"""Hồ sơ và bảo mật của chính người dùng: sửa họ tên/điện thoại, đổi mật khẩu, đăng xuất thiết bị khác. MySQL+Redis thật (Docker)."""
import pytest
from sqlalchemy import text

from test_api_signup import STRONG, api, reg  # noqa: F401
from test_api_trading_env import check, infra, make_client, q, tw, world  # noqa: F401

NEW = 'Mat-khau-moi-2027'


def hdr(r):
    return {'Authorization': 'Bearer ' + r.json()['access_token']}


def login(api, pw, email='new.user@example.com'):
    return api.post('/v1/auth/login', json={'email': email, 'password': pw})


def test_update_profile_validates_and_me_returns_phone(api):
    h = hdr(reg(api))
    r = api.patch('/v1/me', json={'full_name': '  Tran Thi B ', 'phone': '+84 912 345 678'}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()['full_name'] == 'Tran Thi B' and r.json()['phone'] == '+84 912 345 678'
    assert api.get('/v1/me', headers=h).json()['phone'] == '+84 912 345 678'
    bad = api.patch('/v1/me', json={'phone': 'abc'}, headers=h)
    assert bad.status_code == 422 and bad.json()['errors'][0]['field'] == 'phone'
    assert api.patch('/v1/me', json={'full_name': 'A'}, headers=h).status_code == 422
    assert api.patch('/v1/me', json={}, headers=h).status_code == 422
    assert api.patch('/v1/me', json={'phone': ''}, headers=h).json()['phone'] is None  # rỗng = xoá
    assert api.patch('/v1/me', json={'full_name': 'X Y'}).status_code == 401
    assert q(api.tw, "SELECT COUNT(*) AS n FROM audit_log WHERE action='user.profile_update'")[0]['n'] == 2


def test_change_password_rules_and_other_sessions_revoked(api):
    first = reg(api)
    second = login(api, STRONG)  # thiết bị khác
    h1, h2 = hdr(first), hdr(second)
    assert api.get('/v1/me', headers=h2).status_code == 200
    wrong = api.post('/v1/me/password', json={'current_password': 'sai-mat-khau-1', 'new_password': NEW}, headers=h1)
    assert wrong.status_code == 422 and wrong.json()['code'] == 'invalid_current_password'
    for pw in ('short1', 'tatcachucaitoi', STRONG):  # ngắn, thiếu số, trùng mật khẩu cũ
        assert api.post('/v1/me/password', json={'current_password': STRONG, 'new_password': pw}, headers=h1).status_code == 422
    ok = api.post('/v1/me/password', json={'current_password': STRONG, 'new_password': NEW}, headers=h1)
    assert ok.status_code == 204, ok.text
    assert login(api, STRONG).status_code == 401 and login(api, NEW).status_code == 200
    assert api.get('/v1/me', headers=h1).status_code == 200      # phiên đang đổi vẫn dùng được
    assert api.get('/v1/me', headers=h2).status_code == 401      # thiết bị kia bị đăng xuất
    assert q(api.tw, "SELECT COUNT(*) AS n FROM audit_log WHERE action='auth.password_change'")[0]['n'] == 1


def test_revoke_other_sessions_keeps_current(api):
    first = reg(api)
    others = [login(api, STRONG) for _ in range(2)]
    h1 = hdr(first)
    r = api.post('/v1/me/sessions/revoke-others', headers=h1)
    assert r.status_code == 200 and r.json() == {'revoked': 2}
    assert api.get('/v1/me', headers=h1).status_code == 200
    assert all(api.get('/v1/me', headers=hdr(o)).status_code == 401 for o in others)
    assert api.post('/v1/me/sessions/revoke-others', headers=h1).json() == {'revoked': 0}
