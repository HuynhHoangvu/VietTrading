"""Người gọi hiện tại, kiểm vai trò, và phạm vi dữ liệu. Phạm vi kiểm ở tầng dịch vụ (gọi hàm này trong service, không chỉ ở route)."""
import os
from dataclasses import dataclass

from fastapi import Depends, Request
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from .errors import ApiError
from .security import decode_access

ROLES = ('admin', 'manager', 'ib', 'client', 'support', 'risk')
SEE_ALL = ('admin', 'manager', 'risk')  # phạm vi dữ liệu toàn bộ (risk chỉ đọc, thao tác rủi ro qua đường riêng)


@dataclass(frozen=True)
class Principal:
    id: int
    role: str
    email: str
    jti: str
    sid: str
    exp: int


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
    return Principal(u['id'], u['role'], u['email'], c['jti'], c['sid'], c['exp'])


def require_roles(*roles: str):
    assert set(roles) <= set(ROLES)

    def dep(p: Principal = Depends(get_principal)) -> Principal:
        if p.role not in roles:
            raise ApiError(403, 'forbidden_role')
        return p
    return dep


def visible_user_ids(db: Session, p: Principal) -> set[int] | None:
    """None = không giới hạn (admin, manager, risk). client: chính mình. support: khách được phân công. ib: chính mình, IB cấp dưới (ib_closure) và khách của các IB đó."""
    if p.role in SEE_ALL:
        return None
    if p.role == 'client':
        return {p.id}
    if p.role == 'support':
        return {p.id} | {r[0] for r in db.execute(text('SELECT user_id FROM client_profiles WHERE assigned_to = :i'), {'i': p.id})}
    ibs = {r[0] for r in db.execute(text('SELECT descendant_id FROM ib_closure WHERE ancestor_id = :i'), {'i': p.id})} | {p.id}
    clients = db.execute(text('SELECT user_id FROM client_profiles WHERE ib_user_id IN :ids').bindparams(
        bindparam('ids', expanding=True)), {'ids': list(ibs)})
    return ibs | {r[0] for r in clients}


def assert_user_in_scope(db: Session, p: Principal, target_user_id: int) -> None:
    ids = visible_user_ids(db, p)
    if ids is not None and target_user_id not in ids:
        raise ApiError(403, 'forbidden_scope')
