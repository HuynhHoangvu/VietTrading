"""Route /v1/payments (contracts/openapi.yaml, tag payments). app.py tự nạp biến `router`."""
import logging

from fastapi import APIRouter, Depends, Header, Path, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..core import ratelimit
from ..core.app import ip_of
from ..core.idempotency import IdempotentRoute
from ..core.rbac import Principal, get_db, get_principal
from . import service as svc
from .config import PaymentsConfig

log = logging.getLogger('payments')
router = APIRouter(prefix='/v1')
plain = APIRouter()
idem = APIRouter(route_class=IdempotentRoute)  # Idempotency-Key bắt buộc cho lệnh tạo đơn


class PaymentCreate(BaseModel):
    account_id: int = Field(ge=1)
    amount_vnd: str = Field(max_length=32)


def cfg_of(request: Request) -> PaymentsConfig:
    """Đọc môi trường mỗi lần (rẻ); test gán app.state.payments_cfg để thay."""
    c = getattr(request.app.state, 'payments_cfg', None) or PaymentsConfig.from_env()
    return svc.require_enabled(c)


def vnp_params(request: Request) -> dict:
    """Chỉ tham số vnp_*; khoá lặp thì trả {} (chữ ký sẽ không xác thực được) để không nhập nhằng giá trị nào được ký."""
    items = [(k, v) for k, v in request.query_params.multi_items() if k.startswith('vnp_')]
    d = dict(items)
    return d if len(d) == len(items) else {}


def public_limit(request: Request, cfg: PaymentsConfig) -> str | None:
    ip = ip_of(request)
    ratelimit.hit(request.app.state.redis, f'rl:pay:pub:{ip}', cfg.rl_public, cfg.rl_window)
    return ip


@plain.get('/payments/config')
def config(p: Principal = Depends(get_principal), cfg: PaymentsConfig = Depends(cfg_of)):
    return {'provider': 'vnpay', 'env': cfg.env, 'vnd_per_usd': format(cfg.vnd_per_usd, 'f'), 'min_vnd': str(cfg.min_vnd),
            'max_vnd': str(cfg.max_vnd), 'notice': cfg.notice}


@idem.post('/payments/vnpay/create', status_code=201)
def create(body: PaymentCreate, request: Request, response: Response, idempotency_key: str = Header(alias='Idempotency-Key'),
           p: Principal = Depends(get_principal), cfg: PaymentsConfig = Depends(cfg_of)):
    st = request.app.state
    out, created = svc.create_intent(st.engine, st.redis, cfg, p, body.account_id, body.amount_vnd, idempotency_key, ip_of(request))
    if not created:
        response.status_code = 200
    return out


@plain.get('/payments/vnpay/ipn')
def ipn(request: Request, cfg: PaymentsConfig = Depends(cfg_of)):
    ip = public_limit(request, cfg)
    code, msg = svc.process_ipn(request.app.state.engine, cfg, vnp_params(request), ip)
    return {'RspCode': code, 'Message': msg}


@plain.get('/payments/vnpay/return')
def return_page(request: Request, cfg: PaymentsConfig = Depends(cfg_of)):
    ip = public_limit(request, cfg)
    return svc.process_return(request.app.state.engine, cfg, vnp_params(request), ip)


@plain.get('/payments')
def list_payments(status: str | None = Query(None, pattern='^(created|paid|failed|expired|cancelled)$'), user_id: int | None = Query(None, ge=1),
                  page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200), p: Principal = Depends(get_principal),
                  cfg: PaymentsConfig = Depends(cfg_of), db: Session = Depends(get_db)):
    return svc.list_intents(db, p, status, user_id, page, page_size)


@plain.get('/payments/{id}')
def get_payment(id: int = Path(ge=1), p: Principal = Depends(get_principal), cfg: PaymentsConfig = Depends(cfg_of), db: Session = Depends(get_db)):
    return svc.get_intent(db, p, id)


router.include_router(plain)
router.include_router(idem)
