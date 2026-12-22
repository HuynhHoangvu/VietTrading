"""Bảo mật tài khoản: 2FA TOTP, quên/đặt lại mật khẩu, xác minh và đổi email, xoá tài khoản (ẩn danh, giữ sổ cái bất biến). Contract: tag security."""
import hashlib
import json
import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core import mfa, ratelimit, security
from ..core.app import EMAIL, ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, get_principal
from ..crm.ledger import client_cash_id, ledger_balance
from ..signup.router import weak_password
from . import mail

router = APIRouter(prefix='/v1')
RESET_TTL, VERIFY_TTL = timedelta(minutes=30), timedelta(hours=24)


def _now() -> datetime:
    return datetime.utcnow()


def _app_url() -> str:
    import os
    return os.environ.get('APP_URL', 'https://vietrading.vercel.app').rstrip('/')


def _issue(db: Session, uid: int, kind: str, ttl: timedelta, payload: str | None = None) -> str:
    """Tạo mã dùng một lần (chỉ lưu băm); mã cũ chưa dùng cùng loại bị vô hiệu."""
    raw = secrets.token_urlsafe(32)
    db.execute(text('UPDATE auth_tokens SET used_at = UTC_TIMESTAMP(3) WHERE user_id = :u AND kind = :k AND used_at IS NULL'), {'u': uid, 'k': kind})
    db.execute(text('INSERT INTO auth_tokens (user_id, kind, token_hash, payload, expires_at) VALUES (:u, :k, :h, :p, :e)'),
               {'u': uid, 'k': kind, 'h': hashlib.sha256(raw.encode()).hexdigest(), 'p': payload, 'e': _now() + ttl})
    db.commit()
    return raw


def _take(db: Session, raw: str, kind: str) -> dict:
    """Lấy và đánh dấu đã dùng nguyên tử; hết hạn hoặc đã dùng thì 422 invalid_token."""
    r = db.execute(text('SELECT id, user_id, payload FROM auth_tokens WHERE token_hash = :h AND kind = :k AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(3) FOR UPDATE'),
                   {'h': hashlib.sha256(raw.encode()).hexdigest(), 'k': kind}).mappings().first()
    if not r:
        db.rollback()
        raise ApiError(422, 'invalid_token', 'Liên kết không hợp lệ hoặc đã hết hạn.')
    db.execute(text('UPDATE auth_tokens SET used_at = UTC_TIMESTAMP(3) WHERE id = :i'), {'i': r['id']})
    return dict(r)


def _revoke_all(r, uid: int) -> None:
    for sid in r.smembers(f'us:{uid}'):
        r.delete(f'fam:{sid}')
    r.delete(f'us:{uid}')


# ---------- 2FA ----------
class CodeIn(BaseModel):
    code: str = Field(min_length=6, max_length=20)


class DisableIn(CodeIn):
    password: str = Field(min_length=1, max_length=256)


class MfaLoginIn(CodeIn):
    mfa_token: str = Field(min_length=10, max_length=100)


