"""Ghi audit_log trong giao dịch riêng (vẫn lưu khi yêu cầu lỗi). Lọc khoá nhạy cảm khỏi detail."""
import json

from sqlalchemy import text
from sqlalchemy.orm import Session

from . import correlation

_SECRET = ('password', 'token', 'secret', 'authorization', 'hash')


def _clean(v):
    if isinstance(v, dict):
        return {k: '[ẩn]' if any(s in k.lower() for s in _SECRET) else _clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_clean(x) for x in v]
    return v


def write_audit(engine, action: str, entity_type: str, entity_id, *, actor_id: int | None = None,
                ip: str | None = None, detail: dict | None = None) -> None:
    with Session(engine) as s:
        s.execute(text('INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, ip, detail, correlation_id) '
                       'VALUES (:a, :ac, :et, :ei, :ip, :d, :cid)'),
                  {'cid': correlation.current(), 'a': actor_id, 'ac': action, 'et': entity_type, 'ei': str(entity_id)[:64], 'ip': ip,
                   'd': json.dumps(_clean(detail), ensure_ascii=False) if detail is not None else None})
        s.commit()
