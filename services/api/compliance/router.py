"""Tuân thủ (Pha 9): xác minh danh tính (khách gửi, nhân viên duyệt) và vụ việc tuân thủ. Kiểm toán viên chỉ đọc. Không nhận tệp thật, chỉ lưu loại và tên tệp."""
from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, assert_user_in_scope, get_db, require_permission, visible_user_ids
from ..outbox.service import emit
from .service import CASE_MOVES, KYC_DECISIONS, NOTE_REQUIRED, case_can_move

router = APIRouter(prefix='/v1/compliance')


class DocIn(BaseModel):
    doc_type: str = Field(pattern='^(id_card|passport|address_proof|selfie)$')
    file_name: str = Field(min_length=1, max_length=120)


class KycIn(BaseModel):
    documents: list[DocIn] = Field(min_length=1, max_length=4)


class DecisionIn(BaseModel):
    decision: str = Field(pattern='^(approve|reject|needs_info)$')
    note: str | None = Field(None, max_length=255)


class CaseIn(BaseModel):
    user_id: int | None = Field(None, ge=1)
    kind: str = Field('other', pattern='^(kyc_review|suspicious_activity|sanction_screening|other)$')
    severity: str = Field('medium', pattern='^(low|medium|high)$')
    summary: str = Field(min_length=3, max_length=255)


class CasePatch(BaseModel):
    status: str | None = Field(None, pattern='^(open|in_review|escalated|closed)$')
    resolution: str | None = Field(None, max_length=255)
    assign_me: bool = False


class NoteIn(BaseModel):
    body: str = Field(min_length=1, max_length=1000)


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


def _docs(db: Session, ids: list[int]) -> dict[int, list[dict]]:
    out: dict[int, list[dict]] = {i: [] for i in ids}
    if ids:
        q = text('SELECT kyc_request_id, doc_type, file_name FROM verification_documents WHERE kyc_request_id IN :ids ORDER BY id').bindparams(bindparam('ids', expanding=True))
        for r in db.execute(q, {'ids': ids}).mappings():
            out[r['kyc_request_id']].append({'doc_type': r['doc_type'], 'file_name': r['file_name']})
    return out


