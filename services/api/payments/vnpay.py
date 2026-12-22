"""Ký và xác thực tham số VNPay (HMAC-SHA512). Không I/O, không đọc môi trường: bí mật truyền vào từng hàm.
Nguồn quy tắc: sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html (đọc 22/12/2026): tham số vnp_* bỏ vnp_SecureHash và
vnp_SecureHashType, sắp xếp tăng dần theo tên, ghép key=value bằng &, mã hoá URL kiểu PHP urlencode (khoảng trắng thành +),
HMAC-SHA512 hex. Mẫu PHP và Java của VNPay khác nhau ở giá trị rỗng (PHP giữ, Java bỏ) nên verify() chấp nhận cả hai."""
import hashlib
import hmac
from datetime import datetime, timedelta, timezone
from urllib.parse import quote_plus

SKIP = ('vnp_SecureHash', 'vnp_SecureHashType')
VN_TZ = timezone(timedelta(hours=7))


def enc(v) -> str:
    return quote_plus(str(v), safe='').replace('~', '%7E')  # PHP urlencode mã hoá ~ còn Python thì không


def hash_data(params: dict, skip_empty: bool = False) -> str:
    items = sorted((k, v) for k, v in params.items() if k.startswith('vnp_') and k not in SKIP and not (skip_empty and v in ('', None)))
    return '&'.join(f'{enc(k)}={enc(v)}' for k, v in items)


def sign(secret: str, params: dict, skip_empty: bool = False) -> str:
    return hmac.new(secret.encode(), hash_data(params, skip_empty).encode(), hashlib.sha512).hexdigest()


def verify(secret: str, params: dict) -> bool:
    got = str(params.get('vnp_SecureHash') or '').lower()
    if not secret or not got:
        return False
    ok = False
    for skip in (False, True):  # không dừng sớm: thời gian không đổi theo kết quả từng nhánh
        ok |= hmac.compare_digest(sign(secret, params, skip).encode(), got.encode())
    return ok


def build_url(base: str, secret: str, params: dict) -> str:
    return f'{base}?{hash_data(params)}&vnp_SecureHash={sign(secret, params)}'


def vn_time(dt_utc: datetime) -> str:
    """UTC (naive, như DB) sang yyyyMMddHHmmss giờ GMT+7."""
    return dt_utc.replace(tzinfo=timezone.utc).astimezone(VN_TZ).strftime('%Y%m%d%H%M%S')
