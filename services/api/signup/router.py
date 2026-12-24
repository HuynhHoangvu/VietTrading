"""Route /v1/auth/register, /auth/providers, /auth/google/*. Contract: contracts/openapi.yaml (tag auth). app.py tự nạp biến `router`."""
import hashlib
import json
import logging
import re
import secrets

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core import ratelimit, security
from ..core.app import EMAIL, ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import get_db
from ..crm.ledger import client_cash_id
from . import google

log = logging.getLogger('signup')
router = APIRouter(prefix='/v1')

COMMON = {'1234567890', '12345678910', '0123456789', 'password12', 'password123', 'password1234', 'passw0rd123', 'qwertyuiop', 'qwerty12345',
          'qwerty123456', 'abcdefghij', 'abc1234567', 'iloveyou12', 'iloveyou123', 'admin12345', 'admin123456', 'welcome123', 'welcome1234',
          'letmein123', '1q2w3e4r5t', '1qaz2wsx3e', 'matkhau123', 'matkhau1234', '11111111111', '0000000000', 'aaaaaaaaaa', 'trading123', 'trading1234'}


class RegisterIn(BaseModel):
    email: str = Field(max_length=255, pattern=EMAIL)
    password: str = Field(min_length=10, max_length=256)
    full_name: str = Field(min_length=2, max_length=120)
    accept_terms: bool
    referral_code: str | None = Field(None, max_length=12)


class ExchangeIn(BaseModel):
    code: str = Field(min_length=1, max_length=2048)
    state: str = Field(min_length=16, max_length=128)


def weak_password(pw: str, email: str) -> str | None:
    p, local = pw.lower(), email.split('@')[0].lower()
    if p in COMMON or len(set(p)) < 4:
        return 'Mật khẩu quá phổ biến hoặc quá đơn giản.'
    if len(local) >= 4 and local in p or p == email:
        return 'Mật khẩu không được chứa phần tên của email.'
    if not (re.search(r'[A-Za-z]', pw) and re.search(r'\d', pw)):
        return 'Mật khẩu cần có cả chữ và số.'
    return None


def create_client(s: Session, email: str, full_name: str, pw_hash: str, ib_user_id: int | None = None) -> int:
    """Một khách mới: hồ sơ, ví sổ cái và MỘT tài khoản Live (số dư 0, nạp qua cổng thanh toán). Tài khoản demo (tiền ảo) mở sau,
    khi khách bấm mở (POST /v1/demo/open-account). Gọi trong giao dịch của người gọi."""
    uid = s.execute(text("INSERT INTO users (email, password_hash, full_name, role) VALUES (:e, :h, :n, 'client')"),
                    {'e': email, 'h': pw_hash, 'n': full_name}).lastrowid
    s.execute(text('INSERT INTO client_profiles (user_id, ib_user_id) VALUES (:u, :i)'), {'u': uid, 'i': ib_user_id})
    client_cash_id(s, uid, 'USD', 'live')
    s.execute(text("INSERT INTO trading_accounts (user_id, currency, mode) VALUES (:u, 'USD', 'live')"), {'u': uid})
    return uid


@router.post('/auth/register', status_code=201)
def register(body: RegisterIn, request: Request):
    st, ip, email = request.app.state, ip_of(request), body.email.strip().lower()
    ratelimit.hit(st.redis, f'rl:register:ip:{ip}', 5, 3600)
    if not body.accept_terms:
        raise ApiError(422, 'validation_error', 'Cần đồng ý điều khoản.', errors=[{'field': 'accept_terms', 'message': 'Vui lòng đồng ý điều khoản'}])
    bad = weak_password(body.password, email)
    if bad:
        raise ApiError(422, 'validation_error', bad, errors=[{'field': 'password', 'message': bad}])
    pw_hash = security.hash_password(body.password)
    try:
        with Session(st.engine) as s, s.begin():
            ib_id, trader_id = None, None
            if body.referral_code and body.referral_code.strip():
                code = body.referral_code.strip().upper()
                ib_id = s.execute(text('SELECT n.user_id FROM ib_nodes n LEFT JOIN ib_profiles ip ON ip.user_id = n.user_id WHERE n.referral_code = :c AND COALESCE(ip.status, \'active\') = \'active\''), {'c': code}).scalar()
                if ib_id is None:  # mã Trader Referral: ghi nhận giới thiệu, không gắn IB
                    trader_id = s.execute(text('SELECT user_id FROM trader_referral_codes WHERE code = :c'), {'c': code}).scalar()
                if ib_id is None and trader_id is None:
                    raise ApiError(422, 'validation_error', 'Mã giới thiệu không đúng.', errors=[{'field': 'referral_code', 'message': 'Mã giới thiệu không đúng'}])
            uid = create_client(s, email, body.full_name.strip(), pw_hash, ib_id)
            if trader_id is not None:
                s.execute(text('INSERT INTO trader_referrals (referrer_user_id, referred_user_id) VALUES (:r, :u)'), {'r': trader_id, 'u': uid})
    except IntegrityError as e:
        if 'uq_users_email' in str(e):
            raise ApiError(409, 'email_exists', 'Email đã được dùng. Hãy đăng nhập hoặc dùng email khác.') from None
        raise
    write_audit(st.engine, 'auth.register', 'user', uid, actor_id=uid, ip=ip, detail={'email': email})
    return security.issue_pair(st.cfg, st.redis, uid, 'client')