@router.get('/me/security')
def security_state(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    t = db.execute(text('SELECT enabled_at, recovery_hashes FROM user_totp WHERE user_id = :u'), {'u': p.id}).mappings().first()
    u = db.execute(text('SELECT email_verified_at FROM users WHERE id = :u'), {'u': p.id}).mappings().one()
    on = bool(t and t['enabled_at'])
    rec = t['recovery_hashes'] if t and isinstance(t['recovery_hashes'], list) else json.loads((t or {}).get('recovery_hashes') or '[]')
    return {'two_factor': on, 'recovery_codes_left': len(rec) if on else 0, 'email_verified': u['email_verified_at'] is not None, 'mail_enabled': mail.configured()}


@router.post('/me/2fa/setup')
def mfa_setup(request: Request, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if mfa.mfa_enabled(db, p.id):
        raise ApiError(409, 'two_factor_enabled', 'Đã bật xác thực hai bước.')
    ratelimit.hit(request.app.state.redis, f'rl:mfa_setup:{p.id}', 10, 900)
    secret = mfa.new_secret()
    db.execute(text('REPLACE INTO user_totp (user_id, secret_enc) VALUES (:u, :s)'), {'u': p.id, 's': mfa.seal(request.app.state.cfg, secret)})
    db.commit()
    email = db.execute(text('SELECT email FROM users WHERE id = :u'), {'u': p.id}).scalar_one()
    return {'secret': secret, 'otpauth_url': mfa.otpauth_url(secret, email)}


@router.post('/me/2fa/enable')
def mfa_enable(body: CodeIn, request: Request, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    st = request.app.state
    ratelimit.hit(st.redis, f'rl:mfa_enable:{p.id}', 10, 900)
    row = db.execute(text('SELECT secret_enc, enabled_at FROM user_totp WHERE user_id = :u FOR UPDATE'), {'u': p.id}).mappings().first()
    if not row or row['enabled_at']:
        db.rollback()
        raise ApiError(409, 'two_factor_not_pending', 'Chưa bắt đầu thiết lập, hoặc đã bật.')
    step = mfa.match_step(mfa.unseal(st.cfg, row['secret_enc']), body.code.strip())
    if step is None:
        db.rollback()
        raise ApiError(422, 'invalid_code', 'Mã không đúng. Kiểm tra giờ trên điện thoại.', errors=[{'field': 'code', 'message': 'Mã không đúng'}])
    codes = mfa.new_recovery_codes()
    db.execute(text('UPDATE user_totp SET enabled_at = UTC_TIMESTAMP(3), last_step = :s, recovery_hashes = :r WHERE user_id = :u'),
               {'s': step, 'r': json.dumps([mfa.rec_hash(c) for c in codes]), 'u': p.id})
    db.commit()
    security.revoke_other_sessions(st.redis, p.id, p.sid)
    write_audit(st.engine, 'auth.2fa_enable', 'user', p.id, actor_id=p.id, ip=ip_of(request))
    return {'recovery_codes': codes}  # chỉ hiện đúng một lần


@router.post('/me/2fa/disable', status_code=204)
def mfa_disable(body: DisableIn, request: Request, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    st = request.app.state
    ratelimit.hit(st.redis, f'rl:mfa_disable:{p.id}', 5, 900)
    if not security.verify_password(db.execute(text('SELECT password_hash FROM users WHERE id = :u'), {'u': p.id}).scalar_one(), body.password):
        raise ApiError(422, 'invalid_current_password', 'Mật khẩu không đúng.', errors=[{'field': 'password', 'message': 'Mật khẩu không đúng'}])
    if not mfa.check_second_factor(db, st.cfg, p.id, body.code):
        raise ApiError(422, 'invalid_code', 'Mã không đúng.', errors=[{'field': 'code', 'message': 'Mã không đúng'}])
    db.execute(text('DELETE FROM user_totp WHERE user_id = :u'), {'u': p.id})
    db.commit()
    write_audit(st.engine, 'auth.2fa_disable', 'user', p.id, actor_id=p.id, ip=ip_of(request))


@router.post('/auth/login/2fa')
def login_2fa(body: MfaLoginIn, request: Request, db: Session = Depends(get_db)):
    st, ip = request.app.state, ip_of(request)
    ratelimit.hit(st.redis, f'rl:login2fa:ip:{ip}', st.cfg.rl_login_ip, st.cfg.rl_window)
    uid = mfa.take_challenge(st.redis, body.mfa_token, consume=False)
    if uid is None:
        raise ApiError(401, 'mfa_expired', 'Phiên xác thực đã hết hạn, đăng nhập lại.')
    if not mfa.check_second_factor(db, st.cfg, uid, body.code):
        mfa.challenge_failed(st.redis, body.mfa_token)
        write_audit(st.engine, 'auth.2fa_failed', 'user', uid, ip=ip)
        raise ApiError(401, 'invalid_code', 'Mã không đúng.')
    mfa.take_challenge(st.redis, body.mfa_token, consume=True)
    u = db.execute(text('SELECT id, role, status FROM users WHERE id = :i'), {'i': uid}).mappings().first()
    if not u or u['status'] != 'active':
        raise ApiError(401, 'invalid_credentials')
    write_audit(st.engine, 'auth.login', 'user', uid, actor_id=uid, ip=ip, detail={'two_factor': True})
    return security.issue_pair(st.cfg, st.redis, u['id'], u['role'])


# ---------- quên / đặt lại mật khẩu ----------
class ForgotIn(BaseModel):
    email: str = Field(max_length=255, pattern=EMAIL)


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=100)
    new_password: str = Field(min_length=10, max_length=256)


@router.post('/auth/forgot', status_code=204)
def forgot(body: ForgotIn, request: Request, bg: BackgroundTasks, db: Session = Depends(get_db)):
    """Luôn 204 dù email có tồn tại hay không (không lộ tồn tại); thư chỉ gửi nếu có tài khoản đang hoạt động."""
    st, ip, email = request.app.state, ip_of(request), body.email.strip().lower()
    ratelimit.hit(st.redis, f'rl:forgot:ip:{ip}', 10, 900)
    ratelimit.hit(st.redis, f'rl:forgot:email:{hashlib.sha256(email.encode()).hexdigest()[:16]}', 3, 900)
    u = db.execute(text("SELECT id FROM users WHERE email = :e AND status = 'active'"), {'e': email}).mappings().first()
    if u:
        raw = _issue(db, u['id'], 'reset', RESET_TTL)
        bg.add_task(mail.send, email, 'VieTrading: đặt lại mật khẩu', f'Bạn (hoặc ai đó) yêu cầu đặt lại mật khẩu.\nLiên kết có hiệu lực 30 phút, dùng một lần:\n{_app_url()}/reset-password?token={raw}\n\nNếu không phải bạn, hãy bỏ qua thư này.')
        write_audit(st.engine, 'auth.forgot_requested', 'user', u['id'], ip=ip)


@router.post('/auth/reset', status_code=204)
def reset(body: ResetIn, request: Request, db: Session = Depends(get_db)):
    st, ip = request.app.state, ip_of(request)
    ratelimit.hit(st.redis, f'rl:reset:ip:{ip}', 10, 900)
    t = _take(db, body.token, 'reset')
    email = db.execute(text('SELECT email FROM users WHERE id = :u'), {'u': t['user_id']}).scalar_one()
    bad = weak_password(body.new_password, email)
    if bad:
        db.rollback()
        raise ApiError(422, 'validation_error', bad, errors=[{'field': 'new_password', 'message': bad}])
    db.execute(text('UPDATE users SET password_hash = :h WHERE id = :u'), {'h': security.hash_password(body.new_password), 'u': t['user_id']})
    db.commit()
    _revoke_all(st.redis, t['user_id'])
    st.redis.delete(f"fail:{hashlib.sha256(email.encode()).hexdigest()[:16]}", f"lock:{hashlib.sha256(email.encode()).hexdigest()[:16]}")
    write_audit(st.engine, 'auth.password_reset', 'user', t['user_id'], actor_id=t['user_id'], ip=ip)


# ---------- xác minh và đổi email ----------
class TokenIn(BaseModel):
    token: str = Field(min_length=20, max_length=100)


class EmailChangeIn(BaseModel):
    new_email: str = Field(max_length=255, pattern=EMAIL)
    password: str = Field(min_length=1, max_length=256)


@router.post('/me/email/verify-request', status_code=204)
def verify_request(request: Request, bg: BackgroundTasks, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    ratelimit.hit(request.app.state.redis, f'rl:verify:{p.id}', 3, 900)
    u = db.execute(text('SELECT email, email_verified_at FROM users WHERE id = :u'), {'u': p.id}).mappings().one()
    if u['email_verified_at']:
        return
    raw = _issue(db, p.id, 'verify', VERIFY_TTL)
    bg.add_task(mail.send, u['email'], 'VieTrading: xác minh email', f'Xác minh email của bạn (có hiệu lực 24 giờ):\n{_app_url()}/verify-email?token={raw}')


@router.post('/me/email', status_code=204)
def change_email(body: EmailChangeIn, request: Request, bg: BackgroundTasks, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    """Gửi liên kết xác nhận tới email MỚI; email chỉ đổi khi bấm liên kết (chứng minh sở hữu)."""
    ratelimit.hit(request.app.state.redis, f'rl:emailchg:{p.id}', 5, 900)
    new = body.new_email.strip().lower()
    if not security.verify_password(db.execute(text('SELECT password_hash FROM users WHERE id = :u'), {'u': p.id}).scalar_one(), body.password):
        raise ApiError(422, 'invalid_current_password', 'Mật khẩu không đúng.', errors=[{'field': 'password', 'message': 'Mật khẩu không đúng'}])
    if db.execute(text('SELECT 1 FROM users WHERE email = :e'), {'e': new}).first():
        raise ApiError(409, 'email_taken', 'Email này đã được dùng.')
    raw = _issue(db, p.id, 'email_change', VERIFY_TTL, new)
    bg.add_task(mail.send, new, 'VieTrading: xác nhận email mới', f'Xác nhận đổi email sang địa chỉ này (24 giờ):\n{_app_url()}/verify-email?token={raw}')
    write_audit(request.app.state.engine, 'auth.email_change_requested', 'user', p.id, actor_id=p.id, ip=ip_of(request))


@router.post('/auth/verify-email', status_code=204)
def verify_email(body: TokenIn, request: Request, db: Session = Depends(get_db)):
    st = request.app.state
    ratelimit.hit(st.redis, f'rl:verifytok:ip:{ip_of(request)}', 20, 900)
    r = db.execute(text('SELECT kind FROM auth_tokens WHERE token_hash = :h'), {'h': hashlib.sha256(body.token.encode()).hexdigest()}).mappings().first()
    kind = r['kind'] if r and r['kind'] in ('verify', 'email_change') else 'verify'
    t = _take(db, body.token, kind)
    if kind == 'email_change':
        if db.execute(text('SELECT 1 FROM users WHERE email = :e AND id <> :u'), {'e': t['payload'], 'u': t['user_id']}).first():
            db.rollback()
            raise ApiError(409, 'email_taken', 'Email này đã được dùng.')
        db.execute(text('UPDATE users SET email = :e, email_verified_at = UTC_TIMESTAMP(3) WHERE id = :u'), {'e': t['payload'], 'u': t['user_id']})
        _revoke_all(st.redis, t['user_id'])  # đổi email thì đăng nhập lại
    else:
        db.execute(text('UPDATE users SET email_verified_at = UTC_TIMESTAMP(3) WHERE id = :u'), {'u': t['user_id']})
    db.commit()
    write_audit(st.engine, 'auth.email_verified' if kind == 'verify' else 'auth.email_changed', 'user', t['user_id'], actor_id=t['user_id'], ip=ip_of(request))


# ---------- xoá tài khoản ----------
class DeleteIn(BaseModel):
    password: str = Field(min_length=1, max_length=256)


@router.post('/me/delete', status_code=204)
def delete_account(body: DeleteIn, request: Request, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    """Chỉ khách. Ẩn danh hoá hồ sơ và đóng tài khoản; sổ cái, lệnh và vị thế giữ nguyên (bất biến). Từ chối khi còn vị thế mở, yêu cầu nạp/rút đang chờ hoặc còn tiền."""
    st = request.app.state
    ratelimit.hit(st.redis, f'rl:delete:{p.id}', 5, 900)
    u = db.execute(text('SELECT password_hash, role FROM users WHERE id = :u FOR UPDATE'), {'u': p.id}).mappings().one()
    if u['role'] != 'client':
        raise ApiError(403, 'forbidden_role', 'Tài khoản nhân viên do quản trị viên đóng.')
    if not security.verify_password(u['password_hash'], body.password):
        raise ApiError(422, 'invalid_current_password', 'Mật khẩu không đúng.', errors=[{'field': 'password', 'message': 'Mật khẩu không đúng'}])
    open_pos = db.execute(text("SELECT COUNT(*) FROM positions po JOIN trading_accounts a ON a.id = po.account_id WHERE a.user_id = :u AND po.status = 'open'"), {'u': p.id}).scalar_one()
    pend = db.execute(text("SELECT COUNT(*) FROM funding_requests WHERE user_id = :u AND status IN ('pending','approved')"), {'u': p.id}).scalar_one()
    if open_pos or pend:
        db.rollback()
        raise ApiError(409, 'account_not_empty', 'Còn vị thế mở hoặc yêu cầu nạp/rút đang chờ. Hãy đóng hoặc huỷ trước.')
    for (cur,) in db.execute(text("SELECT DISTINCT currency FROM trading_accounts WHERE user_id = :u AND mode = 'live'"), {'u': p.id}).all():
        if ledger_balance(db, client_cash_id(db, p.id, cur), cur) != 0:
            db.rollback()
            raise ApiError(409, 'account_not_empty', 'Tài khoản live còn tiền. Hãy rút hết trước khi xoá.')
    db.execute(text("UPDATE users SET status = 'closed', email = :e, full_name = 'Tài khoản đã xoá', phone = NULL, email_verified_at = NULL WHERE id = :u"),
               {'e': f'deleted-{p.id}@deleted.invalid', 'u': p.id})
    db.execute(text("UPDATE trading_accounts SET status = 'closed' WHERE user_id = :u"), {'u': p.id})
    for t in ('oauth_identities', 'user_totp', 'auth_tokens'):
        db.execute(text(f'DELETE FROM {t} WHERE user_id = :u'), {'u': p.id})
    db.commit()
    _revoke_all(st.redis, p.id)
    write_audit(st.engine, 'user.deleted', 'user', p.id, actor_id=p.id, ip=ip_of(request))
