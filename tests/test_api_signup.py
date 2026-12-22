"""Đăng ký tài khoản và đăng nhập Google. MySQL+Redis thật (Docker). Google được thay bằng bản giả: KHÔNG gọi mạng, khoá là giá trị thử."""
import base64
import json
import time
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import text

from services.api.signup import google, router as signup
from test_api_trading_env import assert_ledger_balanced, bearer, check, make_client, q, tw, world, infra  # noqa: F401

CID, CSECRET = 'test-client-id.apps.googleusercontent.com', 'test-secret-not-real'
STRONG = 'Tr0ng-mat-khau-2026'


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.delenv('GOOGLE_CLIENT_ID', raising=False)
    monkeypatch.delenv('GOOGLE_CLIENT_SECRET', raising=False)


@pytest.fixture
def api(make_client, tw):
    tc = make_client(rl_login_ip=10000, rl_login_email=10000)
    tc.app.state.redis.flushdb()
    tc.tw = tw
    top = max(tw['ids'].values())  # xoá khách tạo ở test trước (users từ world có id nhỏ hơn)
    with tw['engine'].begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
        for t, col in (('oauth_identities', 'user_id'), ('client_profiles', 'user_id'), ('trading_accounts', 'user_id'), ('ledger_accounts', 'owner_user_id'), ('users', 'id')):
            c.execute(text(f'DELETE FROM {t} WHERE {col} > :t'), {'t': top})
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))
    yield tc
    assert_ledger_balanced(tw)


def reg(api, email='new.user@example.com', pw=STRONG, name='Nguyen Van A', terms=True):
    return api.post('/v1/auth/register', json={'email': email, 'password': pw, 'full_name': name, 'accept_terms': terms})


def one(api, sql):
    return q(api.tw, sql)


# ---- đăng ký ----
def test_register_creates_client_with_one_live_account_and_logs_in(api):
    r = reg(api)
    assert r.status_code == 201, r.text
    check('TokenPair', r.json())
    me = api.get('/v1/me', headers={'Authorization': 'Bearer ' + r.json()['access_token']}).json()
    assert me['role'] == 'client' and me['email'] == 'new.user@example.com'
    assert [a['mode'] for a in me['accounts']] == ['live'] and me['accounts'][0]['currency'] == 'USD'
    assert len(one(api, "SELECT id FROM ledger_accounts WHERE kind='client_cash' AND owner_user_id=%d" % me['id'])) == 1
    assert one(api, "SELECT password_hash FROM users WHERE id=%d" % me['id'])[0]['password_hash'].startswith('$argon2')
    assert api.post('/v1/auth/login', json={'email': 'new.user@example.com', 'password': STRONG}).status_code == 200


def test_register_email_is_case_insensitive_and_duplicate_is_409(api):
    assert reg(api, email='Dup@Example.com').status_code == 201
    r = reg(api, email='dup@example.com')
    assert r.status_code == 409 and r.json()['code'] == 'email_exists'


@pytest.mark.parametrize('pw, field', [('short1', 'password'), ('passwordpassword', 'password'), ('1234567890', 'password'), ('new.user12345', 'password'),
                                      ('aaaaaaaaaa1', 'password')])
def test_register_rejects_weak_passwords(api, pw, field):
    r = reg(api, pw=pw)
    assert r.status_code == 422, r.text
    assert one(api, "SELECT id FROM users WHERE email='new.user@example.com'") == []


def test_register_requires_terms_and_valid_email(api):
    assert reg(api, terms=False).status_code == 422
    assert reg(api, email='not-an-email').status_code == 422
    assert reg(api, name='A').status_code == 422


def test_register_cannot_choose_role_or_ib(api):
    r = api.post('/v1/auth/register', json={'email': 'x@example.com', 'password': STRONG, 'full_name': 'Xx', 'accept_terms': True, 'role': 'admin', 'ib_user_id': 1})
    assert r.status_code == 201
    assert one(api, "SELECT role FROM users WHERE email='x@example.com'")[0]['role'] == 'client'
    assert one(api, "SELECT ib_user_id FROM client_profiles WHERE user_id=(SELECT id FROM users WHERE email='x@example.com')")[0]['ib_user_id'] is None


def test_register_rate_limited_per_ip(api):
    codes = [reg(api, email=f'u{i}@example.com').status_code for i in range(7)]
    assert codes[:5] == [201] * 5 and codes[5] == 429


