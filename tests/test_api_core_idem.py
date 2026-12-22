import hashlib
import json

import jwt
import pytest
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from services.api.core.errors import ApiError
from services.api.core.idempotency import IdempotentRoute
from services.api.core.rbac import Principal, get_principal
from test_api_core_env import bearer, infra, make_client, world  # noqa: F401


class Body(BaseModel):
    amount: str


@pytest.fixture
def tc(make_client):
    c = make_client()
    calls = {'n': 0}
    r = APIRouter(prefix='/v1/t', route_class=IdempotentRoute)

    @r.post('/pay', status_code=201)
    def pay(b: Body, p: Principal = Depends(get_principal)):
        calls['n'] += 1
        if b.amount == 'fail':
            raise ApiError(409, 'invalid_transition')
        return {'n': calls['n'], 'amount': b.amount}

    @r.post('/crash')
    def crash(b: Body):
        calls['n'] += 1
        raise RuntimeError('x')

    c.app.include_router(r)
    c.calls = calls
    return c


def test_same_key_same_body_replays(tc):
    h = {**bearer(tc, 'c1'), 'Idempotency-Key': 'key-12345678'}
    a = tc.post('/v1/t/pay', json={'amount': '10.50'}, headers=h)
    b = tc.post('/v1/t/pay', json={'amount': '10.50'}, headers=h)
    assert a.status_code == 201 and b.status_code == 200 and b.json() == a.json() and b.headers['idempotent-replayed'] == 'true'
    assert tc.calls['n'] == 1


def test_same_key_different_body_rejected(tc):
    h = {**bearer(tc, 'c1'), 'Idempotency-Key': 'key-12345678'}
    tc.post('/v1/t/pay', json={'amount': '1'}, headers=h)
    r = tc.post('/v1/t/pay', json={'amount': '2'}, headers=h)
    assert r.status_code == 422 and r.json()['code'] == 'idempotency_key_reuse' and tc.calls['n'] == 1


def test_missing_or_short_key(tc):
    h = bearer(tc, 'c1')
    assert tc.post('/v1/t/pay', json={'amount': '1'}, headers=h).json()['code'] == 'idempotency_key_required'
    assert tc.post('/v1/t/pay', json={'amount': '1'}, headers={**h, 'Idempotency-Key': 'short'}).status_code == 422


def test_keys_are_per_user(tc):
    k = {'Idempotency-Key': 'key-12345678'}
    tc.post('/v1/t/pay', json={'amount': '1'}, headers={**bearer(tc, 'c1'), **k})
    r = tc.post('/v1/t/pay', json={'amount': '1'}, headers={**bearer(tc, 'c2'), **k})
    assert r.status_code == 201 and tc.calls['n'] == 2


def test_failures_not_cached_and_in_progress(tc):
    h = {**bearer(tc, 'c1'), 'Idempotency-Key': 'key-fail-0001'}
    assert tc.post('/v1/t/pay', json={'amount': 'fail'}, headers=h).status_code == 409
    assert tc.post('/v1/t/pay', json={'amount': 'fail'}, headers=h).status_code == 409
    assert tc.calls['n'] == 2  # lỗi không bị lưu, được chạy lại
    h2 = {**bearer(tc, 'c1'), 'Idempotency-Key': 'key-crash-001'}
    assert tc.post('/v1/t/crash', json={'amount': '1'}, headers=h2).status_code == 500
    assert tc.post('/v1/t/crash', json={'amount': '1'}, headers=h2).status_code == 500
    assert tc.calls['n'] == 4  # lỗi 500 nhả khoá
    h3 = {**bearer(tc, 'c1'), 'Idempotency-Key': 'key-busy-0001'}  # khoá đang xử lý (mô phỏng song song)
    sub = jwt.decode(h3['Authorization'][7:], options={'verify_signature': False})['sub']
    body = b'{"amount":"7"}'
    fp = hashlib.sha256(b'POST\0/v1/t/pay\0' + body).hexdigest()
    tc.app.state.redis.set(f'idem:{sub}:' + hashlib.sha256(b'key-busy-0001').hexdigest(), json.dumps({'fp': fp, 'state': 'processing'}))
    r = tc.post('/v1/t/pay', content=body, headers={**h3, 'content-type': 'application/json'})
    assert r.status_code == 409 and r.json()['code'] == 'idempotency_in_progress'
