"""Giám sát outbox (Pha 8): hàng đợi sự kiện, sự kiện lỗi, chạy lại, chạy worker một vòng. Mọi sự kiện mang correlation_id nối tới audit_log."""
import json

from fastapi import APIRouter, Depends, Path, Query, Request
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, require_permission
from . import consumers  # noqa: F401  đăng ký consumer cho POST /run
from .service import requeue, tick

router = APIRouter(prefix='/v1/outbox')
_COLS = 'id, event_type, aggregate_type, aggregate_id, status, attempts, max_attempts, next_attempt_at, last_error, correlation_id, created_at, processed_at'


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


def _row(r) -> dict:
    return {**r, 'next_attempt_at': _iso(r['next_attempt_at']), 'created_at': _iso(r['created_at']), 'processed_at': _iso(r['processed_at'])}


@router.get('/stats')
def stats(p: Principal = Depends(require_permission('outbox.view')), db: Session = Depends(get_db)):
    c = {s: n for s, n in db.execute(text('SELECT status, COUNT(*) FROM outbox_events GROUP BY status'))}
    return {'pending': c.get('pending', 0), 'done': c.get('done', 0), 'dead': c.get('dead', 0),
            'retrying': db.execute(text("SELECT COUNT(*) FROM outbox_events WHERE status = 'pending' AND attempts > 0")).scalar(),
            'oldest_pending_seconds': db.execute(text("SELECT TIMESTAMPDIFF(SECOND, MIN(created_at), UTC_TIMESTAMP(3)) FROM outbox_events WHERE status = 'pending'")).scalar()}


@router.get('/events')
def events(status: str | None = Query(None, pattern='^(pending|done|dead)$'), limit: int = Query(50, ge=1, le=200),
           p: Principal = Depends(require_permission('outbox.view')), db: Session = Depends(get_db)):
    rows = db.execute(text(f'SELECT {_COLS} FROM outbox_events WHERE (:s IS NULL OR status = :s) ORDER BY id DESC LIMIT :l'), {'s': status, 'l': limit}).mappings().all()
    return [_row(r) for r in rows]


@router.get('/events/{id}')
def event(id: int = Path(ge=1), p: Principal = Depends(require_permission('outbox.view')), db: Session = Depends(get_db)):
    r = db.execute(text(f'SELECT {_COLS}, payload FROM outbox_events WHERE id = :i'), {'i': id}).mappings().first()
    if not r:
        raise ApiError(404, 'not_found', 'Không có sự kiện.')
    audit = db.execute(text('SELECT id, action, entity_type, entity_id, actor_user_id, created_at FROM audit_log WHERE correlation_id = :c ORDER BY id LIMIT 50'), {'c': r['correlation_id']}).mappings().all()
    done = [x[0] for x in db.execute(text('SELECT consumer FROM outbox_consumer_log WHERE event_id = :i ORDER BY consumer'), {'i': id})]
    pl = json.loads(r['payload']) if isinstance(r['payload'], (str, bytes)) else r['payload']
    return {**_row({k: v for k, v in r.items() if k != 'payload'}), 'payload': pl, 'consumers_done': done,
            'audit': [{**a, 'created_at': _iso(a['created_at'])} for a in audit]}


@router.post('/events/{id}/retry')
def retry(request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('outbox.manage'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        if not requeue(s, id):
            raise ApiError(409, 'event_not_retryable', 'Chỉ chạy lại được sự kiện đang chờ hoặc đã dead.')
    write_audit(eng, 'outbox.retry', 'outbox_event', id, actor_id=p.id, ip=ip_of(request))
    return {'id': id, 'status': 'pending'}


@router.post('/run')
def run(request: Request, p: Principal = Depends(require_permission('outbox.manage'))):
    res = tick(request.app.state.engine)
    write_audit(request.app.state.engine, 'outbox.run', 'outbox_event', 0, actor_id=p.id, ip=ip_of(request), detail=res)
    return res
