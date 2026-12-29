"""create_app(): khung FastAPI /v1 với auth, /me, /health. Thêm module: tạo APIRouter rồi app.include_router (xem README)."""
import hashlib

from fastapi import APIRouter, Depends, FastAPI, Request
from pydantic import BaseModel, Field
from redis import Redis
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from . import correlation, errors, metrics, mfa, ratelimit, security
from .audit import write_audit
from .config import Settings
from .errors import ApiError
from .rbac import Principal, get_db, get_principal

EMAIL = r'^[^@\s]{1,64}@[^@\s]+\.[^@\s]+$'
GENERIC = 'Email hoặc mật khẩu không đúng.'


class LoginIn(BaseModel):
    email: str = Field(max_length=255, pattern=EMAIL)
    password: str = Field(min_length=8, max_length=256)


class RefreshIn(BaseModel):
    refresh_token: str = Field(min_length=10, max_length=200)


def ip_of(request: Request) -> str | None:
    return request.client.host if request.client else None  # sau Nginx: uvicorn --proxy-headers --forwarded-allow-ips


def create_app(cfg: Settings | None = None) -> FastAPI:
    cfg = cfg or Settings.from_env()
    app = FastAPI(title='Broker API', docs_url=None, redoc_url=None, openapi_url=None)
    app.state.cfg = cfg
    app.state.engine = create_engine(cfg.database_url, pool_pre_ping=True, pool_recycle=1800, pool_size=10, max_overflow=40)  # tổng 50 >= 40 luồng của anyio: pool nhỏ hơn thì các luồng cùng chờ kết nối, nghẽn tới hết 30 giây rồi trả 503
    app.state.redis = Redis.from_url(cfg.redis_url, decode_responses=True)
    errors.install(app)
    app.add_middleware(correlation.CorrelationMiddleware)
    metrics.install(app)
    correlation.tag_logs()
    v1 = APIRouter(prefix='/v1')

    @v1.get('/health')
    def health(request: Request):
        ok = True
        try:
            with request.app.state.engine.connect() as c:
                c.execute(text('SELECT 1'))
            request.app.state.redis.ping()
        except Exception:
            ok = False
        return {'status': 'ok' if ok else 'degraded', 'version': cfg.version}

    @v1.post('/auth/login')
    def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
        st, ip, email = request.app.state, ip_of(request), body.email.strip().lower()
        r, eh = st.redis, hashlib.sha256(email.encode()).hexdigest()[:16]
        ratelimit.hit(r, f'rl:login:ip:{ip}', cfg.rl_login_ip, cfg.rl_window)
        ratelimit.hit(r, f'rl:login:email:{eh}', cfg.rl_login_email, cfg.rl_window)
        ttl = r.ttl(f'lock:{eh}')
        if ttl and ttl > 0:  # khoá theo email bất kể tài khoản có tồn tại (không lộ tồn tại)
            write_audit(st.engine, 'auth.login_blocked', 'user', 'unknown', ip=ip, detail={'email': email})
            raise ApiError(429, 'account_locked', 'Tạm khoá do đăng nhập sai nhiều lần.', {'Retry-After': str(ttl)})
        u = db.execute(text('SELECT id, password_hash, role, status FROM users WHERE email = :e'), {'e': email}).mappings().first()
        ok = security.verify_password(u['password_hash'] if u else security.DUMMY_HASH, body.password)  # luôn băm một lần: chống dò email bằng thời gian
        if not (u and ok and u['status'] == 'active'):
            n = r.incr(f'fail:{eh}')
            if n == 1:
                r.expire(f'fail:{eh}', cfg.login_fail_window)
            locked = n >= cfg.login_max_fails
            if locked:
                r.set(f'lock:{eh}', '1', ex=cfg.lock_seconds)
                r.delete(f'fail:{eh}')
            write_audit(st.engine, 'auth.login_failed', 'user', u['id'] if u else 'unknown', actor_id=None, ip=ip,
                        detail={'email': email, 'locked': locked})
            raise ApiError(401, 'invalid_credentials', GENERIC)
        r.delete(f'fail:{eh}')
        if mfa.mfa_enabled(db, u['id']):  # đúng mật khẩu nhưng còn mã thứ hai: chưa cấp token
            return {'mfa_required': True, 'mfa_token': mfa.start_challenge(r, u['id'])}
        pair = security.issue_pair(cfg, r, u['id'], u['role'])
        write_audit(st.engine, 'auth.login', 'user', u['id'], actor_id=u['id'], ip=ip)
        return pair

    @v1.post('/auth/refresh')
    def refresh(body: RefreshIn, request: Request, db: Session = Depends(get_db)):
        st, ip = request.app.state, ip_of(request)
        ratelimit.hit(st.redis, f'rl:refresh:ip:{ip}', cfg.rl_login_ip * 3, cfg.rl_window)
        try:
            uid, sid = security.consume_refresh(cfg, st.redis, body.refresh_token)
        except ApiError as e:
            if e.code == 'refresh_reuse_detected':
                write_audit(st.engine, 'auth.refresh_reuse', 'session', 'unknown', ip=ip)
            raise
        u = db.execute(text('SELECT id, role, status FROM users WHERE id = :i'), {'i': uid}).mappings().first()
        if not u or u['status'] != 'active':
            security.revoke_family(st.redis, sid)
            raise ApiError(401, 'invalid_refresh_token')
        return security.issue_pair(cfg, st.redis, u['id'], u['role'], sid)

    @v1.post('/auth/logout', status_code=204)
    def logout(request: Request, p: Principal = Depends(get_principal)):
        st = request.app.state
        security.revoke_jti(st.redis, p.jti, p.exp)
        security.revoke_family(st.redis, p.sid)
        write_audit(st.engine, 'auth.logout', 'user', p.id, actor_id=p.id, ip=ip_of(request))

    @v1.get('/me')
    def me(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
        u = db.execute(text('SELECT id, email, full_name, phone, role, status FROM users WHERE id = :i'), {'i': p.id}).mappings().one()
        accs = db.execute(text('SELECT id, currency, leverage, status, mode FROM trading_accounts WHERE user_id = :i ORDER BY id'), {'i': p.id}).mappings().all()
        return {**u, 'accounts': [dict(a) for a in accs]}

    app.include_router(v1)
    _mount_modules(app)
    return app


# Module nghiệp vụ tự nạp: mỗi gói tạo services/api/<tên>/router.py có biến `router` (APIRouter có tiền tố /v1). Thiếu module thì bỏ qua,
# nhưng module có mà lỗi import thì PHẢI báo lỗi (không nuốt).
MODULES = ('services.api.crm.router', 'services.api.trading.router', 'services.api.signals.router', 'services.api.analysis.router',
           'services.api.payments.router', 'services.api.signup.router', 'services.api.account.router', 'services.api.staff.router', 'services.api.policy.router', 'services.api.payouts.router', 'services.api.news.router', 'services.api.reports.router', 'services.api.accountsec.router', 'services.api.access.router', 'services.api.org.router', 'services.api.pipeline.router', 'services.api.partner.router', 'services.api.commissions.router', 'services.api.products.router', 'services.api.finance.router', 'services.api.outbox.router', 'services.api.support.router', 'services.api.compliance.router')


def _mount_modules(app: FastAPI) -> None:
    import importlib

    for name in MODULES:
        try:
            mod = importlib.import_module(name)
        except ModuleNotFoundError as e:
            if e.name and (name == e.name or name.startswith(e.name + '.')):
                continue  # module chưa có
            raise
        app.include_router(mod.router)
