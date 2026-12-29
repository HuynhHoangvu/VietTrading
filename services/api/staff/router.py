"""Khu nhân viên: quản lý người dùng nhân viên (admin), phân công khách (manager, admin), tra mã giới thiệu (công khai, có giới hạn tốc độ),
nhật ký kiểm toán, bảng rủi ro và đóng băng tài khoản. Ma trận quyền: docs/MA_TRAN_QUYEN.md. Quyền kiểm ở đây, giao diện chỉ ẩn cho gọn."""
import json

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core import ratelimit, security
from ..core.app import EMAIL, ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, grant_of, org_staff_ids, require_access, require_permission, scoped_user_ids
from ..crm import ib as ibmod
from ..crm import ledger
from ..crm.ledger import iso
from ..pipeline.service import record_assignment
from ..signup.router import weak_password

router = APIRouter(prefix='/v1')

STAFF_ROLES = ('admin', 'manager', 'ib', 'support', 'risk')
RISK_AUDIT_PREFIXES = ('risk.', 'trading.', 'funding.', 'account.')  # risk chỉ đọc nhật ký các hành động này
PageQ, SizeQ = Query(1, ge=1), Query(50, ge=1, le=200)


class StaffCreate(BaseModel):
    email: str = Field(max_length=255, pattern=EMAIL)
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=10, max_length=256)
    role: str = Field(pattern='^(manager|ib|support|risk|admin)$')
    parent_user_id: int | None = Field(None, ge=1)
    rebate_per_lot: str | None = Field(None, max_length=32)


class StaffPatch(BaseModel):
    role: str | None = Field(None, pattern='^(manager|support|risk|admin)$')
    status: str | None = Field(None, pattern='^(active|locked)$')


class AssignIn(BaseModel):
    support_user_id: int | None = Field(None, ge=1)


class FreezeIn(BaseModel):
    freeze: bool
    reason: str = Field(min_length=3, max_length=255)


def _user_out(r) -> dict:
    return {'id': r['id'], 'email': r['email'], 'full_name': r['full_name'], 'role': r['role'], 'status': r['status'], 'created_at': iso(r['created_at'])}


@router.get('/staff/users')
def list_staff(role: str | None = Query(None, pattern='^(admin|manager|ib|support|risk)$'), status: str | None = Query(None, pattern='^(active|locked|closed)$'),
               q: str | None = Query(None, max_length=100), page: int = PageQ, page_size: int = SizeQ,
               p: Principal = Depends(require_access(('manager',), ('users.manage',))), db: Session = Depends(get_db)):
    if grant_of(db, p, 'users.manage') is None:  # manager chỉ cần danh sách nhân viên CRM để phân công khách
        role = 'support'
    where, args = ["role <> 'client'", "email NOT LIKE '%@system.local'"], {}  # ẩn tài khoản hệ thống (cổng thanh toán)
    for col, v in (('role', role), ('status', status)):
        if v:
            where.append(f'{col} = :{col}')
            args[col] = v
    if q and q.strip():
        where.append('(full_name LIKE :q OR email LIKE :q)')
        args['q'] = '%' + q.strip().replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
    w = ' WHERE ' + ' AND '.join(where)
    total = db.execute(text(f'SELECT COUNT(*) FROM users{w}'), args).scalar()
    rows = db.execute(text(f'SELECT id, email, full_name, role, status, created_at FROM users{w} ORDER BY id LIMIT :l OFFSET :o'),
                      {**args, 'l': page_size, 'o': (page - 1) * page_size}).mappings()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [_user_out(r) for r in rows]}


@router.post('/staff/users', status_code=201)
def create_staff(body: StaffCreate, request: Request, p: Principal = Depends(require_permission('users.manage'))):
    email, eng = body.email.strip().lower(), request.app.state.engine
    bad = weak_password(body.password, email)
    if bad:
        raise ApiError(422, 'validation_error', bad, errors=[{'field': 'password', 'message': bad}])
    if body.role == 'ib' and body.rebate_per_lot is None:
        raise ApiError(422, 'validation_error', 'IB cần rebate_per_lot.', errors=[{'field': 'rebate_per_lot', 'message': 'Bắt buộc với IB'}])
    try:
        with Session(eng) as s, s.begin():
            uid = s.execute(text('INSERT INTO users (email, password_hash, full_name, role) VALUES (:e, :h, :n, :r)'),
                            {'e': email, 'h': security.hash_password(body.password), 'n': body.full_name.strip(), 'r': body.role}).lastrowid
            if body.role == 'ib':
                ibmod.add_ib_node(s, uid, body.parent_user_id, body.rebate_per_lot)
            row = s.execute(text('SELECT id, email, full_name, role, status, created_at FROM users WHERE id = :i'), {'i': uid}).mappings().one()
    except IntegrityError as e:
        if 'uq_users_email' in str(e):
            raise ApiError(409, 'email_exists', 'Email đã được dùng.') from None
        raise
    write_audit(eng, 'staff.create', 'user', uid, actor_id=p.id, ip=ip_of(request), detail={'role': body.role})
    return _user_out(row)


