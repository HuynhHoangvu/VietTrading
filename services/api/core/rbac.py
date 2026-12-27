"""Người gọi hiện tại, kiểm vai trò, và phạm vi dữ liệu. Phạm vi kiểm ở tầng dịch vụ (gọi hàm này trong service, không chỉ ở route)."""
import os
from dataclasses import dataclass, field

from fastapi import Depends, Request
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from .errors import ApiError
from .security import decode_access

LEGACY_ROLES = ('admin', 'manager', 'ib', 'client', 'support', 'risk')  # code cũ còn so sánh p.role với các mã này
NEW_ROLES = ('super_admin', 'branch_manager', 'sales_manager', 'team_leader', 'sales', 'master_ib', 'finance', 'compliance', 'customer_support', 'auditor')
ROLES = LEGACY_ROLES + NEW_ROLES
SEE_ALL = ('admin', 'manager', 'risk')  # phạm vi dữ liệu toàn bộ (risk chỉ đọc, thao tác rủi ro qua đường riêng). Code cũ, vai trò mới đi qua role_permissions
SCOPES = ('own', 'assigned', 'team', 'department', 'branch', 'network', 'all')
# Quyền nào quyết định "tôi thấy dữ liệu của ai": hợp (union) phạm vi của các quyền này. Vai trò không có quyền nào ở đây chỉ thấy chính mình.
VISIBILITY_PERMS = ('customers.view', 'funding.view', 'orders.view', 'staff.overview')


@dataclass(frozen=True)
class Principal:
    id: int
    role: str
    email: str
    jti: str
    sid: str
    exp: int
    roles: frozenset = field(default=frozenset())  # mọi vai trò đang hiệu lực (user_roles), luôn gồm cả vai trò chính

    @property
    def held(self) -> frozenset:
        return self.roles | {self.role}

    def has(self, *codes: str) -> bool:
        return bool(self.held & set(codes))


@dataclass(frozen=True)
class Grant:
    scopes: frozenset         # hợp các phạm vi từ mọi vai trò đang giữ quyền này
    below_threshold: bool     # True chỉ khi MỌI vai trò cấp quyền này đều bị giới hạn dưới ngưỡng bốn mắt


def active_roles(db: Session, user_id: int) -> frozenset:
    rows = db.execute(text('SELECT role_code FROM user_roles WHERE user_id = :i AND effective_from <= NOW(3) AND (effective_to IS NULL OR effective_to > NOW(3))'),
                      {'i': user_id})
    return frozenset(r[0] for r in rows)


def permissions_of(db: Session, p: Principal) -> dict[str, Grant]:
    """Quyền của người gọi, hợp từ mọi vai trò đang hiệu lực. Một truy vấn; vai trò chưa có dòng nào thì không có quyền."""
    rows = db.execute(text('SELECT permission_code, scope, below_threshold FROM role_permissions WHERE role_code IN :r').bindparams(
        bindparam('r', expanding=True)), {'r': sorted(p.held)}).all()
    out: dict[str, list] = {}
    for code, scope, below in rows:
        out.setdefault(code, []).append((scope, bool(below)))
    return {c: Grant(frozenset(s for s, _ in v), all(b for _, b in v)) for c, v in out.items()}


def grant_of(db: Session, p: Principal, cap: str) -> Grant | None:
    return permissions_of(db, p).get(cap)


def get_db(request: Request):
    with Session(request.app.state.engine) as s:
        yield s


def get_principal(request: Request, db: Session = Depends(get_db)) -> Principal:
    auth = request.headers.get('authorization', '')
    if not auth.lower().startswith('bearer ') or not auth[7:].strip():
        raise ApiError(401, 'not_authenticated', headers={'WWW-Authenticate': 'Bearer'})
    st = request.app.state
    c = decode_access(st.cfg, auth[7:].strip())
    # bị thu hồi: jti trong danh sách chặn, hoặc họ token (phiên) đã bị xoá
    if st.redis.exists(f"deny:{c['jti']}") or not st.redis.exists(f"fam:{c['sid']}"):
        raise ApiError(401, 'token_revoked', headers={'WWW-Authenticate': 'Bearer'})
    # vai trò và trạng thái lấy từ DB mỗi lần, không tin claim (hạ quyền có hiệu lực ngay)
    u = db.execute(text('SELECT id, email, role, status FROM users WHERE id = :i'), {'i': int(c['sub'])}).mappings().first()
    if not u or u['status'] != 'active':
        raise ApiError(401, 'invalid_token', headers={'WWW-Authenticate': 'Bearer'})
    if request.method not in ('GET', 'HEAD', 'OPTIONS') and not request.url.path.endswith('/auth/logout') \
            and u['email'].lower() in {e.strip().lower() for e in os.environ.get('DEMO_READONLY_EMAILS', '').split(',') if e.strip()}:
        raise ApiError(403, 'demo_readonly')
    return Principal(u['id'], u['role'], u['email'], c['jti'], c['sid'], c['exp'], active_roles(db, u['id']) | {u['role']})


