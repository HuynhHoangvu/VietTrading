"""Đối tác (Pha 4): Trader gửi yêu cầu thành IB, nhân viên xét duyệt, đình chỉ hoặc kết thúc, đổi cây IB có bốn mắt và ngày hiệu lực, mã Trader Referral.
Trader Referral và IB là hai chương trình tách: Trader Referral không có quyền IB, không vào cây, thưởng tính theo plan ở Pha 5."""
from datetime import datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance.money import D

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, assert_different_person, get_db, require_permission
from ..crm.ib import add_ib_node, load_nodes
from .service import BLOCKS_ACCRUAL, apply_change, apply_due, new_trader_code, propose, set_status, transition_ok

router = APIRouter(prefix='/v1/partner')


class ApplyIn(BaseModel):
    message: str | None = Field(None, max_length=500)


class DecisionIn(BaseModel):
    decision: str = Field(pattern='^(approve|reject)$')
    reason: str | None = Field(None, max_length=255)
    parent_user_id: int | None = Field(None, ge=1)
    rebate_per_lot: Decimal | None = Field(None, ge=0)


class StatusIn(BaseModel):
    status: str = Field(pattern='^(active|suspended|terminated)$')
    reason: str | None = Field(None, max_length=255)


class ChangeIn(BaseModel):
    user_id: int = Field(ge=1)
    new_parent_user_id: int | None = Field(None, ge=1)
    move_subtree: bool = True
    effective_at: datetime | None = None
    reason: str | None = Field(None, max_length=255)


class ChangeDecisionIn(BaseModel):
    decision: str = Field(pattern='^(approve|reject)$')


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


def _mask(name: str) -> str:
    return ' '.join(w[0] + '*' * (len(w) - 1) if len(w) > 1 else w for w in name.split())


@router.get('/me')
def me(p: Principal = Depends(require_permission('partner.apply')), db: Session = Depends(get_db)):
    prof = db.execute(text('SELECT status, applied_at, decision_reason FROM ib_profiles WHERE user_id = :u'), {'u': p.id}).mappings().first()
    code = db.execute(text('SELECT code FROM trader_referral_codes WHERE user_id = :u'), {'u': p.id}).scalar()
    if code is None:
        code = new_trader_code(db)
        db.execute(text('INSERT INTO trader_referral_codes (user_id, code) VALUES (:u, :c)'), {'u': p.id, 'c': code})
        db.commit()
    node = db.execute(text('SELECT referral_code, rebate_per_lot, parent_user_id FROM ib_nodes WHERE user_id = :u'), {'u': p.id}).mappings().first()
    refs = db.execute(text('SELECT r.id, r.status, r.created_at, u.full_name FROM trader_referrals r JOIN users u ON u.id = r.referred_user_id '
                           'WHERE r.referrer_user_id = :u ORDER BY r.id DESC LIMIT 100'), {'u': p.id}).mappings().all()
    return {'ib_status': prof['status'] if prof else 'not_applied', 'applied_at': _iso(prof['applied_at']) if prof else None,
            'decision_reason': prof['decision_reason'] if prof else None, 'trader_code': code,
            'ib': {'referral_code': node['referral_code'], 'rebate_per_lot': str(node['rebate_per_lot']), 'has_parent': node['parent_user_id'] is not None} if node and prof and prof['status'] == 'active' else None,
            'referrals': [{'id': r['id'], 'name': _mask(r['full_name']), 'status': r['status'], 'created_at': _iso(r['created_at'])} for r in refs]}


