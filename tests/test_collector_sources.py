"""Nguồn nến Binance/Bybit: phân tích phản hồi (tính tay), đảo thứ tự Bybit, giới hạn số nến, xử lý 429; công cụ so sánh giá. Không gọi mạng."""
from datetime import datetime
from decimal import Decimal as D

import pytest

from scripts.compare_exchanges import diff_bps, summarize
from services.collector import sources
from services.collector.common import Candle, ms_to_dt
from services.collector.sources import BinanceSource, BybitSource

T0 = 1_700_000_000_000  # ms


def test_binance_parses_rows_and_sends_documented_params(monkeypatch):
    seen = {}
    def fake(url, params, **kw):
        seen.update(url=url, params=params)
        return [[T0, '100.5', '101', '99.5', '100.75', '12.5', T0 + 3599999, '0', 1, '0', '0', '0']]
    monkeypatch.setattr(sources, '_get_json', fake)
    out = BinanceSource(futures=True).fetch_ohlcv('BTCUSDT', '1h', datetime(2023, 11, 14, 22, 13, 20), 5000)
    assert out == [Candle(ms_to_dt(T0), D('100.5'), D('101'), D('99.5'), D('100.75'), D('12.5'))]
    assert seen['url'].endswith('/fapi/v1/klines') and seen['params'] == {'symbol': 'BTCUSDT', 'interval': '1h', 'limit': 1500, 'startTime': T0}


def test_binance_spot_limit_cap_and_no_start_when_since_none(monkeypatch):
    seen = {}
    monkeypatch.setattr(sources, '_get_json', lambda url, params, **kw: seen.update(url=url, params=params) or [])
    BinanceSource(futures=False).fetch_ohlcv('BTCUSDT', '5m', None, 5000)
    assert seen['params'] == {'symbol': 'BTCUSDT', 'interval': '5m', 'limit': 1000} and 'api/v3/klines' in seen['url']


def test_bybit_reverses_newest_first_and_maps_interval(monkeypatch):
    seen = {}
    def fake(url, params, **kw):
        seen.update(params=params)
        return {'retCode': 0, 'result': {'list': [[str(T0 + 3_600_000), '2', '3', '1', '2.5', '9'], [str(T0), '1', '2', '0.5', '1.5', '8']]}}
    monkeypatch.setattr(sources, '_get_json', fake)
    out = BybitSource().fetch_ohlcv('BTCUSDT', '1h', None, 2000)
    assert [c.open_time for c in out] == [ms_to_dt(T0), ms_to_dt(T0 + 3_600_000)]  # tăng dần
    assert seen['params'] == {'category': 'linear', 'symbol': 'BTCUSDT', 'interval': '60', 'limit': 1000}


def test_bybit_error_code_raises(monkeypatch):
    monkeypatch.setattr(sources, '_get_json', lambda *a, **k: {'retCode': 10001, 'retMsg': 'params error'})
    with pytest.raises(RuntimeError, match='10001'):
        BybitSource().fetch_ohlcv('NOPE', '1h', None, 10)


def test_get_json_waits_and_retries_on_429(monkeypatch):
    calls, slept = [], []
    class R:
        def __init__(self, code): self.status_code, self.headers = code, {'Retry-After': '3'}
        def raise_for_status(self): assert self.status_code == 200
        def json(self): return {'ok': 1}
    import requests, time
    monkeypatch.setattr(requests, 'get', lambda *a, **k: calls.append(1) or R(429 if len(calls) < 3 else 200))
    monkeypatch.setattr(time, 'sleep', slept.append)
    assert sources._get_json('http://x', {}) == {'ok': 1} and slept == [3, 3]


def test_diff_bps_hand_computed_and_summary():
    a = {1: Candle(1, D(0), D(0), D(0), D('100'), D(0)), 2: Candle(2, D(0), D(0), D(0), D('200'), D(0))}
    b = {1: Candle(1, D(0), D(0), D(0), D('100.1'), D(0)), 2: Candle(2, D(0), D(0), D(0), D('199.9'), D(0)), 3: Candle(3, D(0), D(0), D(0), D('1'), D(0))}
    xs = diff_bps(a, b)  # chỉ các nến trùng open_time: +10 bps và -5 bps
    assert [round(x, 6) for x in xs] == [10.0, -5.0]
    assert summarize(xs) == {'n': 2, 'mean_bps': 2.5, 'p95_abs_bps': 10.0, 'max_abs_bps': 10.0}
    assert summarize([]) == {'n': 0}
