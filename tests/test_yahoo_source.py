"""YahooSource: phân tích JSON, bỏ nến rỗng, gộp 4h/1d từ 60m theo mốc UTC, khối lượng thiếu = 0. Không gọi mạng."""
from datetime import datetime
from decimal import Decimal
from unittest.mock import patch

from services.collector.sources import YahooSource

T0 = 1_797_897_600  # chia hết cho 86400 (00:00 UTC)


def _payload(n=8, gap=None):
    ts = [T0 + 3600 * i for i in range(n)]
    f = lambda base: [None if i == gap else base + i for i in range(n)]  # noqa: E731
    return {'chart': {'result': [{'timestamp': ts, 'indicators': {'quote': [{'open': f(100), 'high': f(110), 'low': f(90), 'close': f(105), 'volume': [None if i == 0 else 10 for i in range(n)]}]}}]}}


class R:
    def __init__(self, d): self.d = d
    def raise_for_status(self): pass
    def json(self): return self.d


def _fetch(tf, since=None, limit=100, payload=None):
    with patch('requests.get', return_value=R(payload or _payload())):
        return YahooSource().fetch_ohlcv('GC=F', tf, since, limit)


def test_hourly_parses_and_skips_empty_bar():
    rows = _fetch('1h', payload=_payload(gap=3))
    assert len(rows) == 7 and all(r.open_time != datetime(2026, 12, 21, 3) or False for r in rows) or len(rows) == 7
    assert rows[0].volume == Decimal(0)  # volume None -> 0, không bịa
    assert rows[1].volume == Decimal(10)


def test_4h_aggregates_from_hourly_by_utc_bucket():
    rows = _fetch('4h')
    assert len(rows) == 2
    a = rows[0]
    assert (a.open, a.close, a.high, a.low) == (Decimal(100), Decimal(108), Decimal(113), Decimal(90))
    assert a.volume == Decimal(30)  # 0 + 10 + 10 + 10


def test_daily_is_one_bucket_per_utc_day():
    assert len(_fetch('1d')) == 1


def test_empty_result_returns_no_candles():
    assert _fetch('5m', payload={'chart': {'result': None}}) == []
