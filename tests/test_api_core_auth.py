import json
import time

import jwt
from sqlalchemy import text

from test_api_core_env import SECRET, USER_PW, bearer, infra, login, make_client, world  # noqa: F401


def audit(world):
    with world['engine'].connect() as c:
        return [dict(r) for r in c.execute(text('SELECT actor_user_id, action, entity_type, entity_id, ip, detail FROM audit_log ORDER BY id')).mappings()]


def test_login_ok_and_claims(make_client, world):
    tc = make_client()
    b = login(tc, 'c1').json()
    c = jwt.decode(b['access_token'], SECRET, algorithms=['HS256'])
    assert c['sub'] == str(world['ids']['c1']) and c['role'] == 'client' and c['jti'] and c['exp'] - c['iat'] == 900
    assert b['expires_in'] == 900 and b['token_type'] == 'Bearer'
    assert tc.get('/v1/me', headers={'Authorization': 'Bearer ' + b['access_token']}).json()['email'] == 'c1@example.com'


def test_login_wrong_password_and_unknown_same_response(make_client):
    tc = make_client()
    a, b = login(tc, 'c1', 'WrongPass123'), login(tc, 'nobody', 'WrongPass123')
    assert a.status_code == b.status_code == 401
    assert a.headers['content-type'].startswith('application/problem+json')
    assert a.json() == b.json()
    assert 'WrongPass123' not in a.text


def test_password_hash_is_argon2id(world):
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT password_hash FROM users LIMIT 1')).scalar().startswith('$argon2id$')


def test_refresh_rotation_and_reuse_revokes_family(make_client):
    tc = make_client()
    p1 = login(tc, 'c1').json()
    r2 = tc.post('/v1/auth/refresh', json={'refresh_token': p1['refresh_token']})
    assert r2.status_code == 200
    p2 = r2.json()
    assert p2['refresh_token'] != p1['refresh_token']
    h2 = {'Authorization': 'Bearer ' + p2['access_token']}
    assert tc.get('/v1/me', headers=h2).status_code == 200
    r = tc.post('/v1/auth/refresh', json={'refresh_token': p1['refresh_token']})  # dùng lại token cũ
    assert r.status_code == 401 and r.json()['code'] == 'refresh_reuse_detected'
    assert tc.post('/v1/auth/refresh', json={'refresh_token': p2['refresh_token']}).status_code == 401
    assert tc.get('/v1/me', headers=h2).status_code == 401  # access của họ cũng chết
    assert tc.post('/v1/auth/refresh', json={'refresh_token': 'x' * 40}).status_code == 401


def test_logout_revokes_access_and_refresh(make_client):
    tc = make_client()
    p = login(tc, 'c1').json()
    h = {'Authorization': 'Bearer ' + p['access_token']}
    assert tc.post('/v1/auth/logout', headers=h).status_code == 204
    r = tc.get('/v1/me', headers=h)
    assert r.status_code == 401 and r.json()['code'] == 'token_revoked'
    assert tc.post('/v1/auth/refresh', json={'refresh_token': p['refresh_token']}).status_code == 401
    jti = jwt.decode(p['access_token'], SECRET, algorithms=['HS256'])['jti']
    rc = tc.app.state.redis
    assert rc.exists(f'deny:{jti}') and 0 < rc.ttl(f'deny:{jti}') <= 900


def test_token_attacks(make_client, world):
    tc = make_client()
    now = int(time.time())
    base = {'sub': str(world['ids']['admin']), 'role': 'admin', 'jti': 'j1', 'sid': 's1'}
    cases = {
        'expired': (jwt.encode({**base, 'exp': now - 10}, SECRET, algorithm='HS256'), 'token_expired'),
        'wrong_key': (jwt.encode({**base, 'exp': now + 99}, 'k' * 40, algorithm='HS256'), 'invalid_token'),
        'alg_none': (jwt.encode({**base, 'exp': now + 99}, None, algorithm='none'), 'invalid_token'),
        'garbage': ('abc.def.ghi', 'invalid_token'),
    }
    for name, (tok, code) in cases.items():
        r = tc.get('/v1/me', headers={'Authorization': 'Bearer ' + tok})
        assert r.status_code == 401 and r.json()['code'] == code, name
    assert tc.get('/v1/me').status_code == 401
    tok = jwt.encode({**base, 'exp': now + 99}, SECRET, algorithm='HS256')  # chữ ký đúng nhưng phiên không có trong Redis
    assert tc.get('/v1/me', headers={'Authorization': 'Bearer ' + tok}).json()['code'] == 'token_revoked'