@router.post('/apply', status_code=201)
def apply(body: ApplyIn, request: Request, p: Principal = Depends(require_permission('partner.apply'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT status FROM ib_profiles WHERE user_id = :u FOR UPDATE'), {'u': p.id}).scalar()
        if cur in ('pending', 'active', 'suspended'):
            raise ApiError(409, 'ib_already_applied', 'Bạn đã gửi yêu cầu hoặc đã là đối tác.')
        if cur == 'terminated':
            raise ApiError(409, 'ib_terminated', 'Quan hệ đối tác đã kết thúc, liên hệ nhân viên hỗ trợ.')
        if cur is None:
            s.execute(text("INSERT INTO ib_profiles (user_id, status, message) VALUES (:u, 'pending', :m)"), {'u': p.id, 'm': body.message})
            s.execute(text("INSERT INTO ib_status_history (user_id, from_status, to_status, changed_by) VALUES (:u, NULL, 'pending', :u)"), {'u': p.id})
        else:  # nộp lại sau khi bị từ chối
            s.execute(text("UPDATE ib_profiles SET message = :m, applied_at = NOW(3), decided_by = NULL, decided_at = NULL, decision_reason = NULL WHERE user_id = :u"), {'u': p.id, 'm': body.message})
            set_status(s, p.id, 'pending', p.id, None)
    write_audit(eng, 'partner.apply', 'user', p.id, actor_id=p.id, ip=ip_of(request), detail={})
    return {'ib_status': 'pending'}


@router.get('/applications')
def applications(request: Request, status: str | None = Query(None, pattern='^(pending|active|suspended|rejected|terminated)$'),
                 p: Principal = Depends(require_permission('partner.view')), db: Session = Depends(get_db)):
    apply_due(request.app.state.engine)
    rows = db.execute(text('SELECT ip.user_id, u.full_name, u.email, ip.status, ip.message, ip.applied_at, ip.decided_at, ip.decision_reason, n.rebate_per_lot, n.parent_user_id, '
                           '(SELECT COUNT(*) FROM client_profiles cp WHERE cp.ib_user_id = ip.user_id) AS client_count '
                           'FROM ib_profiles ip JOIN users u ON u.id = ip.user_id LEFT JOIN ib_nodes n ON n.user_id = ip.user_id '
                           'WHERE (:s IS NULL OR ip.status = :s) ORDER BY ip.status = \'pending\' DESC, ip.applied_at DESC LIMIT 300'), {'s': status}).mappings().all()
    return [{**r, 'rebate_per_lot': str(r['rebate_per_lot']) if r['rebate_per_lot'] is not None else None, 'applied_at': _iso(r['applied_at']), 'decided_at': _iso(r['decided_at'])} for r in rows]


@router.post('/applications/{user_id}/decision')
def decide(body: DecisionIn, request: Request, user_id: int = Path(ge=1), p: Principal = Depends(require_permission('partner.decide'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT status FROM ib_profiles WHERE user_id = :u FOR UPDATE'), {'u': user_id}).scalar()
        if cur is None:
            raise ApiError(404, 'not_found', 'Không có yêu cầu.')
        if cur != 'pending':
            raise ApiError(409, 'ib_not_pending', 'Yêu cầu đã được xử lý.')
        assert_different_person(p, user_id)
        if body.decision == 'reject':
            if not body.reason or not body.reason.strip():
                raise ApiError(422, 'validation_error', 'Từ chối cần có lý do.', errors=[{'field': 'reason', 'message': 'Nhập lý do'}])
            to = 'rejected'
        else:
            if body.rebate_per_lot is None:
                raise ApiError(422, 'validation_error', 'Cần mức rebate mỗi lot.', errors=[{'field': 'rebate_per_lot', 'message': 'Nhập rebate'}])
            if body.parent_user_id is not None and body.parent_user_id not in load_nodes(s):
                raise ApiError(422, 'invalid_ib_tree', 'IB cấp trên không có trong cây.')
            if not s.execute(text("SELECT 1 FROM user_roles WHERE user_id = :u AND role_code = 'ib'"), {'u': user_id}).first():
                s.execute(text("INSERT INTO user_roles (user_id, role_code, granted_by) VALUES (:u, 'ib', :b)"), {'u': user_id, 'b': p.id})
            add_ib_node(s, user_id, body.parent_user_id, body.rebate_per_lot)
            to = 'active'
        set_status(s, user_id, to, p.id, body.reason)
        s.execute(text('UPDATE ib_profiles SET decided_by = :b, decided_at = NOW(3), decision_reason = :r WHERE user_id = :u'), {'b': p.id, 'r': body.reason, 'u': user_id})
    write_audit(eng, f'partner.{body.decision}', 'user', user_id, actor_id=p.id, ip=ip_of(request), detail={'reason': body.reason, 'parent': body.parent_user_id, 'rebate': str(body.rebate_per_lot) if body.rebate_per_lot is not None else None})
    return {'user_id': user_id, 'ib_status': to}


@router.post('/{user_id}/status')
def change_status(body: StatusIn, request: Request, user_id: int = Path(ge=1), p: Principal = Depends(require_permission('partner.decide'))):
    if body.status in BLOCKS_ACCRUAL and not (body.reason and body.reason.strip()):
        raise ApiError(422, 'validation_error', 'Đình chỉ hoặc kết thúc cần có lý do.', errors=[{'field': 'reason', 'message': 'Nhập lý do'}])
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT status FROM ib_profiles WHERE user_id = :u FOR UPDATE'), {'u': user_id}).scalar()
        if cur is None:
            raise ApiError(404, 'not_found', 'Không có đối tác.')
        if not transition_ok(cur, body.status):
            raise ApiError(409, 'ib_transition_invalid', f'Không đổi được từ {cur} sang {body.status}.')
        set_status(s, user_id, body.status, p.id, body.reason)
    write_audit(eng, 'partner.status', 'user', user_id, actor_id=p.id, ip=ip_of(request), detail={'from': cur, 'to': body.status, 'reason': body.reason})
    return {'user_id': user_id, 'ib_status': body.status}


@router.get('/tree-changes')
def list_changes(request: Request, p: Principal = Depends(require_permission('partner.view')), db: Session = Depends(get_db)):
    apply_due(request.app.state.engine)
    db.commit()  # đóng ảnh chụp REPEATABLE READ mở từ lúc kiểm quyền, để truy vấn dưới thấy yêu cầu vừa áp
    rows = db.execute(text('SELECT r.id, r.user_id, u.full_name, r.new_parent_user_id, pu.full_name AS new_parent_name, r.move_subtree, r.status, r.effective_at, r.reason, r.requested_by, '
                           'r.requested_at, r.decided_by, r.applied_at FROM ib_tree_change_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users pu ON pu.id = r.new_parent_user_id '
                           'ORDER BY r.id DESC LIMIT 200')).mappings().all()
    return [{**r, 'move_subtree': bool(r['move_subtree']), 'effective_at': _iso(r['effective_at']), 'requested_at': _iso(r['requested_at']), 'applied_at': _iso(r['applied_at'])} for r in rows]


@router.post('/tree-changes', status_code=201)
def request_change(body: ChangeIn, request: Request, p: Principal = Depends(require_permission('partner.decide'))):
    at = (body.effective_at.astimezone(timezone.utc).replace(tzinfo=None) if body.effective_at and body.effective_at.tzinfo else body.effective_at) or datetime.utcnow()
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        propose(load_nodes(s), body.user_id, body.new_parent_user_id, body.move_subtree)  # kiểm sớm để không tạo yêu cầu chắc chắn lỗi
        if s.execute(text("SELECT 1 FROM ib_tree_change_requests WHERE user_id = :u AND status IN ('pending', 'approved')"), {'u': body.user_id}).first():
            raise ApiError(409, 'change_pending', 'Nút này đã có yêu cầu đổi cây đang chờ.')
        new = s.execute(text('INSERT INTO ib_tree_change_requests (user_id, new_parent_user_id, move_subtree, effective_at, reason, requested_by) VALUES (:u, :p, :m, :a, :r, :b)'),
                        {'u': body.user_id, 'p': body.new_parent_user_id, 'm': int(body.move_subtree), 'a': at, 'r': body.reason, 'b': p.id}).lastrowid
    write_audit(eng, 'partner.tree_change_request', 'user', body.user_id, actor_id=p.id, ip=ip_of(request), detail={'request': new, 'to': body.new_parent_user_id, 'subtree': body.move_subtree})
    return {'id': new, 'status': 'pending'}


@router.post('/tree-changes/{id}/decision')
def decide_change(body: ChangeDecisionIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('partner.decide'))):
    """Bốn mắt theo NGƯỜI: người tạo yêu cầu không tự duyệt, kể cả Super Admin."""
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        req = s.execute(text('SELECT * FROM ib_tree_change_requests WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not req:
            raise ApiError(404, 'not_found', 'Không có yêu cầu.')
        if req['status'] != 'pending':
            raise ApiError(409, 'change_not_pending', 'Yêu cầu đã được xử lý.')
        assert_different_person(p, req['requested_by'])
        to = 'approved' if body.decision == 'approve' else 'rejected'
        s.execute(text('UPDATE ib_tree_change_requests SET status = :t, decided_by = :b, decided_at = NOW(3) WHERE id = :i'), {'t': to, 'b': p.id, 'i': id})
    write_audit(eng, f'partner.tree_change_{body.decision}', 'user', req['user_id'], actor_id=p.id, ip=ip_of(request), detail={'request': id})
    if to == 'approved':
        apply_due(eng)  # tới hạn thì áp ngay, chưa tới hạn thì chờ lần mở màn kế tiếp (Pha 8 chuyển sang worker)
    return {'id': id, 'status': to}