@router.post('/kyc', status_code=201)
def submit(body: KycIn, request: Request, p: Principal = Depends(require_permission('portal.kyc.submit'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT kyc_status FROM client_profiles WHERE user_id = :u FOR UPDATE'), {'u': p.id}).scalar()
        if cur is None:
            raise ApiError(409, 'no_client_profile', 'Tài khoản chưa có hồ sơ khách.')
        if cur == 'verified':
            raise ApiError(409, 'already_verified', 'Danh tính đã được xác minh.')
        last = s.execute(text('SELECT id, status FROM kyc_requests WHERE user_id = :u ORDER BY id DESC LIMIT 1 FOR UPDATE'), {'u': p.id}).mappings().first()
        if last and last['status'] == 'pending':
            raise ApiError(409, 'kyc_in_progress', 'Yêu cầu trước đang chờ xem xét.')
        if last and last['status'] == 'needs_info':  # bổ sung vào yêu cầu cũ để người duyệt thấy đủ lịch sử
            rid = last['id']
            s.execute(text("UPDATE kyc_requests SET status = 'pending', review_note = NULL WHERE id = :i"), {'i': rid})
        else:
            rid = s.execute(text('INSERT INTO kyc_requests (user_id) VALUES (:u)'), {'u': p.id}).lastrowid
        for d in body.documents:
            s.execute(text('INSERT INTO verification_documents (kyc_request_id, doc_type, file_name) VALUES (:r, :t, :f)'), {'r': rid, 't': d.doc_type, 'f': d.file_name.strip()})
        s.execute(text("UPDATE client_profiles SET kyc_status = 'pending' WHERE user_id = :u"), {'u': p.id})
    write_audit(eng, 'kyc.submit', 'kyc_request', rid, actor_id=p.id, ip=ip_of(request), detail={'documents': len(body.documents)})
    return {'id': rid, 'status': 'pending'}


@router.get('/kyc/mine')
def mine(p: Principal = Depends(require_permission('portal.kyc.submit')), db: Session = Depends(get_db)):
    st = db.execute(text('SELECT kyc_status FROM client_profiles WHERE user_id = :u'), {'u': p.id}).scalar() or 'none'
    r = db.execute(text('SELECT id, status, submitted_at, review_note FROM kyc_requests WHERE user_id = :u ORDER BY id DESC LIMIT 1'), {'u': p.id}).mappings().first()
    if not r:
        return {'kyc_status': st, 'request': None}
    return {'kyc_status': st, 'request': {**r, 'submitted_at': _iso(r['submitted_at']), 'documents': _docs(db, [r['id']])[r['id']]}}


@router.get('/kyc')
def queue(status: str | None = Query(None, pattern='^(pending|needs_info|approved|rejected)$'), p: Principal = Depends(require_permission('kyc.view')), db: Session = Depends(get_db)):
    ids = visible_user_ids(db, p)
    q = text('SELECT k.id, k.user_id, u.email, u.full_name, k.status, k.submitted_at, k.reviewed_by, k.reviewed_at, k.review_note FROM kyc_requests k JOIN users u ON u.id = k.user_id '
             'WHERE (:s IS NULL OR k.status = :s)' + ('' if ids is None else ' AND k.user_id IN :ids') + ' ORDER BY FIELD(k.status, "pending", "needs_info", "approved", "rejected"), k.id DESC LIMIT 200')
    if ids is not None:
        q = q.bindparams(bindparam('ids', expanding=True))
    rows = db.execute(q, {'s': status, **({} if ids is None else {'ids': sorted(ids) or [0]})}).mappings().all()
    docs = _docs(db, [r['id'] for r in rows])
    return [{**r, 'submitted_at': _iso(r['submitted_at']), 'reviewed_at': _iso(r['reviewed_at']), 'documents': docs[r['id']]} for r in rows]


@router.post('/kyc/{id}/decision')
def decide(body: DecisionIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('kyc.review'))):
    if body.decision in NOTE_REQUIRED and not (body.note or '').strip():
        raise ApiError(422, 'validation_error', 'Từ chối hoặc yêu cầu bổ sung cần nêu lý do.')
    eng = request.app.state.engine
    to, kyc = KYC_DECISIONS[body.decision]
    with Session(eng) as s, s.begin():
        k = s.execute(text('SELECT user_id, status FROM kyc_requests WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not k:
            raise ApiError(404, 'not_found', 'Không có yêu cầu.')
        assert_user_in_scope(s, p, k['user_id'])
        if k['status'] != 'pending':
            raise ApiError(409, 'kyc_not_pending', 'Yêu cầu không ở trạng thái chờ xem xét.')
        s.execute(text('UPDATE kyc_requests SET status = :t, reviewed_by = :b, reviewed_at = UTC_TIMESTAMP(3), review_note = :n WHERE id = :i'), {'t': to, 'b': p.id, 'n': (body.note or '').strip() or None, 'i': id})
        s.execute(text('UPDATE client_profiles SET kyc_status = :k WHERE user_id = :u'), {'k': kyc, 'u': k['user_id']})
        emit(s, 'kyc.decided', 'kyc_request', id, {'kyc_request_id': id, 'user_id': k['user_id'], 'status': to}, key=f'kyc.decided:{id}:{to}')
    write_audit(eng, f'kyc.{body.decision}', 'kyc_request', id, actor_id=p.id, ip=ip_of(request), detail={'user_id': k['user_id']})
    return {'id': id, 'status': to}


@router.get('/cases')
def cases(status: str | None = Query(None, pattern='^(open|in_review|escalated|closed)$'), p: Principal = Depends(require_permission('compliance.cases.view')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT c.id, c.user_id, u.email, c.kind, c.severity, c.status, c.summary, c.resolution, c.assigned_to, c.created_at, c.closed_at FROM compliance_cases c '
                           'LEFT JOIN users u ON u.id = c.user_id WHERE (:s IS NULL OR c.status = :s) ORDER BY FIELD(c.status, "open", "in_review", "escalated", "closed"), c.id DESC LIMIT 200'), {'s': status}).mappings().all()
    return [{**r, 'created_at': _iso(r['created_at']), 'closed_at': _iso(r['closed_at'])} for r in rows]


@router.post('/cases', status_code=201)
def open_case(body: CaseIn, request: Request, p: Principal = Depends(require_permission('compliance.cases.manage'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        if body.user_id is not None and not s.execute(text('SELECT 1 FROM users WHERE id = :u'), {'u': body.user_id}).first():
            raise ApiError(404, 'not_found', 'Không có người dùng.')
        cid = s.execute(text('INSERT INTO compliance_cases (user_id, kind, severity, summary, opened_by) VALUES (:u, :k, :s, :m, :b)'),
                        {'u': body.user_id, 'k': body.kind, 's': body.severity, 'm': body.summary.strip(), 'b': p.id}).lastrowid
    write_audit(eng, 'case.open', 'compliance_case', cid, actor_id=p.id, ip=ip_of(request), detail={'kind': body.kind, 'severity': body.severity})
    return {'id': cid, 'status': 'open'}


@router.get('/cases/{id}')
def case(id: int = Path(ge=1), p: Principal = Depends(require_permission('compliance.cases.view')), db: Session = Depends(get_db)):
    c = db.execute(text('SELECT c.*, u.email FROM compliance_cases c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = :i'), {'i': id}).mappings().first()
    if not c:
        raise ApiError(404, 'not_found', 'Không có vụ việc.')
    notes = db.execute(text('SELECT n.id, n.author_user_id, u.full_name AS author_name, n.body, n.created_at FROM compliance_case_notes n JOIN users u ON u.id = n.author_user_id WHERE n.case_id = :i ORDER BY n.id'), {'i': id}).mappings().all()
    return {**{k: v for k, v in c.items() if k not in ('created_at', 'updated_at', 'closed_at')}, 'created_at': _iso(c['created_at']), 'closed_at': _iso(c['closed_at']),
            'notes': [{**n, 'created_at': _iso(n['created_at'])} for n in notes]}


@router.patch('/cases/{id}')
def patch_case(body: CasePatch, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('compliance.cases.manage'))):
    if body.status is None and not body.assign_me:
        raise ApiError(422, 'validation_error', 'Không có gì để đổi.')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        c = s.execute(text('SELECT status FROM compliance_cases WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not c:
            raise ApiError(404, 'not_found', 'Không có vụ việc.')
        if body.status and body.status != c['status']:
            if not case_can_move(c['status'], body.status):
                raise ApiError(409, 'invalid_transition', f"Không chuyển được từ {c['status']} sang {body.status}.")
            if body.status == 'closed' and not (body.resolution or '').strip():
                raise ApiError(422, 'validation_error', 'Đóng vụ việc cần ghi kết luận.')
            s.execute(text("UPDATE compliance_cases SET status = :s, resolution = :r, closed_at = IF(:s = 'closed', UTC_TIMESTAMP(3), NULL) WHERE id = :i"),
                      {'s': body.status, 'r': (body.resolution or '').strip() or None, 'i': id})
        if body.assign_me:
            s.execute(text('UPDATE compliance_cases SET assigned_to = :u WHERE id = :i'), {'u': p.id, 'i': id})
    write_audit(eng, 'case.update', 'compliance_case', id, actor_id=p.id, ip=ip_of(request), detail=body.model_dump(exclude_none=True))
    return {'id': id}


@router.post('/cases/{id}/notes', status_code=201)
def add_note(body: NoteIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('compliance.cases.manage'))):
    with Session(request.app.state.engine) as s, s.begin():
        if not s.execute(text('SELECT 1 FROM compliance_cases WHERE id = :i'), {'i': id}).first():
            raise ApiError(404, 'not_found', 'Không có vụ việc.')
        nid = s.execute(text('INSERT INTO compliance_case_notes (case_id, author_user_id, body) VALUES (:c, :u, :b)'), {'c': id, 'u': p.id, 'b': body.body}).lastrowid
    return {'id': nid}
