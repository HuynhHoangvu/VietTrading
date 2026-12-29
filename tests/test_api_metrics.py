"""/metrics: có số liệu, nhãn chỉ chứa mẫu đường dẫn, và vẫn trả lời khi MySQL với Redis đều chết. Không cần Docker."""
from types import SimpleNamespace

from fastapi.testclient import TestClient

from libs import heartbeat
from services.api.core import create_app
from services.api.core.config import Settings

DEAD = {'database_url': 'mysql+pymysql://x:x@127.0.0.1:1/x', 'redis_url': 'redis://127.0.0.1:1/0', 'jwt_secret': 'x' * 40}


def client():
    return TestClient(create_app(Settings(**DEAD)), raise_server_exceptions=False)


def test_counts_by_route_template_without_ids():
    tc = client()
    assert tc.get('/v1/customers/987654').status_code == 401
    tc.get('/v1/khong-co/987654?email=a@b.vn')
    tc.request('LA', '/v1/health')
    body = tc.get('/metrics').text
    assert 'http_requests_total{method="GET",route="/v1/customers/{' in body
    assert 'route="unmatched",status="404"} 1.0' in body
    assert 'http_request_duration_seconds_bucket{' in body
    assert '987654' not in body and 'a@b.vn' not in body and 'method="LA"' not in body


def test_unhandled_error_counts_as_500():
    tc = client()

    @tc.app.get('/no-bat')
    def boom():
        raise RuntimeError('x')
    assert tc.get('/no-bat').status_code == 500
    assert 'route="/no-bat",status="500"} 1.0' in tc.get('/metrics').text


def test_background_jobs_and_dead_dependencies():
    tc = client()
    r = tc.get('/metrics')
    assert r.status_code == 200 and 'background_job_interval_seconds{name="news"} 600.0' in r.text
    assert 'background_job_last_success' not in r.text and 'outbox_pending_events' not in r.text
    tc.app.state.redis = SimpleNamespace(hgetall=lambda k: {'worker': '1700000000.5'} if k == heartbeat.KEY else {})
    body = tc.get('/metrics').text
    assert 'background_job_last_success_timestamp_seconds{name="worker"} 1.7000000005e+09' in body
    assert 'background_job_last_success_timestamp_seconds{name="news"} 0.0' in body


def test_beat_never_raises(monkeypatch):
    monkeypatch.setattr(heartbeat, '_redis', None)
    monkeypatch.delenv('REDIS_URL', raising=False)
    heartbeat.beat('worker')
    monkeypatch.setenv('REDIS_URL', 'redis://127.0.0.1:1/0')
    heartbeat.beat('worker')


def test_every_log_line_carries_the_request_correlation_id(caplog):
    import logging
    tc = client()

    @tc.app.get('/ghi-log')
    def ghi():
        logging.getLogger('thu').warning('trong request')
    tc.get('/ghi-log', headers={'X-Correlation-ID': 'ma-thu-12345'})
    logging.getLogger('thu').warning('ngoài request')
    assert [r.cid for r in caplog.records if r.name == 'thu'] == ['ma-thu-12345', '-']
