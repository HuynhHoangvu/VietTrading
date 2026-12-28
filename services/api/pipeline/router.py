"""Pipeline CRM (Pha 3): bảng cột kéo thả, lead, hoạt động, việc cần làm, giao và chuyển chủ sở hữu. Phạm vi theo quyền pipeline.* (own, team, department, branch, all)."""
from datetime import datetime

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, grant_of, org_staff_ids, require_permission
from .service import CRM_ROLES, STAGES, record_assignment, sync_clients

router = APIRouter(prefix='/v1/pipeline')
Stage = '^(' + '|'.join(STAGES) + ')$'


class LeadIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: str | None = Field(None, max_length=255, pattern=r'^[^@\s]{1,64}@[^@\s]+\.[^@\s]+$')
    phone: str | None = Field(None, max_length=32)
    source: str = Field('manual', max_length=40)
    note: str | None = Field(None, max_length=500)
    owner_user_id: int | None = Field(None, ge=1)


class LeadPatch(BaseModel):
    stage: str | None = Field(None, pattern=Stage)
    full_name: str | None = Field(None, min_length=2, max_length=120)
    phone: str | None = Field(None, max_length=32)
    note: str | None = Field(None, max_length=500)


class OwnerIn(BaseModel):
    owner_user_id: int | None = Field(None, ge=1)
    reason: str | None = Field(None, max_length=255)


class ActivityIn(BaseModel):
    kind: str = Field('note', pattern='^(note|call|meeting)$')
    body: str = Field(min_length=1, max_length=1000)


class TaskIn(BaseModel):
    lead_id: int = Field(ge=1)
    title: str = Field(min_length=2, max_length=160)
    due_at: datetime | None = None


class TaskPatch(BaseModel):
    done: bool


def owners_of(db: Session, p: Principal, cap: str) -> set[int] | None:
    """Tập chủ sở hữu mà người gọi được thao tác. None = tất cả (và cả card chưa có chủ). Luôn gồm chính mình."""
    g = grant_of(db, p, cap)
    if g is None:
        raise ApiError(403, 'forbidden_role')
    if 'all' in g.scopes:
        return None
    return {p.id} | org_staff_ids(db, p, g.scopes)


def _lead(db: Session, lead_id: int, owners: set[int] | None, lock: bool = False) -> dict:
    row = db.execute(text('SELECT * FROM crm_leads WHERE id = :i' + (' FOR UPDATE' if lock else '')), {'i': lead_id}).mappings().first()
    if not row:
        raise ApiError(404, 'not_found', 'Không có lead.')
    if owners is not None and row['owner_user_id'] not in owners:
        raise ApiError(403, 'forbidden_scope')
    return dict(row)


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


def _card(r) -> dict:
    return {**{k: r[k] for k in ('id', 'full_name', 'email', 'phone', 'stage', 'owner_user_id', 'owner_name', 'source', 'client_user_id', 'open_tasks')}, 'updated_at': _iso(r['updated_at'])}


@router.get('/board')
def board(p: Principal = Depends(require_permission('pipeline.view')), db: Session = Depends(get_db)):
    owners = owners_of(db, p, 'pipeline.view')
    sync_clients(db)
    db.commit()  # kết thúc giao dịch cũ để truy vấn bên dưới thấy card vừa đồng bộ
    sql = ('SELECT l.id, l.full_name, l.email, l.phone, l.stage, l.owner_user_id, o.full_name AS owner_name, l.source, l.client_user_id, l.updated_at, '
           '(SELECT COUNT(*) FROM crm_tasks t WHERE t.lead_id = l.id AND t.done_at IS NULL) AS open_tasks '
           'FROM crm_leads l LEFT JOIN users o ON o.id = l.owner_user_id ')
    if owners is None:
        rows = db.execute(text(sql + 'ORDER BY l.updated_at DESC LIMIT 1000')).mappings().all()
    else:
        rows = db.execute(text(sql + 'WHERE l.owner_user_id IN :o ORDER BY l.updated_at DESC LIMIT 1000').bindparams(bindparam('o', expanding=True)), {'o': sorted(owners)}).mappings().all()
    cols = {s: [] for s in STAGES}
    for r in rows:
        cols[r['stage']].append(_card(r))
    return {'stages': [{'stage': s, 'cards': cols[s]} for s in STAGES], 'total': len(rows)}


