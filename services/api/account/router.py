"""Hồ sơ và bảo mật của chính người dùng: PATCH /v1/me, POST /v1/me/password, POST /v1/me/sessions/revoke-others. Contract: contracts/openapi.yaml (tag me)."""
import re

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core import ratelimit, security
from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, get_principal
from ..signup.router import weak_password

router = APIRouter(prefix='/v1')
PHONE = re.compile(r'^\+?[0-9 .()-]{7,20}$')


class ProfileIn(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=100)
    phone: str | None = Field(default=None, max_length=32)  # chuỗi rỗng = xoá số điện thoại


class PasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=10, max_length=256)


@router.patch('/me')
def update_me(body: ProfileIn, request: Request, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    sets, args = [], {'i': p.id}
    if body.full_name is not None:
        sets.append('full_name = :n'); args['n'] = body.full_name.strip()
    if body.phone is not None:
        ph = body.phone.strip()
        if ph and not PHONE.match(ph):
            raise ApiError(422, 'validation_error', 'Số điện thoại không hợp lệ.', errors=[{'field': 'phone', 'message': 'Số điện thoại không hợp lệ'}])
        sets.append('phone = :p'); args['p'] = ph or None
    if not sets:
        raise ApiError(422, 'validation_error', 'Không có gì để cập nhật.')
    db.execute(text(f"UPDATE users SET {', '.join(sets)} WHERE id = :i"), args)
    db.commit()
    write_audit(request.app.state.engine, 'user.profile_update', 'user', p.id, actor_id=p.id, ip=ip_of(request), detail={'fields': [s.split(' =')[0] for s in sets]})
    return db.execute(text('SELECT id, email, full_name, phone, role, status FROM users WHERE id = :i'), {'i': p.id}).mappings().one()


@router.post('/me/password', status_code=204)
def change_password(body: PasswordIn, request: Request, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    st, ip = request.app.state, ip_of(request)
    ratelimit.hit(st.redis, f'rl:pwchange:{p.id}', 5, 900)
    u = db.execute(text('SELECT email, password_hash FROM users WHERE id = :i'), {'i': p.id}).mappings().one()
    if not security.verify_password(u['password_hash'], body.current_password):
        write_audit(st.engine, 'auth.password_change_failed', 'user', p.id, actor_id=p.id, ip=ip)
        raise ApiError(422, 'invalid_current_password', 'Mật khẩu hiện tại không đúng.', errors=[{'field': 'current_password', 'message': 'Mật khẩu hiện tại không đúng'}])
    bad = weak_password(body.new_password, u['email']) or ('Mật khẩu mới phải khác mật khẩu hiện tại.' if body.new_password == body.current_password else None)
    if bad:
        raise ApiError(422, 'validation_error', bad, errors=[{'field': 'new_password', 'message': bad}])
    db.execute(text('UPDATE users SET password_hash = :h WHERE id = :i'), {'h': security.hash_password(body.new_password), 'i': p.id})
    db.commit()
    security.revoke_other_sessions(st.redis, p.id, p.sid)  # đổi mật khẩu thì mọi thiết bị khác phải đăng nhập lại
    write_audit(st.engine, 'auth.password_change', 'user', p.id, actor_id=p.id, ip=ip)


@router.post('/me/sessions/revoke-others')
def revoke_other_sessions(request: Request, p: Principal = Depends(get_principal)):
    st = request.app.state
    n = security.revoke_other_sessions(st.redis, p.id, p.sid)
    write_audit(st.engine, 'auth.sessions_revoke_others', 'user', p.id, actor_id=p.id, ip=ip_of(request), detail={'revoked': n})
    return {'revoked': n}
