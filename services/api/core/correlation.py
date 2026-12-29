"""Mã tương quan (correlation ID): một việc đi từ yêu cầu API vào sự kiện outbox, worker, rồi audit_log đều mang cùng mã."""
import logging
import re
import uuid
from contextvars import ContextVar

_cid: ContextVar[str | None] = ContextVar('correlation_id', default=None)
_OK = re.compile(r'^[A-Za-z0-9._-]{8,36}$')


def current() -> str | None:
    return _cid.get()


def tag_logs() -> None:
    """Gắn mã tương quan vào mọi dòng log (services/api/log_config.json in ra), để tìm hết log của một request."""
    base = logging.getLogRecordFactory()
    if getattr(base, 'tagged', False):
        return

    def make(*a, **kw):
        rec = base(*a, **kw)
        rec.cid = current() or '-'
        return rec
    make.tagged = True
    logging.setLogRecordFactory(make)


def new_id() -> str:
    return str(uuid.uuid4())


def set_id(v: str | None):
    return _cid.set(v)


def reset(token) -> None:
    _cid.reset(token)


def clean(v: str | None) -> str:
    """Nhận mã do bên gọi gửi nếu đúng dạng, không thì tạo mới (không tin chuỗi lạ vào log)."""
    return v if v and _OK.match(v) else new_id()


class CorrelationMiddleware:
    """ASGI thuần: đọc X-Correlation-ID, đặt vào ngữ cảnh, trả lại ở header phản hồi."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        raw = dict(scope['headers']).get(b'x-correlation-id', b'').decode('latin-1')
        cid = clean(raw)
        token = set_id(cid)

        async def send_with(msg):
            if msg['type'] == 'http.response.start':
                msg['headers'] = [*msg.get('headers', []), (b'x-correlation-id', cid.encode())]
            await send(msg)
        try:
            await self.app(scope, receive, send_with)
        finally:
            reset(token)