@router.get('/owners')
def owners(p: Principal = Depends(require_permission('pipeline.assign')), db: Session = Depends(get_db)):
    """Nhân viên có thể nhận lead trong phạm vi giao việc của người gọi."""
    scope = owners_of(db, p, 'pipeline.assign')
    sql = "SELECT id, full_name, role FROM users WHERE status = 'active' AND role IN :r"
    q = text(sql + (' AND id IN :o' if scope is not None else ' ORDER BY full_name')).bindparams(bindparam('r', expanding=True), *([bindparam('o', expanding=True)] if scope is not None else []))
    rows = db.execute(q, {'r': list(CRM_ROLES), **({'o': sorted(scope)} if scope is not None else {})}).mappings().all()
    return [dict(r) for r in sorted(rows, key=lambda r: r['full_name'])]


@router.post('/leads', status_code=201)
def create_lead(body: LeadIn, request: Request, p: Principal = Depends(require_permission('pipeline.edit')), db: Session = Depends(get_db)):
    owner = p.id
    if body.owner_user_id and body.owner_user_id != p.id:
        scope = owners_of(db, p, 'pipeline.assign')
        if scope is not None and body.owner_user_id not in scope:
            raise ApiError(403, 'forbidden_scope')
        owner = body.owner_user_id
    eng = request.app.state.engine
    try:
        with Session(eng) as s, s.begin():
            if s.execute(text("SELECT role FROM users WHERE id = :i AND status = 'active'"), {'i': owner}).scalar() not in CRM_ROLES:
                raise ApiError(422, 'validation_error', 'Người nhận phải là nhân viên CRM đang hoạt động.')
            new = s.execute(text('INSERT INTO crm_leads (full_name, email, phone, source, note, owner_user_id, created_by) VALUES (:n, :e, :p, :s, :t, :o, :b)'),
                            {'n': body.full_name.strip(), 'e': body.email and body.email.lower(), 'p': body.phone, 's': body.source, 't': body.note, 'o': owner, 'b': p.id}).lastrowid
            s.execute(text("INSERT INTO crm_activities (lead_id, kind, to_value, actor_user_id) VALUES (:i, 'assign', :o, :a)"), {'i': new, 'o': str(owner), 'a': p.id})
    except IntegrityError:
        raise ApiError(409, 'lead_duplicate', 'Email này đã có trong pipeline.') from None
    write_audit(eng, 'pipeline.lead_create', 'crm_lead', new, actor_id=p.id, ip=ip_of(request), detail={'owner': owner})
    return {'id': new, 'stage': 'new_lead', 'owner_user_id': owner}


@router.patch('/leads/{id}')
def patch_lead(body: LeadPatch, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('pipeline.edit')), db: Session = Depends(get_db)):
    if body.model_dump(exclude_none=True) == {}:
        raise ApiError(422, 'validation_error', 'Không có gì để đổi.')
    owners = owners_of(db, p, 'pipeline.edit')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = _lead(s, id, owners, lock=True)
        changed = False
        if body.stage and body.stage != cur['stage']:
            s.execute(text('UPDATE crm_leads SET stage = :t WHERE id = :i'), {'t': body.stage, 'i': id})
            s.execute(text("INSERT INTO crm_activities (lead_id, kind, from_value, to_value, actor_user_id) VALUES (:i, 'stage_change', :f, :t, :a)"),
                      {'i': id, 'f': cur['stage'], 't': body.stage, 'a': p.id})
            changed = True
        for col in ('full_name', 'phone', 'note'):
            v = getattr(body, col)
            if v is not None and v != cur[col]:
                s.execute(text(f'UPDATE crm_leads SET {col} = :v WHERE id = :i'), {'v': v, 'i': id})  # tên cột lấy từ danh sách cố định ở trên
                changed = True
    if body.stage and body.stage != cur['stage']:
        write_audit(eng, 'pipeline.stage', 'crm_lead', id, actor_id=p.id, ip=ip_of(request), detail={'from': cur['stage'], 'to': body.stage})
    return {'id': id, 'stage': body.stage or cur['stage'], 'changed': changed}


