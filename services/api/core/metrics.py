"""GET /metrics cho Prometheus: số request, độ trễ, lỗi theo route; nhịp tiến trình nền và số việc outbox đang chờ.

Đường này nằm ngoài /v1 nên web và nginx (chỉ chuyển tiếp /v1/) không đưa ra Internet. Bộ đếm nằm trong bộ nhớ tiến trình.
shortcut: chỉ đúng khi API chạy 1 tiến trình uvicorn, thêm --workers thì chuyển sang multiprocess mode của prometheus_client."""
import time

from fastapi import FastAPI, Request, Response
from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, Counter, Gauge, Histogram, generate_latest
from sqlalchemy import text

from libs.heartbeat import JOBS, last_success

METHODS = {'GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'}


class MetricsMiddleware:
    """ASGI thuần. Nhãn route là MẪU đường dẫn (/v1/customers/{user_id}), không bao giờ là URL thật vì URL chứa id."""
    def __init__(self, app, registry: CollectorRegistry):
        self.app = app
        self.requests = Counter('http_requests_total', 'Số request', ['method', 'route', 'status'], registry=registry)
        self.latency = Histogram('http_request_duration_seconds', 'Thời gian xử lý request', ['method', 'route'], registry=registry)

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        status, start = 500, time.perf_counter()  # lỗi chưa bắt đi xuyên qua đây rồi mới thành 500

        async def send_with(msg):
            nonlocal status
            if msg['type'] == 'http.response.start':
                status = msg['status']
            await send(msg)
        try:
            await self.app(scope, receive, send_with)
        finally:
            method = scope['method'] if scope['method'] in METHODS else 'other'
            # FastAPI >= 0.137 giữ mẫu đủ tiền tố /v1 trong effective_route_context, bản cũ giữ trong route
            route = getattr(scope.get('fastapi', {}).get('effective_route_context') or scope.get('route'), 'path', 'unmatched')
            self.requests.labels(method, route, status).inc()
            self.latency.labels(method, route).observe(time.perf_counter() - start)


def _background(st) -> bytes:
    """Đọc lúc Prometheus hỏi. Redis hoặc MySQL chết thì bỏ phần đó, số liệu HTTP vẫn ra; bản thân việc chết có cảnh báo riêng."""
    reg = CollectorRegistry()
    interval = Gauge('background_job_interval_seconds', 'Chu kỳ dự kiến của tiến trình nền', ['name'], registry=reg)
    for name, sec in JOBS.items():
        interval.labels(name).set(sec)
    try:
        seen = last_success(st.redis)
        last = Gauge('background_job_last_success_timestamp_seconds', 'Lần chạy thành công gần nhất, 0 = chưa có', ['name'], registry=reg)
        for name in JOBS:
            last.labels(name).set(seen.get(name, 0))
    except Exception:  # noqa: BLE001
        pass
    try:
        with st.engine.connect() as c:
            n = c.execute(text("SELECT COUNT(*) FROM outbox_events WHERE status = 'pending'")).scalar()
        Gauge('outbox_pending_events', 'Số sự kiện outbox đang chờ', registry=reg).set(n)
    except Exception:  # noqa: BLE001
        pass
    return generate_latest(reg)


def install(app: FastAPI) -> None:
    registry = CollectorRegistry()
    app.add_middleware(MetricsMiddleware, registry=registry)

    @app.get('/metrics', include_in_schema=False)
    def metrics(request: Request):
        return Response(generate_latest(registry) + _background(request.app.state), media_type=CONTENT_TYPE_LATEST)
