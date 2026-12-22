"""Mô hình giá ngoại hối MÔ PHỎNG, neo vào tỷ giá tham chiếu ECB (services/gateway/fx_anchor.json, do scripts/fx_anchor.py tải).

KHÔNG phải giá liên ngân hàng thời gian thực. Giá là hàm TẤT ĐỊNH của (hạt giống, symbol, thời điểm ms): tổng các tầng "value noise" (nhiễu giá trị nội suy
smoothstep giữa các mốc ngẫu nhiên băm bằng splitmix64) quanh mốc neo, nên (a) luôn nằm trong biên quanh neo (tổng biên độ tối đa ~0,56% x hệ số của cặp, tối đa
~0,64%), (b) khởi động lại gateway không làm giá nhảy, (c) lịch sử trong DB và giá trực tiếp của gateway (services/gateway/fxsim.go) cùng một hàm.
Toàn bộ là số NGUYÊN (không float) để Go và Python cho đúng cùng kết quả; test hai phía dùng chung bộ giá trị kiểm.

Đơn vị giá: "điểm" = 1 tick = 10^-decimals (5 chữ số, 3 chữ số với JPY); 1 pip = 10 điểm.
Thứ bảy và chủ nhật (UTC): thị trường đóng, không có tick và không có nến.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta
from functools import lru_cache
from decimal import Decimal
from pathlib import Path

from .common import TF_SECONDS, Candle, utcnow

ANCHOR_FILE = Path(__file__).resolve().parent.parent / 'gateway' / 'fx_anchor.json'
DEFAULT_SEED = 20260101
M64 = (1 << 64) - 1
S = 1 << 20  # độ chính xác của trọng số nội suy
# (chu kỳ ms, biên độ ppm của giá neo): 2 ngày, 1 ngày, 4 giờ, 1 giờ, 15 phút, 5 phút, 1 phút, 20 giây, 5 giây. Tổng 5570 ppm = 0,557%.
OCTAVES = [(172_800_000, 1800), (86_400_000, 1400), (14_400_000, 900), (3_600_000, 600), (900_000, 350), (300_000, 200), (60_000, 150), (20_000, 100), (5_000, 70)]


def splitmix64(x: int) -> int:
    x = (x + 0x9E3779B97F4A7C15) & M64
    z = ((x ^ (x >> 30)) * 0xBF58476D1CE4E5B9) & M64
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & M64
    return z ^ (z >> 31)


def fnv1a64(s: str) -> int:
    h = 0xCBF29CE484222325
    for b in s.encode():
        h = ((h ^ b) * 0x100000001B3) & M64
    return h


def noise_key(seed: int, symbol: str) -> int:
    return (seed & M64) ^ fnv1a64(symbol)


@lru_cache(maxsize=1 << 16)
def _noise(key: int, k: int, n: int) -> int:
    """Giá trị ngẫu nhiên nguyên trong [-2^19, 2^19) cho tầng k, mốc n."""
    return (splitmix64(splitmix64(key ^ (((k + 1) * 0x9E3779B97F4A7C15) & M64)) ^ n) >> 44) - (1 << 19)


def offset_ppm(key: int, t_ms: int) -> int:
    """Độ lệch so với neo (ppm) tại thời điểm t_ms >= 0; |kết quả| <= 5570."""
    total = 0
    for k, (p, a) in enumerate(OCTAVES):
        n, rem = divmod(t_ms, p)
        u = (rem << 20) // p
        w = (u * u * (3 * S - 2 * u)) // (S * S)  # smoothstep, 0..S
        v = (_noise(key, k, n) * (S - w) + _noise(key, k, n + 1) * w) >> 20
        total += (a * v) >> 19
    return total


def mid_points(key: int, anchor_pts: int, vol_permille: int, t_ms: int) -> int:
    return anchor_pts + (anchor_pts * offset_ppm(key, t_ms) * vol_permille) // 1_000_000_000


def spread_points(spread_pips: str) -> int:
    pts = Decimal(spread_pips) * 10
    if pts != pts.to_integral_value() or pts < 1:
        raise ValueError(f'spread {spread_pips} pip không ra số điểm nguyên')
    return int(pts)


def quote(mid: int, spread_pts: int) -> tuple[int, int]:
    """(bid, ask) theo điểm: bid = mid - spread//2, ask = bid + spread, nên ask - bid đúng bằng spread."""
    bid = mid - spread_pts // 2
    return bid, bid + spread_pts


def is_closed(t: datetime) -> bool:
    """t là giờ UTC naive. Thứ bảy, chủ nhật đóng cửa."""
    return t.weekday() >= 5


def load_anchor(path: Path = ANCHOR_FILE) -> dict:
    return json.loads(Path(path).read_text(encoding='utf-8'))


def pair_params(anchor: dict, symbol: str) -> dict:
    """{'anchor_pts','decimals','vol_permille','spread_pts'} của một cặp trong file neo."""
    p = anchor['pairs'][symbol]
    dp = p['decimals']
    pts = Decimal(p['rate']).scaleb(dp)
    if pts != pts.to_integral_value():
        raise ValueError(f'{symbol}: rate {p["rate"]} có nhiều hơn {dp} chữ số lẻ')
    return {'anchor_pts': int(pts), 'decimals': dp, 'vol_permille': int(p.get('vol_permille', 1000)), 'spread_pts': spread_points(p['spread_pips'])}


def points_to_decimal(pts: int, decimals: int) -> Decimal:
    return Decimal(pts).scaleb(-decimals)


_EPOCH = datetime(1970, 1, 1)


def to_ms(t: datetime) -> int:
    d = t - _EPOCH
    return (d.days * 86400 + d.seconds) * 1000 + d.microseconds // 1000


def history_candles(anchor: dict, symbol: str, tf: str, count: int = 500, now: datetime | None = None, seed: int = DEFAULT_SEED) -> list[Candle]:
    """`count` nến ĐÃ ĐÓNG gần nhất của symbol, cũ trước. Bỏ qua nến mở cửa vào thứ bảy/chủ nhật. Mỗi nến lấy mẫu giá tại 61 mốc cách đều
    (đầu nến đến cuối nến, mốc lấy mẫu của mọi khung là bội của nhau): open = giá đầu nến, close = giá cuối nến (= open nến kế tiếp), high/low là cực trị mẫu.
    volume = số giây của khung (giống 1 tick mỗi giây của gateway). Cùng tham số cho cùng kết quả."""
    if tf not in TF_SECONDS:
        raise ValueError(f'khung {tf} không hỗ trợ')
    pp = pair_params(anchor, symbol)
    key = noise_key(seed, symbol)
    sec = TF_SECONDS[tf]
    now = now if now is not None else utcnow()
    start = _EPOCH + timedelta(seconds=(to_ms(now) // 1000 // sec - 1) * sec)  # nến đóng gần nhất
    step_ms = sec * 1000 // 60
    out: list[Candle] = []
    while len(out) < count:
        t = start
        start -= timedelta(seconds=sec)
        if is_closed(t):
            continue
        t0 = to_ms(t)
        px = [mid_points(key, pp['anchor_pts'], pp['vol_permille'], t0 + j * step_ms) for j in range(61)]
        d = lambda v: points_to_decimal(v, pp['decimals'])  # noqa: E731
        out.append(Candle(t, d(px[0]), d(max(px)), d(min(px)), d(px[-1]), Decimal(sec)))
    out.reverse()
    return out