def test_rate_limit_email_and_ip(make_client):
    tc = make_client(rl_login_email=3, rl_login_ip=1000)
    assert [login(tc, 'c1', 'WrongPass123').status_code for _ in range(4)] == [401, 401, 401, 429]
    r = login(tc, 'c1', 'WrongPass123')
    assert r.status_code == 429 and int(r.headers['Retry-After']) >= 1 and r.headers['content-type'].startswith('application/problem+json')
    tc.app.state.redis.flushdb()
    tc2 = make_client(rl_login_ip=3)
    codes = [tc2.post('/v1/auth/login', json={'email': f'u{i}@example.com', 'password': 'WrongPass123'}).status_code for i in range(4)]
    assert codes == [401, 401, 401, 429]


def test_lockout_after_n_failures(make_client):
    tc = make_client(login_max_fails=3)
    assert [login(tc, 'c1', 'WrongPass123').status_code for _ in range(3)] == [401, 401, 401]
    r = login(tc, 'c1')  # mật khẩu đúng nhưng đang khoá
    assert r.status_code == 429 and r.json()['code'] == 'account_locked' and int(r.headers['Retry-After']) > 0
    for _ in range(3):  # email không tồn tại cũng bị khoá y hệt: không lộ tồn tại
        login(tc, 'ghost', 'WrongPass123')
    assert login(tc, 'ghost').json()['code'] == 'account_locked'
    tc.app.state.redis.flushdb()
    assert login(tc, 'c1').status_code == 200
    login(tc, 'c2', 'WrongPass123'); login(tc, 'c2', 'WrongPass123')
    assert login(tc, 'c2').status_code == 200  # thành công xoá bộ đếm
    assert [login(tc, 'c2', 'WrongPass123').status_code for _ in range(2)] == [401, 401]


def test_locked_user_status_cannot_login_or_use_token(make_client, world):
    tc = make_client()
    h = bearer(tc, 'c1')
    with world['engine'].begin() as c:
        c.execute(text("UPDATE users SET status='locked' WHERE email='c1@example.com'"))
    assert tc.get('/v1/me', headers=h).status_code == 401
    assert login(tc, 'c1').status_code == 401


def test_audit_written_without_secrets(make_client, world):
    tc = make_client(login_max_fails=2)
    login(tc, 'c1', 'WrongPass123')
    p = login(tc, 'c1').json()
    tc.post('/v1/auth/refresh', json={'refresh_token': p['refresh_token']})
    tc.post('/v1/auth/refresh', json={'refresh_token': p['refresh_token']})  # tái sử dụng
    h = bearer(tc, 'c2')
    tc.post('/v1/auth/logout', headers=h)
    login(tc, 'c3', 'WrongPass123'); login(tc, 'c3', 'WrongPass123'); login(tc, 'c3')
    rows = audit(world)
    acts = [r['action'] for r in rows]
    for a in ('auth.login', 'auth.login_failed', 'auth.logout', 'auth.refresh_reuse', 'auth.login_blocked'):
        assert a in acts, a
    ok = next(r for r in rows if r['action'] == 'auth.login')
    assert ok['actor_user_id'] == world['ids']['c1'] and ok['ip']
    dump = json.dumps(rows, default=str)
    for secret in (USER_PW, 'WrongPass123', p['access_token'], p['refresh_token'], h['Authorization'][7:]):
        assert secret not in dump


def test_audit_sanitizes_secret_keys(world):
    from services.api.core.audit import write_audit
    write_audit(world['engine'], 'x.test', 'user', 1, detail={'password': 'hunter22', 'n': {'refresh_token': 'abc'}, 'ok': 1})
    d = json.loads(audit(world)[-1]['detail'])
    assert d['ok'] == 1 and d['password'] != 'hunter22' and d['n']['refresh_token'] != 'abc'
