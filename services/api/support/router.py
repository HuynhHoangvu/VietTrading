"""Hỗ trợ khách hàng (Pha 9): phiếu, tin nhắn (có ghi chú nội bộ), SLA, bài hướng dẫn song ngữ. Nhân viên chỉ thấy phiếu của khách trong phạm vi hoặc phiếu giao cho mình."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, assert_user_in_scope, get_db, get_principal, grant_of, require_permission, visible_user_ids
from .service import can_move, sla_due, sla_state

router = APIRouter(prefix='/v1/support')
CATS = '^(account|funding|trading|kyc|other)$'
NON_STAFF = ('client', 'ib', 'master_ib')


class TicketIn(BaseModel):
    subject: str = Field(min_length=3, max_length=160)
    category: str = Field('other', pattern=CATS)
    body: str = Field(min_length=1, max_length=2000)


class MsgIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)
    internal: bool = False


class PatchIn(BaseModel):
    status: str | None = Field(None, pattern='^(open|pending|resolved|closed)$')
    priority: str | None = Field(None, pattern='^(low|normal|high|urgent)$')


class AssignIn(BaseModel):
    user_id: int | None = Field(None, ge=1)


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


def _view(r, now: datetime) -> dict:
    return {**{k: r[k] for k in ('id', 'user_id', 'subject', 'category', 'priority', 'status', 'assigned_to')}, **{k: r[k] for k in ('email', 'assignee_name') if k in r},
            'sla_due_at': _iso(r['sla_due_at']), 'first_response_at': _iso(r['first_response_at']), 'created_at': _iso(r['created_at']), 'updated_at': _iso(r['updated_at']),
            'sla': sla_state(r['created_at'], r['priority'], r['first_response_at'], now)}


def _msgs(db: Session, tid: int, internal: bool) -> list[dict]:
    rows = db.execute(text('SELECT m.id, m.author_user_id, u.full_name AS author_name, u.role AS author_role, m.body, m.is_internal, m.created_at FROM ticket_messages m '
                           'JOIN users u ON u.id = m.author_user_id WHERE m.ticket_id = :t AND (:i = 1 OR m.is_internal = 0) ORDER BY m.id'), {'t': tid, 'i': 1 if internal else 0}).mappings().all()
    return [{**r, 'is_internal': bool(r['is_internal']), 'created_at': _iso(r['created_at'])} for r in rows]


def _staff_ticket(db: Session, p: Principal, tid: int, lock: bool = False) -> dict:
    t = db.execute(text('SELECT * FROM tickets WHERE id = :i' + (' FOR UPDATE' if lock else '')), {'i': tid}).mappings().first()
    if not t:
        raise ApiError(404, 'not_found', 'Không có phiếu.')
    if t['assigned_to'] != p.id:
        assert_user_in_scope(db, p, t['user_id'])
    return dict(t)


@router.post('/tickets', status_code=201)
def create(body: TicketIn, request: Request, p: Principal = Depends(require_permission('portal.tickets.create'))):
    eng, now = request.app.state.engine, _now()
    with Session(eng) as s, s.begin():
        tid = s.execute(text('INSERT INTO tickets (user_id, subject, category, priority, sla_due_at, created_at) VALUES (:u, :s, :c, :p, :d, :n)'),
                        {'u': p.id, 's': body.subject.strip(), 'c': body.category, 'p': 'normal', 'd': sla_due(now, 'normal'), 'n': now}).lastrowid
        s.execute(text('INSERT INTO ticket_messages (ticket_id, author_user_id, body) VALUES (:t, :u, :b)'), {'t': tid, 'u': p.id, 'b': body.body})
    write_audit(eng, 'ticket.create', 'ticket', tid, actor_id=p.id, ip=ip_of(request), detail={'category': body.category})
    return {'id': tid, 'status': 'open'}


@router.get('/tickets/mine')
def mine(p: Principal = Depends(require_permission('portal.tickets.create')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT * FROM tickets WHERE user_id = :u ORDER BY id DESC LIMIT 100'), {'u': p.id}).mappings().all()
    now = _now()
    return [_view(r, now) for r in rows]


@router.get('/tickets/mine/{id}')
def mine_one(id: int = Path(ge=1), p: Principal = Depends(require_permission('portal.tickets.create')), db: Session = Depends(get_db)):
    t = db.execute(text('SELECT * FROM tickets WHERE id = :i AND user_id = :u'), {'i': id, 'u': p.id}).mappings().first()
    if not t:
        raise ApiError(404, 'not_found', 'Không có phiếu.')
    return {**_view(t, _now()), 'messages': _msgs(db, id, False)}


@router.post('/tickets/mine/{id}/messages', status_code=201)
def mine_reply(body: MsgIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('portal.tickets.create'))):
    with Session(request.app.state.engine) as s, s.begin():
        t = s.execute(text('SELECT status FROM tickets WHERE id = :i AND user_id = :u FOR UPDATE'), {'i': id, 'u': p.id}).mappings().first()
        if not t:
            raise ApiError(404, 'not_found', 'Không có phiếu.')
        if t['status'] == 'closed':
            raise ApiError(409, 'ticket_closed', 'Phiếu đã đóng, hãy tạo phiếu mới.')
        s.execute(text('INSERT INTO ticket_messages (ticket_id, author_user_id, body) VALUES (:t, :u, :b)'), {'t': id, 'u': p.id, 'b': body.body})
        s.execute(text("UPDATE tickets SET status = 'open' WHERE id = :i AND status IN ('pending', 'resolved')"), {'i': id})  # khách trả lời thì phiếu mở lại
    return {'id': id}


def _scoped(db: Session, p: Principal) -> tuple[str, dict]:
    ids = visible_user_ids(db, p)
    return ('1 = 1', {}) if ids is None else ('(t.user_id IN :ids OR t.assigned_to = :me)', {'ids': sorted(ids) or [0], 'me': p.id})


@router.get('/tickets')
def tickets(status: str | None = Query(None, pattern='^(open|pending|resolved|closed)$'), assigned: str | None = Query(None, pattern='^(me|none)$'), limit: int = Query(100, ge=1, le=200),
            p: Principal = Depends(require_permission('support.tickets.view')), db: Session = Depends(get_db)):
    where, prm = _scoped(db, p)
    q = text('SELECT t.*, u.email, a.full_name AS assignee_name FROM tickets t JOIN users u ON u.id = t.user_id LEFT JOIN users a ON a.id = t.assigned_to '
             f"WHERE {where} AND (:s IS NULL OR t.status = :s) AND (:a IS NULL OR (:a = 'me' AND t.assigned_to = :uid) OR (:a = 'none' AND t.assigned_to IS NULL)) "
             'ORDER BY FIELD(t.status, "open", "pending", "resolved", "closed"), t.sla_due_at LIMIT :l')
    if 'ids' in prm:
        q = q.bindparams(bindparam('ids', expanding=True))
    rows = db.execute(q, {**prm, 's': status, 'a': assigned, 'uid': p.id, 'l': limit}).mappings().all()
    now = _now()
    return [_view(r, now) for r in rows]


@router.get('/tickets/{id}')
def ticket(id: int = Path(ge=1), p: Principal = Depends(require_permission('support.tickets.view')), db: Session = Depends(get_db)):
    t = _staff_ticket(db, p, id)
    who = db.execute(text('SELECT email FROM users WHERE id = :u'), {'u': t['user_id']}).scalar()
    return {**_view({**t, 'email': who}, _now()), 'messages': _msgs(db, id, True)}


@router.post('/tickets/{id}/messages', status_code=201)
def reply(body: MsgIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('support.tickets.reply'))):
    eng, now = request.app.state.engine, _now()
    with Session(eng) as s, s.begin():
        t = _staff_ticket(s, p, id, lock=True)
        if t['status'] == 'closed':
            raise ApiError(409, 'ticket_closed', 'Phiếu đã đóng.')
        s.execute(text('INSERT INTO ticket_messages (ticket_id, author_user_id, body, is_internal) VALUES (:t, :u, :b, :i)'), {'t': id, 'u': p.id, 'b': body.body, 'i': 1 if body.internal else 0})
        if not body.internal:  # ghi chú nội bộ không tính là đã trả lời khách
            s.execute(text("UPDATE tickets SET first_response_at = COALESCE(first_response_at, :n), status = IF(status = 'open', 'pending', status), "
                           'assigned_to = COALESCE(assigned_to, :u) WHERE id = :i'), {'n': now, 'u': p.id, 'i': id})
    write_audit(eng, 'ticket.reply', 'ticket', id, actor_id=p.id, ip=ip_of(request), detail={'internal': body.internal})
    return {'id': id}


@router.patch('/tickets/{id}')
def patch(body: PatchIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('support.tickets.reply'))):
    if body.status is None and body.priority is None:
        raise ApiError(422, 'validation_error', 'Không có gì để đổi.')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        t = _staff_ticket(s, p, id, lock=True)
        if body.status and body.status != t['status']:
            if not can_move(t['status'], body.status):
                raise ApiError(409, 'invalid_transition', f"Không chuyển được từ {t['status']} sang {body.status}.")
            s.execute(text("UPDATE tickets SET status = :s, resolved_at = IF(:s = 'resolved', UTC_TIMESTAMP(3), resolved_at) WHERE id = :i"), {'s': body.status, 'i': id})
        if body.priority and body.priority != t['priority']:
            s.execute(text('UPDATE tickets SET priority = :p, sla_due_at = :d WHERE id = :i'), {'p': body.priority, 'd': sla_due(t['created_at'], body.priority), 'i': id})  # hạn tính lại từ lúc tạo
    write_audit(eng, 'ticket.update', 'ticket', id, actor_id=p.id, ip=ip_of(request), detail=body.model_dump(exclude_none=True))
    return {'id': id}


@router.put('/tickets/{id}/assignee')
def assign(body: AssignIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('support.tickets.reply'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        _staff_ticket(s, p, id, lock=True)
        target = body.user_id
        if target is not None and target != p.id and grant_of(s, p, 'support.tickets.assign') is None:
            raise ApiError(403, 'forbidden_role', 'Chỉ người có quyền giao phiếu mới giao cho người khác.')
        if target is not None:
            role = s.execute(text("SELECT role FROM users WHERE id = :u AND status = 'active'"), {'u': target}).scalar()
            if role is None or role in NON_STAFF:
                raise ApiError(422, 'validation_error', 'Người nhận phiếu phải là nhân viên đang hoạt động.')
        s.execute(text('UPDATE tickets SET assigned_to = :a WHERE id = :i'), {'a': target, 'i': id})
    write_audit(eng, 'ticket.assign', 'ticket', id, actor_id=p.id, ip=ip_of(request), detail={'assigned_to': target})
    return {'id': id, 'assigned_to': target}


class KbIn(BaseModel):
    title_vi: str = Field(min_length=3, max_length=160)
    title_en: str = Field(min_length=3, max_length=160)
    body_vi: str = Field(min_length=3, max_length=8000)
    body_en: str = Field(min_length=3, max_length=8000)
    published: bool = True


@router.get('/kb')
def kb(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT slug, title_vi, title_en, body_vi, body_en, published, updated_at FROM kb_articles ORDER BY slug')).mappings().all()
    editor = grant_of(db, p, 'kb.manage') is not None
    return [{**r, 'published': bool(r['published']), 'updated_at': _iso(r['updated_at'])} for r in rows if r['published'] or editor]


@router.put('/kb/{slug}')
def kb_put(body: KbIn, request: Request, slug: str = Path(min_length=2, max_length=64, pattern='^[a-z0-9-]+$'), p: Principal = Depends(require_permission('kb.manage'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        s.execute(text('INSERT INTO kb_articles (slug, title_vi, title_en, body_vi, body_en, published, updated_by) VALUES (:s, :tv, :te, :bv, :be, :p, :u) '
                       'ON DUPLICATE KEY UPDATE title_vi = VALUES(title_vi), title_en = VALUES(title_en), body_vi = VALUES(body_vi), body_en = VALUES(body_en), published = VALUES(published), updated_by = VALUES(updated_by)'),
                  {'s': slug, 'tv': body.title_vi, 'te': body.title_en, 'bv': body.body_vi, 'be': body.body_en, 'p': 1 if body.published else 0, 'u': p.id})
    write_audit(eng, 'kb.put', 'kb_article', slug, actor_id=p.id, ip=ip_of(request))
    return {'slug': slug}