@router.put('/leads/{id}/owner')
def set_owner(body: OwnerIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('pipeline.assign')), db: Session = Depends(get_db)):
    scope = owners_of(db, p, 'pipeline.assign')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = _lead(s, id, scope, lock=True)
        if body.owner_user_id is not None:
            role = s.execute(text("SELECT role FROM users WHERE id = :i AND status = 'active'"), {'i': body.owner_user_id}).scalar()
            if role not in CRM_ROLES:
                raise ApiError(422, 'validation_error', 'Người nhận phải là nhân viên CRM đang hoạt động.')
            if scope is not None and body.owner_user_id not in scope:
                raise ApiError(403, 'forbidden_scope')
        if cur['owner_user_id'] == body.owner_user_id:
            return {'id': id, 'owner_user_id': body.owner_user_id, 'changed': False}
        if cur['client_user_id']:
            record_assignment(s, cur['client_user_id'], body.owner_user_id, p.id, body.reason)
        else:
            s.execute(text('UPDATE crm_leads SET owner_user_id = :o WHERE id = :i'), {'o': body.owner_user_id, 'i': id})
        s.execute(text("INSERT INTO crm_activities (lead_id, kind, body, from_value, to_value, actor_user_id) VALUES (:i, 'assign', :r, :f, :t, :a)"),
                  {'i': id, 'r': body.reason, 'f': cur['owner_user_id'] and str(cur['owner_user_id']), 't': body.owner_user_id and str(body.owner_user_id), 'a': p.id})
    write_audit(eng, 'pipeline.assign', 'crm_lead', id, actor_id=p.id, ip=ip_of(request), detail={'from': cur['owner_user_id'], 'to': body.owner_user_id, 'reason': body.reason})
    return {'id': id, 'owner_user_id': body.owner_user_id, 'changed': True}


@router.get('/leads/{id}/activities')
def activities(id: int = Path(ge=1), p: Principal = Depends(require_permission('pipeline.view')), db: Session = Depends(get_db)):
    _lead(db, id, owners_of(db, p, 'pipeline.view'))
    rows = db.execute(text('SELECT a.id, a.kind, a.body, a.from_value, a.to_value, a.created_at, u.full_name AS actor_name FROM crm_activities a '
                           'LEFT JOIN users u ON u.id = a.actor_user_id WHERE a.lead_id = :i ORDER BY a.id DESC LIMIT 200'), {'i': id}).mappings().all()
    return [{**r, 'created_at': _iso(r['created_at'])} for r in rows]


@router.post('/leads/{id}/activities', status_code=201)
def add_activity(body: ActivityIn, id: int = Path(ge=1), p: Principal = Depends(require_permission('pipeline.edit')), db: Session = Depends(get_db)):
    _lead(db, id, owners_of(db, p, 'pipeline.edit'))
    new = db.execute(text('INSERT INTO crm_activities (lead_id, kind, body, actor_user_id) VALUES (:i, :k, :b, :a)'), {'i': id, 'k': body.kind, 'b': body.body, 'a': p.id}).lastrowid
    db.commit()
    return {'id': new}


@router.get('/tasks')
def tasks(done: bool = Query(False), p: Principal = Depends(require_permission('pipeline.view')), db: Session = Depends(get_db)):
    owners = owners_of(db, p, 'pipeline.view')
    sql = ('SELECT t.id, t.lead_id, l.full_name AS lead_name, t.owner_user_id, t.title, t.due_at, t.done_at FROM crm_tasks t JOIN crm_leads l ON l.id = t.lead_id WHERE '
           + ('t.done_at IS NOT NULL' if done else 't.done_at IS NULL') + (' AND t.owner_user_id IN :o' if owners is not None else '') + ' ORDER BY t.due_at IS NULL, t.due_at, t.id LIMIT 200')
    q = text(sql).bindparams(*([bindparam('o', expanding=True)] if owners is not None else []))
    rows = db.execute(q, {'o': sorted(owners)} if owners is not None else {}).mappings().all()
    return [{**r, 'due_at': _iso(r['due_at']), 'done_at': _iso(r['done_at'])} for r in rows]


@router.post('/tasks', status_code=201)
def add_task(body: TaskIn, p: Principal = Depends(require_permission('pipeline.edit')), db: Session = Depends(get_db)):
    lead = _lead(db, body.lead_id, owners_of(db, p, 'pipeline.edit'))
    new = db.execute(text('INSERT INTO crm_tasks (lead_id, owner_user_id, title, due_at) VALUES (:l, :o, :t, :d)'),
                     {'l': body.lead_id, 'o': lead['owner_user_id'] or p.id, 't': body.title.strip(), 'd': body.due_at}).lastrowid
    db.commit()
    return {'id': new}


@router.patch('/tasks/{id}')
def patch_task(body: TaskPatch, id: int = Path(ge=1), p: Principal = Depends(require_permission('pipeline.edit')), db: Session = Depends(get_db)):
    owners = owners_of(db, p, 'pipeline.edit')
    row = db.execute(text('SELECT owner_user_id FROM crm_tasks WHERE id = :i'), {'i': id}).first()
    if not row:
        raise ApiError(404, 'not_found', 'Không có việc.')
    if owners is not None and row[0] not in owners:
        raise ApiError(403, 'forbidden_scope')
    db.execute(text('UPDATE crm_tasks SET done_at = ' + ('NOW(3)' if body.done else 'NULL') + ' WHERE id = :i'), {'i': id})
    db.commit()
    return {'id': id, 'done': body.done}
