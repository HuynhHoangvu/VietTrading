"""Cấu hình chỉ qua biến môi trường. Bí mật không có giá trị mặc định."""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str
    redis_url: str
    jwt_secret: str
    version: str = '0.1.0'
    access_ttl: int = 900           # 15 phút
    refresh_ttl: int = 7 * 86400
    login_max_fails: int = 5        # sai liên tiếp trước khi khoá tạm
    login_fail_window: int = 900    # cửa sổ đếm sai (giây)
    lock_seconds: int = 900
    rl_login_ip: int = 20           # số lần /auth/login tối đa theo IP mỗi rl_window
    rl_login_email: int = 10        # theo email
    rl_window: int = 60
    idem_ttl: int = 86400
    price_band_bps: int = 500       # dải giá lệnh limit quanh giá đánh dấu: ±5% (điểm cơ bản)
    market_cache_ms: int = 500      # sổ lệnh / lịch sử khớp OKX: dùng lại bản trong Redis trong khoảng này
    market_stale_ms: int = 30000    # OKX lỗi: còn phục vụ bản cũ (stale=true) tới tuổi này, quá thì 503
    okx_rate_limit: int = 20        # số lần gọi OKX tối đa mỗi 2 giây (OKX giới hạn công khai 20-40 lần/2 giây/IP cho books)
    demo_fund_amount: int = 10000   # mỗi lần nhận tiền ảo (USD)
    demo_fund_max_total: int = 10000   # hạn mức TỔNG tiền ảo nhận từ quỹ demo mỗi tài khoản (người dùng chốt 10.000 USD); đặt lại thì tính từ đầu
    demo_fund_min_interval: int = 30   # giây giữa hai lần nhận
    okx_keepwarm_s: int = 0         # >0: khi có người xem danh sách hợp đồng, luồng nền giữ cache ticker/mark OKX luôn mới; tự dừng sau chừng này giây không ai gọi (0 = tắt)
    catalog_cache_s: int = 0        # >0: giữ bảng instruments trong bộ nhớ chừng này giây (thông số hợp đồng ít đổi); 0 = tắt

    def __post_init__(self):
        if len(self.jwt_secret) < 32:
            raise ValueError('JWT_SECRET phải có ít nhất 32 ký tự')

    @classmethod
    def from_env(cls) -> 'Settings':
        e = os.environ
        d = cls.__dataclass_fields__
        kw = {k: int(e[k.upper()]) for k, f in d.items() if f.type is int and k.upper() in e}
        return cls(database_url=e['DATABASE_URL'], redis_url=e['REDIS_URL'], jwt_secret=e['JWT_SECRET'],
                   version=e.get('APP_VERSION', '0.1.0'), **kw)