# ---- nhà cung cấp ----
def test_providers_reflect_google_configuration(api, monkeypatch):
    r = api.get('/v1/auth/providers')
    assert r.status_code == 200 and r.json() == {'google': False, 'registration': True}
    check('AuthProviders', r.json())
    monkeypatch.setenv('GOOGLE_CLIENT_ID', CID)
    assert api.get('/v1/auth/providers').json()['google'] is False  # thiếu secret thì vẫn tắt
    monkeypatch.setenv('GOOGLE_CLIENT_SECRET', CSECRET)
    assert api.get('/v1/auth/providers').json()['google'] is True


def test_google_disabled_without_keys(api):
    assert api.post('/v1/auth/google/start').status_code == 503
    r = api.post('/v1/auth/google/exchange', json={'code': 'c', 'state': 's' * 20})
    assert r.status_code == 503 and r.json()['code'] == 'google_disabled'


# ---- Google ----
@pytest.fixture
def g(api, monkeypatch):
    monkeypatch.setenv('GOOGLE_CLIENT_ID', CID)
    monkeypatch.setenv('GOOGLE_CLIENT_SECRET', CSECRET)
    monkeypatch.setenv('GOOGLE_REDIRECT_URI', 'http://localhost:3000/api/session/google/callback')
    return api


def jwt_of(claims):
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b'=').decode()  # noqa: E731
    return f"{enc({'alg': 'RS256'})}.{enc(claims)}.sig"


def start(api):
    r = api.post('/v1/auth/google/start')
    assert r.status_code == 200, r.text
    check('GoogleStart', r.json())
    u = urlsplit(r.json()['authorization_url'])
    return {k: v[0] for k, v in parse_qs(u.query).items()}, u


def fake_google(monkeypatch, nonce_of, **over):
    """Điểm cuối token giả. nonce_of: lấy nonce từ tham số start. Ghi lại các tham số đã gửi để kiểm."""
    sent = {}

    def post(url, data):
        sent.update(url=url, **data)
        claims = {'iss': 'https://accounts.google.com', 'aud': CID, 'exp': time.time() + 600, 'nonce': nonce_of, 'sub': '1088', 'email': 'gg.user@gmail.com',
                  'email_verified': True, 'name': 'Gg User', **over}
        return {'id_token': jwt_of({k: v for k, v in claims.items() if v is not None})}
    monkeypatch.setattr(google, 'token_post', post)
    return sent


def test_google_start_builds_pkce_authorization_url(g):
    p, u = start(g)
    assert u.netloc == 'accounts.google.com' and p['client_id'] == CID and p['response_type'] == 'code'
    assert p['code_challenge_method'] == 'S256' and len(p['code_challenge']) == 43 and p['scope'] == 'openid email profile'
    assert p['redirect_uri'] == 'http://localhost:3000/api/session/google/callback' and CSECRET not in g.post('/v1/auth/google/start').text


def test_google_new_user_is_created_with_live_account_and_identity(g, monkeypatch):
    p, _ = start(g)
    sent = fake_google(monkeypatch, p['nonce'])
    r = g.post('/v1/auth/google/exchange', json={'code': 'abc', 'state': p['state']})
    assert r.status_code == 200, r.text
    check('TokenPair', r.json())
    # PKCE: verifier gửi đi băm S256 phải ra đúng challenge đã gửi lúc start
    assert google.b64url(__import__('hashlib').sha256(sent['code_verifier'].encode()).digest()) == p['code_challenge']
    assert sent['client_secret'] == CSECRET and sent['code'] == 'abc' and sent['url'] == google.TOKEN_URL
    me = g.get('/v1/me', headers={'Authorization': 'Bearer ' + r.json()['access_token']}).json()
    assert me['email'] == 'gg.user@gmail.com' and me['full_name'] == 'Gg User' and [a['mode'] for a in me['accounts']] == ['live']
    assert one(g, "SELECT provider, subject FROM oauth_identities") == [{'provider': 'google', 'subject': '1088'}]
    # đăng nhập mật khẩu bằng tài khoản Google-only phải thất bại
    assert g.post('/v1/auth/login', json={'email': 'gg.user@gmail.com', 'password': STRONG}).status_code == 401


