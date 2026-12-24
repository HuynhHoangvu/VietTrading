"""Nguồn giá bid/ask cho giao dịch mô phỏng.

PriceProvider.get_quote(symbol) -> Quote | None (None = không có giá). Việc coi giá là "cũ" nằm ở is_fresh(), dùng chung cho mọi nguồn.
- RedisPriceProvider: đọc khoá `tick:last:{SYMBOL}` (JSON đúng contracts/events.schema.json#/definitions/tick). Gateway phải SET khoá này
  mỗi khi PUBLISH kênh tick:{symbol}.
- DbPriceProvider: dự phòng, giá đóng của nến mới nhất qua DbMarketData (bid = ask = close; hết hạn theo khung nến).
- FakePriceProvider: cho test.
- ChainPriceProvider: nguồn chính, không có khoá thì sang dự phòng. Tick có stale=true KHÔNG sang dự phòng (nguồn đang im lặng).
"""
from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Optional, Protocol

TICK_KEY = 'tick:last:{symbol}'
DEFAULT_MAX_AGE_MS = int(os.environ.get('TICK_MAX_AGE_MS', '10000'))


def now_ms() -> int:
    return time.time_ns() // 1_000_000


@dataclass(frozen=True)
class Quote:
    bid: Decimal
    ask: Decimal
    ts_ms: int
    stale: bool = False
    max_age_ms: Optional[int] = None  # None = dùng ngưỡng mặc định
    status: Optional[str] = None  # nguồn trễ (yahoo): DELAYED | MARKET_CLOSED | DISCONNECTED; None = nguồn thời gian thực


def is_fresh(q: Optional[Quote], now: int, default_max_age_ms: int = DEFAULT_MAX_AGE_MS) -> bool:
    if q is None or q.stale or q.bid <= 0 or q.ask <= 0 or q.bid > q.ask:
        return False
    return now - q.ts_ms <= (q.max_age_ms if q.max_age_ms is not None else default_max_age_ms)


class PriceProvider(Protocol):
    def get_quote(self, symbol: str) -> Optional[Quote]: ...


class RedisPriceProvider:
    def __init__(self, redis):
        self.r = redis

    def get_quotes(self, symbols: list[str]) -> dict[str, Optional[Quote]]:
        """Giá của nhiều mã bằng MỘT lệnh MGET (thay cho một lệnh GET mỗi mã)."""
        raws = self.r.mget([TICK_KEY.format(symbol=s.upper()) for s in symbols]) if symbols else []
        return {s: self._parse(raw) for s, raw in zip(symbols, raws)}

    def get_quote(self, symbol: str) -> Optional[Quote]:
        return self._parse(self.r.get(TICK_KEY.format(symbol=symbol.upper())))

    @staticmethod
    def _parse(raw) -> Optional[Quote]:
        if not raw:
            return None
        try:
            t = json.loads(raw)
            if t.get('type') != 'tick':
                return None
            return Quote(Decimal(t['bid']), Decimal(t['ask']), int(t['ts']), bool(t.get('stale', False)), t.get('max_age_ms'), t.get('status'))
        except (ValueError, KeyError, TypeError, InvalidOperation):
            return None


class DbPriceProvider:
    """Giá đóng của nến mới nhất (thử khung nhỏ trước). Nến đã đóng nên giá luôn trễ đến một khung; coi là cũ khi quá 2 khung + 60 giây."""
    TFS = ('1m', '5m', '15m', '1h', '4h', '1d')

    def __init__(self, engine):
        self.engine = engine

    def get_quote(self, symbol: str) -> Optional[Quote]:
        from services.collector.common import TF_SECONDS, dt_to_ms
        from services.collector.marketdata import DbMarketData
        conn = self.engine.raw_connection()
        try:
            md = DbMarketData(conn)
            as_of = datetime.now(timezone.utc)
            try:
                for tf in self.TFS:
                    c = md.read_candles(symbol, tf, 1, as_of)
                    if c:
                        px = Decimal(str(c[0].close))
                        return Quote(px, px, dt_to_ms(c[0].available_at), False, (2 * TF_SECONDS[tf] + 60) * 1000)
            except KeyError:
                return None
            return None
        finally:
            conn.close()


class ChainPriceProvider:
    def __init__(self, primary: PriceProvider, fallback: PriceProvider):
        self.primary, self.fallback = primary, fallback

    def get_quote(self, symbol: str) -> Optional[Quote]:
        q = self.primary.get_quote(symbol)
        return q if q is not None else self.fallback.get_quote(symbol)


class FakePriceProvider:
    """Test: set('XAU-USD', '2000', '2000.5'). ts=None nghĩa là luôn mới (lấy giờ hiện tại lúc đọc)."""

    def __init__(self):
        self.q: dict[str, tuple] = {}

    def set(self, symbol, bid, ask=None, ts_ms=None, stale=False, status=None, max_age_ms=None):
        self.q[symbol] = (Decimal(str(bid)), Decimal(str(ask if ask is not None else bid)), ts_ms, stale, status, max_age_ms)

    def clear(self, symbol):
        self.q.pop(symbol, None)

    def get_quote(self, symbol):
        v = self.q.get(symbol)
        return None if v is None else Quote(v[0], v[1], now_ms() if v[2] is None else v[2], v[3], v[5], v[4])


def default_provider(redis, engine) -> PriceProvider:
    return ChainPriceProvider(RedisPriceProvider(redis), DbPriceProvider(engine))
