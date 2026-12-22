"""2FA TOTP (đăng nhập hai bước, mã khôi phục, chống dùng lại), quên/đặt lại mật khẩu, xác minh và đổi email, xoá tài khoản. MySQL+Redis thật; thư giả qua monkeypatch."""
import hashlib
import time

import pytest
from sqlalchemy import text

from services.api.accountsec import mail
from services.api.core import mfa
from test_api_core_env import USER_PW
from test_api_crm_env import assert_ledger_ok, bearer, check, infra, login, make_client, world  # noqa: F401


@pytest.fixture(autouse=True)
def _ledger_invariant(world):
    yield
    assert_ledger_ok(world['engine'])


@pytest.fixture
def outbox(monkeypatch):
    box = []
    monkeypatch.setattr(mail, 'send', lambda to, subject, body: box.append((to, subject, body)) or True)
    return box


def token_from(body: str) -> str:
    return body.split('token=')[1].split()[0]


def test_totp_rfc6238_vector():
    # RFC 6238 phụ lục B (SHA-1, bí mật "12345678901234567890"), 8 chữ số rút còn 6 cuối
    import base64
    s = base64.b32encode(b'12345678901234567890').decode().rstrip('=')
    assert mfa.code_at(s, 59 // 30) == '287082' and mfa.match_step(s, '287082', now=59) == 1
    assert mfa.match_step(s, '000000', now=59) is None


def test_two_factor_full_flow(make_client, world):
    tc = make_client()
    h = bearer(tc, 'c1')
    assert tc.get('/v1/me/security', headers=h).json()['two_factor'] is False
    su = tc.post('/v1/me/2fa/setup', headers=h).json()
    assert su['secret'] and su['otpauth_url'].startswith('otpauth://totp/')
    assert tc.post('/v1/me/2fa/enable', json={'code': '000000'}, headers=h).status_code == 422
    step = int(time.time() // 30)
    rec = tc.post('/v1/me/2fa/enable', json={'code': mfa.code_at(su['secret'], step)}, headers=h).json()['recovery_codes']
    assert len(rec) == 8 and tc.get('/v1/me/security', headers=h).json()['recovery_codes_left'] == 8
    # đăng nhập mật khẩu đúng nhưng chưa cấp token
    r = tc.post('/v1/auth/login', json={'email': 'c1@example.com', 'password': USER_PW})
    assert r.status_code == 200 and r.json()['mfa_required'] is True and 'access_token' not in r.json()
    tok = r.json()['mfa_token']
    # mã vừa dùng để bật không dùng lại được; mã bước kế (±1) dùng được một lần
    assert tc.post('/v1/auth/login/2fa', json={'mfa_token': tok, 'code': mfa.code_at(su['secret'], step)}).status_code == 401
    ok = tc.post('/v1/auth/login/2fa', json={'mfa_token': tok, 'code': mfa.code_at(su['secret'], step + 1)})
    assert ok.status_code == 200 and ok.json()['access_token']
    assert tc.post('/v1/auth/login/2fa', json={'mfa_token': tok, 'code': mfa.code_at(su['secret'], step + 1)}).status_code == 401  # thử thách đã dùng
    # mã khôi phục dùng một lần
    tok2 = tc.post('/v1/auth/login', json={'email': 'c1@example.com', 'password': USER_PW}).json()['mfa_token']
    assert tc.post('/v1/auth/login/2fa', json={'mfa_token': tok2, 'code': rec[0]}).status_code == 200
    tok3 = tc.post('/v1/auth/login', json={'email': 'c1@example.com', 'password': USER_PW}).json()['mfa_token']
    assert tc.post('/v1/auth/login/2fa', json={'mfa_token': tok3, 'code': rec[0]}).status_code == 401
    # sai 5 lần thì thử thách bị huỷ
    tok4 = tc.post('/v1/auth/login', json={'email': 'c1@example.com', 'password': USER_PW}).json()['mfa_token']
    for _ in range(5):
        tc.post('/v1/auth/login/2fa', json={'mfa_token': tok4, 'code': '111111'})
    assert tc.post('/v1/auth/login/2fa', json={'mfa_token': tok4, 'code': rec[1]}).json()['code'] == 'mfa_expired'
    # tắt cần mật khẩu và mã
    h2 = {'Authorization': 'Bearer ' + ok.json()['access_token']}
    assert tc.post('/v1/me/2fa/disable', json={'password': 'sai-mat-khau', 'code': rec[1]}, headers=h2).status_code == 422
    assert tc.post('/v1/me/2fa/disable', json={'password': USER_PW, 'code': rec[1]}, headers=h2).status_code == 204
    assert tc.post('/v1/auth/login', json={'email': 'c1@example.com', 'password': USER_PW}).json().get('access_token')


def test_secret_is_encrypted_at_rest(make_client, world):
    tc = make_client()
    su = tc.post('/v1/me/2fa/setup', headers=bearer(tc, 'c2')).json()
    with world['engine'].connect() as c:
        blob = c.execute(text('SELECT secret_enc FROM user_totp WHERE user_id = :u'), {'u': world['ids']['c2']}).scalar()
    assert su['secret'] not in blob


def test_forgot_reset_flow(make_client, world, outbox):
    tc = make_client()
    assert tc.post('/v1/auth/forgot', json={'email': 'khong-ton-tai@example.com'}).status_code == 204 and outbox == []
    assert tc.post('/v1/auth/forgot', json={'email': 'c3@example.com'}).status_code == 204
    to, subject, body = outbox[-1]
    assert to == 'c3@example.com' and '/reset-password?token=' in body
    raw = token_from(body)
    with world['engine'].connect() as c:  # chỉ lưu băm
        assert c.execute(text('SELECT COUNT(*) FROM auth_tokens WHERE token_hash = :h'), {'h': hashlib.sha256(raw.encode()).hexdigest()}).scalar() == 1
        assert c.execute(text('SELECT COUNT(*) FROM auth_tokens WHERE token_hash = :h'), {'h': raw}).scalar() == 0
    assert tc.post('/v1/auth/reset', json={'token': raw, 'new_password': 'password1'}).status_code == 422  # mật khẩu yếu: token chưa bị đốt
    assert tc.post('/v1/auth/reset', json={'token': raw, 'new_password': 'Mat-khau-moi-42x'}).status_code == 204
    assert tc.post('/v1/auth/reset', json={'token': raw, 'new_password': 'Mat-khau-khac-77x'}).status_code == 422  # dùng một lần
    assert tc.post('/v1/auth/login', json={'email': 'c3@example.com', 'password': 'Mat-khau-moi-42x'}).status_code == 200
    assert tc.post('/v1/auth/login', json={'email': 'c3@example.com', 'password': USER_PW}).status_code == 401


def test_reset_token_expires(make_client, world, outbox):
    tc = make_client()
    tc.post('/v1/auth/forgot', json={'email': 'c4@example.com'})
    raw = token_from(outbox[-1][2])
    with world['engine'].begin() as c:
        c.execute(text("UPDATE auth_tokens SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE"))
    assert tc.post('/v1/auth/reset', json={'token': raw, 'new_password': 'Mat-khau-moi-42x'}).status_code == 422


def test_verify_and_change_email(make_client, world, outbox):
    tc = make_client()
    h = bearer(tc, 'c1')
    assert tc.post('/v1/me/email/verify-request', headers=h).status_code == 204
    assert tc.post('/v1/auth/verify-email', json={'token': token_from(outbox[-1][2])}).status_code == 204
    assert tc.get('/v1/me/security', headers=h).json()['email_verified'] is True
    assert tc.post('/v1/me/email', json={'new_email': 'c2@example.com', 'password': USER_PW}, headers=h).status_code == 409  # đã có người dùng
    assert tc.post('/v1/me/email', json={'new_email': 'moi@example.com', 'password': 'sai-mat-khau'}, headers=h).status_code == 422
    assert tc.post('/v1/me/email', json={'new_email': 'moi@example.com', 'password': USER_PW}, headers=h).status_code == 204
    to, _, body = outbox[-1]
    assert to == 'moi@example.com'
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT email FROM users WHERE id = :u'), {'u': world['ids']['c1']}).scalar() == 'c1@example.com'  # chưa đổi
    assert tc.post('/v1/auth/verify-email', json={'token': token_from(body)}).status_code == 204
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT email FROM users WHERE id = :u'), {'u': world['ids']['c1']}).scalar() == 'moi@example.com'
    assert tc.post('/v1/auth/login', json={'email': 'moi@example.com', 'password': USER_PW}).status_code == 200


def test_delete_account_anonymizes_and_keeps_ledger(make_client, world):
    tc = make_client()
    h = bearer(tc, 'c4')
    assert tc.post('/v1/me/delete', json={'password': 'sai-mat-khau'}, headers=h).status_code == 422
    assert tc.post('/v1/me/delete', json={'password': USER_PW}, headers=bearer(tc, 'manager')).status_code == 403
    assert tc.post('/v1/me/delete', json={'password': USER_PW}, headers=h).status_code == 204
    with world['engine'].connect() as c:
        u = c.execute(text('SELECT email, status, full_name FROM users WHERE id = :u'), {'u': world['ids']['c4']}).mappings().one()
    assert u['status'] == 'closed' and u['email'].endswith('@deleted.invalid') and u['full_name'] == 'Tài khoản đã xoá'
    assert tc.post('/v1/auth/login', json={'email': 'c4@example.com', 'password': USER_PW}).status_code == 401