def test_google_returning_user_logs_into_same_account_even_if_email_changed(g, monkeypatch):
    p, _ = start(g); fake_google(monkeypatch, p['nonce'])
    uid1 = g.get('/v1/me', headers={'Authorization': 'Bearer ' + g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': p['state']}).json()['access_token']}).json()['id']
    p2, _ = start(g); fake_google(monkeypatch, p2['nonce'], email='renamed@gmail.com')
    r = g.post('/v1/auth/google/exchange', json={'code': 'b', 'state': p2['state']})
    assert r.status_code == 200
    assert g.get('/v1/me', headers={'Authorization': 'Bearer ' + r.json()['access_token']}).json()['id'] == uid1
    assert one(g, 'SELECT COUNT(*) AS n FROM oauth_identities')[0]['n'] == 1


def test_google_does_not_take_over_existing_password_account(g, monkeypatch):
    assert reg(g, email='gg.user@gmail.com').status_code == 201
    p, _ = start(g); fake_google(monkeypatch, p['nonce'])
    r = g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': p['state']})
    assert r.status_code == 409 and r.json()['code'] == 'account_exists_password'
    assert one(g, 'SELECT COUNT(*) AS n FROM oauth_identities')[0]['n'] == 0


@pytest.mark.parametrize('over', [{'nonce': 'khac'}, {'aud': 'client-khac'}, {'iss': 'https://evil.example'}, {'exp': 1}, {'email_verified': False},
                                  {'email_verified': 'true'}, {'sub': None}, {'email': None}])
def test_google_rejects_bad_id_token_claims(g, monkeypatch, over):
    p, _ = start(g); fake_google(monkeypatch, p['nonce'], **over)
    r = g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': p['state']})
    assert r.status_code == 400 and r.json()['code'] == 'oauth_failed', r.text
    assert one(g, "SELECT id FROM users WHERE email='gg.user@gmail.com'") == []


def test_google_state_is_single_use_and_unknown_state_rejected(g, monkeypatch):
    p, _ = start(g); fake_google(monkeypatch, p['nonce'])
    assert g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': p['state']}).status_code == 200
    assert g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': p['state']}).status_code == 400  # phát lại
    assert g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': 'x' * 43}).status_code == 400


def test_google_network_failure_is_400_without_leaking_details(g, monkeypatch):
    p, _ = start(g)
    def boom(url, data): raise OSError('connection refused secret-detail')
    monkeypatch.setattr(google, 'token_post', boom)
    r = g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': p['state']})
    assert r.status_code == 400 and 'secret-detail' not in r.text and CSECRET not in r.text


def test_google_locked_user_cannot_login(g, monkeypatch):
    p, _ = start(g); fake_google(monkeypatch, p['nonce'])
    g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': p['state']})
    with g.tw['engine'].begin() as c:
        c.execute(text("UPDATE users SET status='locked' WHERE email='gg.user@gmail.com'"))
    p2, _ = start(g); fake_google(monkeypatch, p2['nonce'])
    assert g.post('/v1/auth/google/exchange', json={'code': 'a', 'state': p2['state']}).status_code == 401


def test_config_repr_hides_secret():
    assert CSECRET not in repr(google.GoogleConfig(CID, CSECRET, 'http://x'))


def test_weak_password_unit():
    assert signup.weak_password(STRONG, 'a@b.co') is None
    assert signup.weak_password('Nguyenvan1234', 'nguyenvan@x.co')  # chứa phần tên email


def test_open_demo_account_is_idempotent_separate_ledger_and_client_only(api):
    r = reg(api, email='both.modes@example.com')
    h = {'Authorization': 'Bearer ' + r.json()['access_token']}
    a = api.post('/v1/demo/open-account', headers=h)
    assert a.status_code == 200, a.text
    assert a.json()['mode'] == 'demo' and a.json()['currency'] == 'USD'
    assert api.post('/v1/demo/open-account', headers=h).json()['id'] == a.json()['id']  # gọi lặp: cùng một tài khoản
    me = api.get('/v1/me', headers=h).json()
    assert sorted(x['mode'] for x in me['accounts']) == ['demo', 'live']
    kinds = sorted(x['kind'] for x in one(api, "SELECT kind FROM ledger_accounts WHERE owner_user_id=%d" % me['id']))
    assert kinds == ['client_cash', 'client_cash_demo']  # ví Live và ví tiền ảo tách nhau
    # tiền ảo vào ví demo, số dư Live vẫn 0
    f = api.post('/v1/demo/fund-account', headers={**h, 'Idempotency-Key': 'both-modes-fund-0001'}, json={'account_id': a.json()['id']})
    assert f.status_code == 200, f.text
    live = next(x for x in me['accounts'] if x['mode'] == 'live')
    assert float(api.get('/v1/ledger/balance', params={'account_id': live['id']}, headers=h).json()['balance']) == 0
    assert float(api.get('/v1/ledger/balance', params={'account_id': a.json()['id']}, headers=h).json()['balance']) > 0

