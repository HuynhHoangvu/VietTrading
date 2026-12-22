"""Giá vàng kỳ hạn = giá OKX của XAU-USDT-SWAP x (1 + basis). Cấu hình dùng chung với gateway: services/gateway/basis_contracts.json.
basis = annual_pct/100 x số ngày lịch UTC còn lại tới đáo hạn / 365; hợp đồng vĩnh cửu (expiry null) basis 0. Phép tính dùng Fraction, làm tròn nửa lên,
khớp services/gateway/basis.go (cùng vector kiểm: tests/test_basis.py và basis_test.go). Đây là chênh lệch TÍNH TOÁN, không phải giá niêm yết của CME."""
from __future__ import annotations

import json
import math
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal
from fractions import Fraction
from functools import lru_cache
from pathlib import Path

CONFIG_FILE = Path(__file__).resolve().parent.parent / 'gateway' / 'basis_contracts.json'


@dataclass(frozen=True)
class Model:
    base: str
    annual: Fraction  # tỉ lệ mỗi năm (4% -> 1/25)
    decimals: int
    legs: dict  # symbol -> expiry (date hoặc None)


@lru_cache(maxsize=4)
def load(path: Path = CONFIG_FILE) -> Model:
    c = json.loads(Path(path).read_text(encoding='utf-8'))
    annual = Fraction(c['annual_pct']) / 100
    if annual < 0 or not c['base'] or not c['legs']:
        raise ValueError('basis_contracts.json không hợp lệ')
    legs = {l['symbol']: (date.fromisoformat(l['expiry']) if l['expiry'] else None) for l in c['legs']}
    if len(legs) != len(c['legs']) or c['base'] in legs:
        raise ValueError('basis_contracts.json: symbol trùng hoặc trùng base')
    return Model(c['base'], annual, int(c['decimals']), legs)


def is_derived(symbol: str, m: Model | None = None) -> bool:
    return symbol in (m or load()).legs


def days_left(expiry: date | None, at: datetime | date) -> int:
    """Số ngày lịch UTC từ ngày của `at` tới ngày đáo hạn, không âm; vĩnh cửu = 0. datetime không múi giờ coi là UTC."""
    if expiry is None:
        return 0
    if isinstance(at, datetime):
        at = (at if at.tzinfo is None else at.astimezone(timezone.utc)).date()
    return max((expiry - at).days, 0)


def factor(m: Model, symbol: str, at: datetime | date) -> Fraction:
    return 1 + m.annual * Fraction(days_left(m.legs[symbol], at), 365)


def scale(price, f: Fraction, decimals: int) -> Decimal:
    """price x f, làm tròn nửa lên về `decimals` chữ số. Giá âm hoặc sai dạng: ValueError."""
    p = Fraction(str(price))
    if p < 0:
        raise ValueError('giá âm')
    n = math.floor(p * f * 10 ** decimals + Fraction(1, 2))
    return Decimal(n).scaleb(-decimals)


def scale_price(symbol: str, price, at: datetime | date, m: Model | None = None) -> str:
    m = m or load()
    return format(scale(price, factor(m, symbol, at), m.decimals), 'f')


def scale_ohlcv(symbol: str, candles: list, m: Model | None = None) -> list:
    """Nến OKX của mã gốc -> nến của hợp đồng dẫn xuất: giá nhân theo ngày của từng nến, khối lượng giữ nguyên (khối lượng thật của OKX)."""
    from .common import Candle
    m = m or load()
    out = []
    for c in candles:
        f = factor(m, symbol, c.open_time)
        out.append(Candle(c.open_time, *(scale(x, f, m.decimals) for x in (c.open, c.high, c.low, c.close)), c.volume, c.available_at))
    return out


class ScaledSource:
    """Bọc một CandleSource: lấy nến của mã gốc (source_symbol) rồi nhân basis cho hợp đồng `symbol`."""

    def __init__(self, inner, symbol: str, m: Model | None = None):
        self.inner, self.symbol, self.m = inner, symbol, m or load()
        self.name = 'okx_basis'

    def fetch_ohlcv(self, source_symbol, timeframe, since, limit):
        return scale_ohlcv(self.symbol, self.inner.fetch_ohlcv(source_symbol, timeframe, since, limit), self.m)