def require_roles(*roles: str):
    assert set(roles) <= set(ROLES)

    def dep(p: Principal = Depends(get_principal)) -> Principal:
        if not p.has(*roles):  # đa vai trò: một trong các vai trò đang giữ là đủ
            raise ApiError(403, 'forbidden_role')
        return p
    return dep


def require_permission(cap: str):
    """Quyền theo bảng role_permissions (vai trò mới dùng đường này). Phạm vi dữ liệu vẫn phải kiểm ở service."""
    def dep(p: Principal = Depends(get_principal), db: Session = Depends(get_db)) -> Principal:
        if grant_of(db, p, cap) is None:
            raise ApiError(403, 'forbidden_role')
        return p
    return dep


def require_access(roles: tuple[str, ...], caps: tuple[str, ...] = (), all_scope: bool = False):
    """Vai trò cũ (roles) HOẶC quyền trong role_permissions (caps). all_scope=True: chỉ nhận quyền phạm vi 'all', cho màn tổng hợp toàn nền tảng không lọc được theo người."""
    assert set(roles) <= set(ROLES)

    def dep(p: Principal = Depends(get_principal), db: Session = Depends(get_db)) -> Principal:
        if p.has(*roles):
            return p
        perms = permissions_of(db, p)
        if any(c in perms and (not all_scope or 'all' in perms[c].scopes) for c in caps):
            return p
        raise ApiError(403, 'forbidden_role')
    return dep


def assert_different_person(p: Principal, maker_id: int | None) -> None:
    """Tách trách nhiệm theo NGƯỜI, không theo vai trò: người tạo yêu cầu không tự duyệt, dù có nhiều vai trò hay là Super Admin."""
    if maker_id is not None and p.id == maker_id:
        raise ApiError(403, 'self_approval_forbidden')


def org_staff_ids(db: Session, p: Principal, scopes: set[str] | frozenset) -> set[int]:
    """Nhân viên cùng nhóm, phòng hoặc chi nhánh với người gọi, theo các phạm vi team, department, branch có trong scopes (vị trí hiện tại ở staff_profiles)."""
    me = db.execute(text('SELECT branch_id, department_id, team_id FROM staff_profiles WHERE user_id = :i'), {'i': p.id}).mappings().first()
    if not me:
        return set()
    cond = []
    if 'team' in scopes and me['team_id'] is not None:
        cond.append(('team_id', me['team_id']))
    if 'department' in scopes and me['department_id'] is not None:
        cond.append(('department_id', me['department_id']))
    if 'branch' in scopes:
        cond.append(('branch_id', me['branch_id']))
    if not cond:
        return set()
    where = ' OR '.join(f'{c} = :{c}' for c, _ in cond)  # tên cột cố định ở trên, không lấy từ đầu vào
    return {r[0] for r in db.execute(text(f'SELECT user_id FROM staff_profiles WHERE {where}'), dict(cond))}


def visible_user_ids(db: Session, p: Principal) -> set[int] | None:
    """None = không giới hạn. Còn lại: HỢP phạm vi của mọi vai trò đang giữ, lấy từ role_permissions (VISIBILITY_PERMS).
    own = chính mình. assigned = khách được phân công cho mình. team, department, branch = khách được phân công cho nhân viên cùng nhóm, phòng, chi nhánh (staff_profiles).
    network = IB cấp dưới (ib_closure) và khách của họ. Vai trò không có quyền nào chỉ thấy mình."""
    perms = permissions_of(db, p)
    scopes: set[str] = set()
    for cap in VISIBILITY_PERMS:
        if cap in perms:
            scopes |= perms[cap].scopes
    return ids_in_scopes(db, p, scopes)


def scoped_user_ids(db: Session, p: Principal, cap: str) -> set[int] | None:
    """Như visible_user_ids nhưng theo phạm vi của MỘT quyền (ví dụ risk.view). None = toàn bộ."""
    g = grant_of(db, p, cap)
    return ids_in_scopes(db, p, set(g.scopes) if g else set())


def ids_in_scopes(db: Session, p: Principal, scopes: set[str]) -> set[int] | None:
    scopes = {'own'} | scopes
    if 'all' in scopes:
        return None
    ids = {p.id}
    owners = {p.id} if scopes & {'assigned', 'team', 'department', 'branch'} else set()
    owners |= org_staff_ids(db, p, scopes)
    if owners:
        ids |= {r[0] for r in db.execute(text('SELECT user_id FROM client_profiles WHERE assigned_to IN :o').bindparams(
            bindparam('o', expanding=True)), {'o': sorted(owners)})}
    if 'network' in scopes:
        ibs = {r[0] for r in db.execute(text('SELECT descendant_id FROM ib_closure WHERE ancestor_id = :i'), {'i': p.id})} | {p.id}
        ids |= ibs | {r[0] for r in db.execute(text('SELECT user_id FROM client_profiles WHERE ib_user_id IN :ids').bindparams(
            bindparam('ids', expanding=True)), {'ids': list(ibs)})}
    return ids


def assert_user_in_scope(db: Session, p: Principal, target_user_id: int) -> None:
    ids = visible_user_ids(db, p)
    if ids is not None and target_user_id not in ids:
        raise ApiError(403, 'forbidden_scope')
