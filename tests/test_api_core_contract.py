"""Phản hồi của các route đã cài phải khớp contracts/openapi.yaml (kiểm bằng jsonschema)."""
from pathlib import Path

import yaml
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

from services.api.core import create_app
from services.api.core.config import Settings
from test_api_core_env import SECRET, bearer, infra, login, make_client, world  # noqa: F401

SPEC = yaml.safe_load((Path(__file__).parent.parent / 'contracts' / 'openapi.yaml').read_text(encoding='utf-8'))


def check(name, data):
    Draft202012Validator({'$ref': f'#/components/schemas/{name}', 'components': SPEC['components']}).validate(data)


def test_spec_declares_what_we_implement():
    for p in ('/health', '/auth/login', '/auth/refresh', '/auth/logout', '/me'):
        assert p in SPEC['paths']


def test_health_login_refresh_me(make_client):
    tc = make_client()
    r = tc.get('/v1/health')
    assert r.status_code == 200 and r.json()['status'] == 'ok'
    check('Health', r.json())
    r = login(tc, 'c1')
    check('TokenPair', r.json())
    r2 = tc.post('/v1/auth/refresh', json={'refresh_token': r.json()['refresh_token']})
    check('TokenPair', r2.json())
    me = tc.get('/v1/me', headers={'Authorization': 'Bearer ' + r2.json()['access_token']})
    check('User', me.json())
    assert me.json()['accounts'][0]['currency'] == 'USD'
    check('User', tc.get('/v1/me', headers=bearer(tc, 'admin')).json())
    assert tc.post('/v1/auth/logout', headers=bearer(tc, 'c2')).content == b''


def test_problem_shapes(make_client):
    tc = make_client(rl_login_email=1)
    rs = [login(tc, 'c1', 'WrongPass123'), login(tc, 'c1', 'WrongPass123'),
          tc.post('/v1/auth/login', json={'email': 'x'}), tc.get('/v1/me'),
          tc.post('/v1/auth/refresh', json={'refresh_token': 'y' * 30})]
    assert [r.status_code for r in rs] == [401, 429, 422, 401, 401]
    for r in rs:
        assert r.headers['content-type'].startswith('application/problem+json')
        check('Problem', r.json())
        assert r.json()['status'] == r.status_code


def test_degraded_and_fail_closed_when_redis_down(world):
    app = create_app(Settings(database_url=world['infra']['db'], redis_url='redis://127.0.0.1:1/0', jwt_secret=SECRET))
    tc = TestClient(app, raise_server_exceptions=False)
    r = tc.get('/v1/health')
    assert r.status_code == 200 and r.json()['status'] == 'degraded'
    check('Health', r.json())
    r = tc.post('/v1/auth/login', json={'email': 'c1@example.com', 'password': 'Passw0rd!xyz'})
    assert r.status_code == 503 and r.headers['content-type'].startswith('application/problem+json')
    app.state.engine.dispose()
