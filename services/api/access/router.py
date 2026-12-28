"""Vai trò và quyền (Pha 1): xem quyền của mình, danh mục vai trò, cấp/thu hồi vai trò phụ cho nhân viên.
users.role là vai trò chính (đổi qua PATCH /staff/users/{id}); ở đây chỉ cấp THÊM vai trò, có ngày hiệu lực, có audit. Ma trận: docs/MA_TRAN_QUYEN.md."""
from datetime import datetime

from fastapi import APIRouter, Depends, Path, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, get_principal, permissions_of, require_permission

router = APIRouter(prefix='/v1')


class RoleGrant(BaseModel):
    role_code: str = Field(min_length=2, max_length=32, pattern='^[a-z_]+$')
    note: str | None = Field(None, max_length=255)
    effective_from: datetime | None = None
    effective_to: datetime | None = None


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


@router.get('/me/access')
def my_access(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    perms = permissions_of(db, p)
    return {'primary_role': p.role, 'roles': sorted(p.held),
            'permissions': [{'code': c, 'scopes': sorted(g.scopes), 'below_threshold': g.below_threshold} for c, g in sorted(perms.items())]}


@router.get('/staff/roles')
def list_roles(p: Principal = Depends(require_permission('roles.manage')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT r.code, r.name_vi, r.name_en, r.is_legacy, COUNT(rp.permission_code) AS permission_count FROM roles r '
                           'LEFT JOIN role_permissions rp ON rp.role_code = r.code GROUP BY r.code, r.name_vi, r.name_en, r.is_legacy, r.sort_order ORDER BY r.sort_order')).mappings()
    return {'items': [{**r, 'is_legacy': bool(r['is_legacy'])} for r in rows]}


@router.get('/staff/users/{id}/roles')
def user_roles(id: int = Path(ge=1), p: Principal = Depends(require_permission('roles.manage')), db: Session = Depends(get_db)):
    u = db.execute(text('SELECT role FROM users WHERE id = :i'), {'i': id}).scalar()
    if u is None:
        raise ApiError(404, 'not_found', 'Không có người dùng.')
    rows = db.execute(text('SELECT id, role_code, effective_from, effective_to, granted_by, note FROM user_roles WHERE user_id = :i ORDER BY id'), {'i': id}).mappings()
    return {'primary_role': u, 'items': [{**r, 'effective_from': _iso(r['effective_from']), 'effective_to': _iso(r['effective_to'])} for r in rows]}


@router.post('/staff/users/{id}/roles', status_code=201)
def grant_role(body: RoleGrant, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('roles.manage'))):
    eng = request.app.state.engine
    if id == p.id:
        raise ApiError(409, 'self_change_forbidden', 'Không tự đổi vai trò của chính mình.')  # tách trách nhiệm theo người
    if body.effective_from and body.effective_to and body.effective_to <= body.effective_from:
        raise ApiError(422, 'validation_error', 'Ngày kết thúc phải sau ngày bắt đầu.')
    if body.role_code == 'super_admin' and not p.has('super_admin'):
        raise ApiError(403, 'super_admin_only', 'Chỉ Siêu quản trị mới cấp vai trò Siêu quản trị.')
    with Session(eng) as s, s.begin():
        u = s.execute(text('SELECT id, role, status FROM users WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not u or u['status'] == 'closed' or s.execute(text("SELECT 1 FROM users WHERE id = :i AND email LIKE '%@system.local'"), {'i': id}).first():
            raise ApiError(404, 'not_found', 'Không có người dùng.')
        if u['role'] == 'client':  # Trader thành IB đi qua quy trình xét duyệt riêng (Pha 4), không cấp vai trò trực tiếp
            raise ApiError(422, 'role_not_allowed_for_trader', 'Không cấp vai trò nhân viên cho tài khoản Trader.')
        if not s.execute(text('SELECT 1 FROM roles WHERE code = :c'), {'c': body.role_code}).first() or body.role_code == 'client':
            raise ApiError(422, 'role_unknown', 'Vai trò không hợp lệ.')
        if body.role_code in s.execute(text('SELECT :r UNION SELECT role_code FROM user_roles WHERE user_id = :i AND effective_from <= NOW(3) '
                                            'AND (effective_to IS NULL OR effective_to > NOW(3))'), {'r': u['role'], 'i': id}).scalars().all():
            raise ApiError(409, 'role_already_granted', 'Người này đang giữ vai trò đó.')
        rid = s.execute(text('INSERT INTO user_roles (user_id, role_code, effective_from, effective_to, granted_by, note) VALUES (:u, :r, COALESCE(:f, NOW(3)), :t, :g, :n)'),
                        {'u': id, 'r': body.role_code, 'f': body.effective_from, 't': body.effective_to, 'g': p.id, 'n': body.note}).lastrowid
    write_audit(eng, 'roles.grant', 'user', id, actor_id=p.id, ip=ip_of(request), detail={'role': body.role_code, 'user_role_id': rid, 'note': body.note})
    return {'id': rid, 'user_id': id, 'role_code': body.role_code}


@router.delete('/staff/users/{id}/roles/{role_code}', status_code=204)
def revoke_role(request: Request, id: int = Path(ge=1), role_code: str = Path(min_length=2, max_length=32, pattern='^[a-z_]+$'),
                p: Principal = Depends(require_permission('roles.manage'))):
    eng = request.app.state.engine
    if id == p.id:
        raise ApiError(409, 'self_change_forbidden', 'Không tự đổi vai trò của chính mình.')
    if role_code == 'super_admin' and not p.has('super_admin'):
        raise ApiError(403, 'super_admin_only', 'Chỉ Siêu quản trị mới thu hồi vai trò Siêu quản trị.')
    with Session(eng) as s, s.begin():
        primary = s.execute(text('SELECT role FROM users WHERE id = :i FOR UPDATE'), {'i': id}).scalar()
        if primary is None:
            raise ApiError(404, 'not_found', 'Không có người dùng.')
        if role_code == primary:
            raise ApiError(409, 'primary_role_locked', 'Vai trò chính đổi qua PATCH /staff/users/{id}.')
        n = s.execute(text('UPDATE user_roles SET effective_to = NOW(3) WHERE user_id = :i AND role_code = :r AND effective_from <= NOW(3) '
                           'AND (effective_to IS NULL OR effective_to > NOW(3))'), {'i': id, 'r': role_code}).rowcount
        if not n:
            raise ApiError(404, 'not_found', 'Người này không giữ vai trò đó.')
    write_audit(eng, 'roles.revoke', 'user', id, actor_id=p.id, ip=ip_of(request), detail={'role': role_code})