@router.get('/auth/providers')
def providers():
    return {'google': google.GoogleConfig.from_env() is not None, 'registration': True}


def _google_cfg() -> google.GoogleConfig:
    cfg = google.GoogleConfig.from_env()
    if cfg is None:
        raise ApiError(503, 'google_disabled', 'Đăng nhập Google chưa được cấu hình.')
    return cfg


@router.post('/auth/google/start')
def google_start(request: Request):
    cfg, st = _google_cfg(), request.app.state
    ratelimit.hit(st.redis, f'rl:gstart:ip:{ip_of(request)}', 30, 60)
    url, flow = google.new_flow(cfg)
    st.redis.set(f"oauth:state:{hashlib.sha256(flow['state'].encode()).hexdigest()}", json.dumps({'nonce': flow['nonce'], 'verifier': flow['verifier']}), ex=google.STATE_TTL)
    return {'authorization_url': url}


@router.post('/auth/google/exchange')
def google_exchange(body: ExchangeIn, request: Request, db: Session = Depends(get_db)):
    cfg, st, ip = _google_cfg(), request.app.state, ip_of(request)
    ratelimit.hit(st.redis, f'rl:gex:ip:{ip}', 30, 60)
    raw = st.redis.getdel(f'oauth:state:{hashlib.sha256(body.state.encode()).hexdigest()}')  # dùng một lần
    if not raw:
        raise ApiError(400, 'oauth_failed', 'Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Hãy thử lại.')
    flow = json.loads(raw)
    try:
        tok = google.token_post(google.TOKEN_URL, {'code': body.code, 'client_id': cfg.client_id, 'client_secret': cfg.client_secret,
                                                   'redirect_uri': cfg.redirect_uri, 'grant_type': 'authorization_code', 'code_verifier': flow['verifier']})
        info = google.verify(google.claims_of(tok['id_token']), cfg, flow['nonce'])
    except (google.OAuthError, KeyError, OSError, ValueError) as e:  # OSError gồm lỗi mạng và HTTPError; không ghi nội dung phản hồi (có thể chứa mã)
        log.warning('google oauth thất bại: %s', type(e).__name__)
        write_audit(st.engine, 'auth.google_failed', 'user', 'unknown', ip=ip, detail={'reason': type(e).__name__})
        raise ApiError(400, 'oauth_failed', 'Không xác minh được tài khoản Google. Hãy thử lại.') from None
    row = db.execute(text("SELECT u.id, u.role, u.status FROM oauth_identities o JOIN users u ON u.id = o.user_id WHERE o.provider='google' AND o.subject=:s"),
                     {'s': info['sub']}).mappings().first()
    if row:
        if row['status'] != 'active':
            raise ApiError(401, 'invalid_credentials', 'Tài khoản không khả dụng.')
        uid, role = row['id'], row['role']
        write_audit(st.engine, 'auth.login_google', 'user', uid, actor_id=uid, ip=ip)
    else:
        if db.execute(text('SELECT 1 FROM users WHERE email=:e'), {'e': info['email']}).first():
            raise ApiError(409, 'account_exists_password', 'Email này đã có tài khoản đăng nhập bằng mật khẩu. Hãy đăng nhập bằng mật khẩu.')
        pw_hash = security.hash_password(secrets.token_urlsafe(48))  # mật khẩu ngẫu nhiên không ai biết: tài khoản này chỉ vào được bằng Google
        try:
            with Session(st.engine) as s, s.begin():
                uid = create_client(s, info['email'], info['name'] or info['email'].split('@')[0], pw_hash)
                s.execute(text("INSERT INTO oauth_identities (user_id, provider, subject, email) VALUES (:u, 'google', :s, :e)"),
                          {'u': uid, 's': info['sub'], 'e': info['email']})
        except IntegrityError:
            raise ApiError(409, 'account_exists_password', 'Email này đã có tài khoản. Hãy đăng nhập lại.') from None
        role = 'client'
        write_audit(st.engine, 'auth.register_google', 'user', uid, actor_id=uid, ip=ip, detail={'email': info['email']})
    return security.issue_pair(st.cfg, st.redis, uid, role)