@router.patch('/staff/users/{id}')
def patch_staff(body: StaffPatch, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('users.manage'))):
    eng = request.app.state.engine
    if body.role is None and body.status is None:
        raise ApiError(422, 'validation_error', 'Không có gì để đổi.')
    with Session(eng) as s, s.begin():
        u = s.execute(text('SELECT id, role, status FROM users WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not u or u['role'] == 'client' or s.execute(text("SELECT 1 FROM users WHERE id = :i AND email LIKE '%@system.local'"), {'i': id}).first():
            raise ApiError(404, 'not_found', 'Không có nhân viên.')
        if id == p.id:
            raise ApiError(409, 'self_change_forbidden', 'Không tự đổi vai trò hoặc khóa chính mình.')
        if body.role and u['role'] == 'ib':
            raise ApiError(409, 'ib_role_fixed', 'IB gắn với cây IB, không đổi vai trò.')
        s.execute(text('UPDATE users SET role = COALESCE(:r, role), status = COALESCE(:s, status) WHERE id = :i'), {'r': body.role, 's': body.status, 'i': id})
        row = s.execute(text('SELECT id, email, full_name, role, status, created_at FROM users WHERE id = :i'), {'i': id}).mappings().one()
    write_audit(eng, 'staff.update', 'user', id, actor_id=p.id, ip=ip_of(request),
                detail={'from_role': u['role'], 'to_role': row['role'], 'from_status': u['status'], 'to_status': row['status']})
    return _user_out(row)


@router.put('/customers/{id}/assignment')
def assign_customer(body: AssignIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('customers.assign'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        ids = scoped_user_ids(s, p, 'customers.assign')
        if ids is not None:  # trưởng nhóm, trưởng phòng, giám đốc chi nhánh: chỉ khách và nhân viên trong phạm vi của mình
            staff = {p.id} | org_staff_ids(s, p, grant_of(s, p, 'customers.assign').scopes)
            if id not in ids or (body.support_user_id is not None and body.support_user_id not in staff):
                raise ApiError(403, 'forbidden_scope')
        if not s.execute(text('SELECT 1 FROM client_profiles WHERE user_id = :i'), {'i': id}).first():
            raise ApiError(404, 'not_found', 'Không có khách hàng.')
        if body.support_user_id is not None and s.execute(text("SELECT role FROM users WHERE id = :i AND status = 'active'"),
                                                           {'i': body.support_user_id}).scalar() not in ('support', 'sales'):
            raise ApiError(422, 'validation_error', 'Người nhận phải là nhân viên CRM (support hoặc sales) đang hoạt động.')
        old = s.execute(text('SELECT assigned_to FROM client_profiles WHERE user_id = :i'), {'i': id}).scalar()
        record_assignment(s, id, body.support_user_id, p.id, None)  # ghi lịch sử phân công và đồng bộ card CRM
    write_audit(eng, 'customer.assign', 'user', id, actor_id=p.id, ip=ip_of(request), detail={'from': old, 'to': body.support_user_id})
    return {'user_id': id, 'assigned_to': body.support_user_id}


def _mask(name: str) -> str:
    return ' '.join(w[0] + '*' * (len(w) - 1) if len(w) > 1 else w for w in name.split())


@router.get('/referral/{code}')
def referral_lookup(request: Request, code: str = Path(min_length=4, max_length=12, pattern='^[A-Za-z0-9]+$'), db: Session = Depends(get_db)):
    ratelimit.hit(request.app.state.redis, f'rl:referral:ip:{ip_of(request)}', 30, 600)  # chống dò mã
    n = db.execute(text('SELECT u.full_name FROM ib_nodes n JOIN users u ON u.id = n.user_id WHERE n.referral_code = :c'), {'c': code.upper()}).scalar()
    if n is None:
        raise ApiError(404, 'not_found', 'Mã giới thiệu không đúng.')
    return {'valid': True, 'ib_name': _mask(n)}


@router.get('/audit-log')
def audit_log(action: str | None = Query(None, max_length=64), actor_user_id: int | None = Query(None, ge=1), entity_type: str | None = Query(None, max_length=64),
              page: int = PageQ, page_size: int = SizeQ, p: Principal = Depends(require_access(('admin', 'manager', 'risk'), ('audit.view',), all_scope=True)), db: Session = Depends(get_db)):
    where, args = [], {}
    if action:
        where.append('a.action LIKE :ac')
        args['ac'] = action.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
    if actor_user_id:
        where.append('a.actor_user_id = :au')
        args['au'] = actor_user_id
    if entity_type:
        where.append('a.entity_type = :et')
        args['et'] = entity_type
    if p.role == 'risk':
        where.append('(' + ' OR '.join(f'a.action LIKE :rp{i}' for i, _ in enumerate(RISK_AUDIT_PREFIXES)) + ')')
        args.update({f'rp{i}': pre + '%' for i, pre in enumerate(RISK_AUDIT_PREFIXES)})
    w = (' WHERE ' + ' AND '.join(where)) if where else ''
    total = db.execute(text(f'SELECT COUNT(*) FROM audit_log a{w}'), args).scalar()
    rows = db.execute(text(f'SELECT a.id, a.actor_user_id, u.full_name AS actor_name, a.action, a.entity_type, a.entity_id, a.ip, a.detail, a.created_at '
                           f'FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id{w} ORDER BY a.id DESC LIMIT :l OFFSET :o'),
                      {**args, 'l': page_size, 'o': (page - 1) * page_size}).mappings()
    items = [{**r, 'detail': json.loads(r['detail']) if isinstance(r['detail'], str) else r['detail'], 'created_at': iso(r['created_at'])} for r in rows]
    return {'page': page, 'page_size': page_size, 'total': total, 'items': items}


@router.get('/risk/accounts')
def risk_accounts(request: Request, limit: int = Query(50, ge=1, le=200), p: Principal = Depends(require_access(('admin', 'manager', 'risk'), ('risk.view',))),
                  db: Session = Depends(get_db)):
    from ..trading.router import provider_of
    prov = provider_of(request)
    ids = None if p.has('admin', 'manager', 'risk') else scoped_user_ids(db, p, 'risk.view')  # vai trò mới: theo phạm vi của risk.view (giám đốc chi nhánh = chi nhánh mình)
    scope = ' AND a.user_id IN :ids' if ids is not None else ''
    q = text("SELECT a.id, a.user_id, a.currency, a.mode, a.leverage, a.margin_call_level, a.stop_out_level, a.status, u.full_name, "
             "(SELECT COUNT(*) FROM positions p WHERE p.account_id = a.id AND p.status = 'open') AS open_positions "
             "FROM trading_accounts a JOIN users u ON u.id = a.user_id WHERE a.mode = 'live' AND a.status IN ('active','margin_call','suspended') "
             f"AND EXISTS (SELECT 1 FROM positions p WHERE p.account_id = a.id AND p.status = 'open'){scope} ORDER BY a.id LIMIT 500")
    rows = db.execute(q.bindparams(bindparam('ids', expanding=True)) if scope else q, {'ids': sorted(ids)} if scope else {}).mappings().all()
    out = []
    for r in rows:
        sm = ledger.account_summary(db, dict(r), prov)
        out.append({**sm, 'user_id': r['user_id'], 'full_name': r['full_name'], 'open_positions': r['open_positions']})
    out.sort(key=lambda x: (x['margin_level'] is None, float(x['margin_level']) if x['margin_level'] not in (None, '') else 1e18))
    return {'items': out[:limit], 'total': len(out)}


@router.post('/risk/accounts/{id}/freeze')
def risk_freeze(body: FreezeIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('risk.intervene'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        a = s.execute(text('SELECT id, status FROM trading_accounts WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not a:
            raise ApiError(404, 'not_found', 'Không có tài khoản giao dịch.')
        if a['status'] == 'closed':
            raise ApiError(409, 'invalid_transition', 'Tài khoản đã đóng.')
        new = 'suspended' if body.freeze else 'active'
        s.execute(text('UPDATE trading_accounts SET status = :s WHERE id = :i'), {'s': new, 'i': id})
    write_audit(eng, 'risk.freeze' if body.freeze else 'risk.unfreeze', 'trading_account', id, actor_id=p.id, ip=ip_of(request),
                detail={'reason': body.reason, 'from': a['status'], 'to': new})
    return {'account_id': id, 'status': new}
