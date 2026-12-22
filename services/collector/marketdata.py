"""Giao diện đọc nến cho engine. Chỉ trả nến có available_at <= as_of nên không bao giờ lộ nến tương lai."""
from __future__ import annotations

from datetime import datetime

from .common import Candle, naive_utc


class DbMarketData:
    def __init__(self, conn):
        self.conn = conn

    def read_candles(self, symbol: str, timeframe: str, limit: int, as_of: datetime) -> list[Candle]:
        """`limit` nến mới nhất có available_at <= as_of, sắp tăng dần theo open_time. as_of bắt buộc (UTC)."""
        if limit <= 0:
            return []
        with self.conn.cursor() as cur:
            cur.execute('SELECT id FROM instruments WHERE symbol=%s', (symbol,))
            r = cur.fetchone()
            if not r:
                raise KeyError(f'không có instrument {symbol}')
            cur.execute('SELECT open_time, open, high, low, close, volume, available_at FROM candles '
                        'WHERE instrument_id=%s AND timeframe=%s AND available_at <= %s ORDER BY open_time DESC LIMIT %s',
                        (r[0], timeframe, naive_utc(as_of), limit))
            rows = cur.fetchall()
        return [Candle(*x) for x in reversed(rows)]
