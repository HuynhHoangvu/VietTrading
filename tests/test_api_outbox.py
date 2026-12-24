"""Pha 8: outbox (idempotency, thử lại có giãn cách, dead-letter, chạy lại) và mã tương quan xuyên API, sự kiện, audit."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from services.api.core import correlation
from services.api.outbox import service as ob
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401


def test_backoff_doubles_and_caps_and_state_turns_dead():
    assert [ob.backoff_seconds(n) for n in (1, 2, 3, 4)] == [30, 60, 120, 240] and ob.backoff_seconds(30) == 3600
    assert ob.next_state(4, 5) == 'pending' and ob.next_state(5, 5) == 'dead'


def test_correlation_id_accepts_clean_value_and_replaces_junk():
    assert correlation.clean('trace-abc12345') == 'trace-abc12345'
    for bad in (None, '', 'short', 'x' * 40, 'có dấu hiệu lạ nhiều ký tự', "a b;c\nd'--" * 3):
        assert correlation.clean(bad) != bad


def now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


@pytest.fixture
def box(world):
    seen = {'ok': 0, 'flaky': 0, 'fail': True, 'cid': None}

    def ok(db, p):
        seen['ok'] += 1
        seen['cid'] = correlation.current()

    def flaky(db, p):
        seen['flaky'] += 1
        if seen['fail']:
            raise RuntimeError('chưa sẵn sàng')
    ob.CONSUMERS['test.evt'] = [('t.ok', ok), ('t.flaky', flaky)]
    yield world['engine'], seen
    ob.CONSUMERS.pop('test.evt', None)


def put(eng, key='k1', cid='trace-abc12345'):
    tok = correlation.set_id(cid)
    try:
        with Session(eng) as s, s.begin():
            ob.emit(s, 'test.evt', 'thing', 7, {'n': 1}, key=key)
    finally:
        correlation.reset(tok)


def row(eng, key='k1'):
    with eng.connect() as c:
        return c.execute(text('SELECT id, status, attempts, last_error, correlation_id FROM outbox_events WHERE idempotency_key = :k'), {'k': key}).mappings().one()


def test_emit_same_key_twice_makes_one_event(box):
    eng, _ = box
    put(eng); put(eng)
    with eng.connect() as c:
        assert c.execute(text('SELECT COUNT(*) FROM outbox_events')).scalar() == 1
    assert row(eng)['correlation_id'] == 'trace-abc12345'


def test_failed_consumer_retries_later_and_finished_consumer_does_not_rerun(box):
    eng, seen = box
    put(eng)
    t0 = now()
    assert ob.process_batch(eng, now=t0) == {'done': 0, 'pending': 1, 'dead': 0}
    r = row(eng)
    assert r['status'] == 'pending' and r['attempts'] == 1 and 't.flaky' in r['last_error'] and seen['cid'] == 'trace-abc12345'
    assert ob.process_batch(eng, now=t0 + timedelta(seconds=5)) == {'done': 0, 'pending': 0, 'dead': 0}  # chưa tới giờ thử lại
    seen['fail'] = False
    assert ob.process_batch(eng, now=t0 + timedelta(seconds=31)) == {'done': 1, 'pending': 0, 'dead': 0}
    assert row(eng)['status'] == 'done' and seen['ok'] == 1 and seen['flaky'] == 2  # consumer t.ok đã xong lần đầu, không chạy lại


def test_out_of_attempts_goes_dead_then_can_be_requeued_and_audited_with_correlation(box, make_client):
    eng, seen = box
    put(eng)
    with eng.begin() as c:
        c.execute(text('UPDATE outbox_events SET max_attempts = 2'))
    t = now()
    ob.process_batch(eng, now=t)
    assert ob.process_batch(eng, now=t + timedelta(seconds=31))['dead'] == 1
    assert row(eng)['status'] == 'dead'
    tc = make_client()
    h = {**bearer(tc, 'admin'), 'X-Correlation-ID': 'req-retry-0001'}
    eid = row(eng)['id']
    assert tc.get('/v1/outbox/stats', headers=h).json()['dead'] == 1
    r = tc.post(f'/v1/outbox/events/{eid}/retry', headers=h)
    assert r.status_code == 200 and r.headers['x-correlation-id'] == 'req-retry-0001'
    with eng.connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM audit_log WHERE action = 'outbox.retry' AND correlation_id = 'req-retry-0001'")).scalar() == 1
    assert row(eng)['status'] == 'pending' and row(eng)['attempts'] == 0
    seen['fail'] = False
    assert tc.post('/v1/outbox/run', headers=h).json()['done'] == 1
    assert tc.post(f'/v1/outbox/events/{eid}/retry', headers=h).status_code == 409  # đã done: không chạy lại


def test_only_admin_side_can_see_outbox(box, make_client):
    tc = make_client()
    for who in ('c1', 'ib1'):
        assert tc.get('/v1/outbox/stats', headers=bearer(tc, who)).status_code == 403
    assert tc.post('/v1/outbox/run', headers=bearer(tc, 'manager')).status_code == 403  # manager chỉ xem
