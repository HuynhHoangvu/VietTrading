"""Cấu hình thanh toán, chỉ từ biến môi trường. Bí mật (hash secret) không có mặc định và không in ra (repr=False)."""
import os
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation

SANDBOX_PAY_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'  # nguồn: sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html
SANDBOX_RETURN_URL = 'http://localhost:3000/wallet/payment-result'  # chỉ mặc định cho sandbox; production phải đặt VNPAY_RETURN_URL
NOTICES = {'sandbox': 'Thanh toán chạy sandbox, tiền không thật; khớp lệnh mô phỏng',
           'production': 'Thanh toán chế độ production; khớp lệnh vẫn mô phỏng'}


def _dec(env, name, default) -> Decimal:
    try:
        v = Decimal(env.get(name) or default)
        return v if v.is_finite() and v > 0 else Decimal(default)
    except InvalidOperation:
        return Decimal(default)


def _int(env, name, default) -> int:
    try:
        v = int(env.get(name) or default)
        return v if v > 0 else default
    except ValueError:
        return default


@dataclass(frozen=True)
class PaymentsConfig:
    env: str = 'sandbox'
    tmn_code: str = ''
    hash_secret: str = field(default='', repr=False)
    return_url: str = ''
    pay_url: str = ''
    vnd_per_usd: Decimal = Decimal(25000)
    min_vnd: int = 100_000
    max_vnd: int = 100_000_000
    allow_production: bool = False
    expire_minutes: int = 15
    max_pending: int = 5
    rl_create: int = 10      # số đơn tạo tối đa mỗi user mỗi rl_window giây
    rl_public: int = 120     # số lần gọi ipn/return tối đa mỗi IP mỗi rl_window giây
    rl_window: int = 60

    @classmethod
    def from_env(cls, env=None) -> 'PaymentsConfig':
        e = os.environ if env is None else env
        mode = (e.get('VNPAY_ENV') or 'sandbox').strip().lower()
        sandbox = mode == 'sandbox'
        return cls(env=mode, tmn_code=(e.get('VNPAY_TMN_CODE') or '').strip(), hash_secret=e.get('VNPAY_HASH_SECRET') or '',
                   return_url=(e.get('VNPAY_RETURN_URL') or '').strip() or (SANDBOX_RETURN_URL if sandbox else ''),
                   pay_url=(e.get('VNPAY_PAY_URL') or '').strip() or (SANDBOX_PAY_URL if sandbox else ''),
                   vnd_per_usd=_dec(e, 'PAYMENT_VND_PER_USD', '25000'), min_vnd=_int(e, 'PAYMENT_MIN_VND', 100_000),
                   max_vnd=_int(e, 'PAYMENT_MAX_VND', 100_000_000), allow_production=(e.get('PAYMENTS_ALLOW_PRODUCTION') or '') == '1')

    def disabled_reason(self) -> str | None:
        """None = bật. Khoá production: thiếu PAYMENTS_ALLOW_PRODUCTION=1, hoặc thiếu mã/khoá/địa chỉ cổng thì tắt cả mục thanh toán."""
        if self.env not in ('sandbox', 'production'):
            return 'VNPAY_ENV không hợp lệ.'
        if self.env == 'production' and not self.allow_production:
            return 'Chế độ production bị khoá (cần PAYMENTS_ALLOW_PRODUCTION=1).'
        if not self.tmn_code or not self.hash_secret:
            return 'Chưa cấu hình VNPAY_TMN_CODE / VNPAY_HASH_SECRET.'
        if not self.pay_url or not self.return_url:
            return 'Chưa cấu hình VNPAY_PAY_URL / VNPAY_RETURN_URL.'
        if self.min_vnd > self.max_vnd:
            return 'PAYMENT_MIN_VND lớn hơn PAYMENT_MAX_VND.'
        return None

    @property
    def notice(self) -> str:
        return NOTICES.get(self.env, NOTICES['sandbox'])
