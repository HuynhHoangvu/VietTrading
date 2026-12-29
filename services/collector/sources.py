"""Lớp nguồn nến. CandleSource là giao diện; CcxtOkxSource gọi OKX REST công khai; FakeSource để test không cần mạng."""
from __future__ import annotations

from datetime import datetime
from typing import Protocol

from .common import Candle, dec, dt_to_ms, ms_to_dt, tf_delta


class CandleSource(Protocol):
    name: str

    def fetch_ohlcv(self, source_symbol: str, timeframe: str, since: datetime | None, limit: int) -> list[Candle]:
        """Nến tăng dần theo open_time, bắt đầu từ since (UTC naive); since=None nghĩa là `limit` nến mới nhất.
        Có thể gồm nến đang chạy dở; người gọi tự lọc nến đã đóng."""
        ...


class CcxtOkxSource:
    name = 'okx'

    def __init__(self):
        import ccxt
        self._ex = ccxt.okx({'enableRateLimit': True})

    def fetch_ohlcv(self, source_symbol, timeframe, since, limit):
        rows = self._ex.fetch_ohlcv(source_symbol, timeframe, since=None if since is None else dt_to_ms(since), limit=limit)
        return [Candle(ms_to_dt(r[0]), dec(r[1]), dec(r[2]), dec(r[3]), dec(r[4]), dec(r[5])) for r in rows]


def _get_json(url: str, params: dict, tries: int = 3, timeout: int = 15):
    """GET JSON có thử lại. 429/418 (Binance) thì đợi theo Retry-After rồi thử tiếp; lỗi khác ném ra để người gọi ghi failed."""
    import time
    import requests
    for i in range(tries):
        r = requests.get(url, params=params, timeout=timeout)
        if r.status_code in (418, 429) and i < tries - 1:
            time.sleep(min(int(r.headers.get('Retry-After', '2')), 30))
            continue
        r.raise_for_status()
        return r.json()


class BinanceSource:
    """Nến công khai Binance (không cần khoá). futures=True: USDT-M `GET /fapi/v1/klines` (tối đa 1500 nến/lần); False: spot `GET /api/v3/klines` (tối đa 1000).
    Dùng để ĐỐI CHIẾU giá với sàn khác, KHÔNG trộn vào chuỗi nến của hợp đồng OKX (giá mỗi sàn khác nhau). Khối lượng tính theo đồng cơ sở, khác đơn vị hợp đồng OKX."""
    def __init__(self, futures: bool = True):
        self.name = 'binance-futures' if futures else 'binance-spot'
        self._url = 'https://fapi.binance.com/fapi/v1/klines' if futures else 'https://data-api.binance.vision/api/v3/klines'
        self._max = 1500 if futures else 1000

    def fetch_ohlcv(self, source_symbol, timeframe, since, limit):
        q = {'symbol': source_symbol, 'interval': timeframe, 'limit': min(limit, self._max)}  # mã khung của Binance trùng 1m,5m,15m,1h,4h,1d
        if since is not None:
            q['startTime'] = dt_to_ms(since)
        return [Candle(ms_to_dt(r[0]), dec(r[1]), dec(r[2]), dec(r[3]), dec(r[4]), dec(r[5])) for r in _get_json(self._url, q)]


class BybitSource:
    """Nến công khai Bybit v5 `GET /v5/market/kline` (linear = USDT perpetual, tối đa 1000 nến/lần, kết quả MỚI NHẤT TRƯỚC nên đảo lại). Dùng để đối chiếu, không trộn chuỗi."""
    name = 'bybit-linear'
    INTERVAL = {'1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D'}

    def fetch_ohlcv(self, source_symbol, timeframe, since, limit):
        q = {'category': 'linear', 'symbol': source_symbol, 'interval': self.INTERVAL[timeframe], 'limit': min(limit, 1000)}
        if since is not None:
            q['start'] = dt_to_ms(since)
        d = _get_json('https://api.bybit.com/v5/market/kline', q)
        if d.get('retCode') != 0:
            raise RuntimeError(f"bybit retCode={d.get('retCode')} {d.get('retMsg')}")
        return [Candle(ms_to_dt(r[0]), dec(r[1]), dec(r[2]), dec(r[3]), dec(r[4]), dec(r[5])) for r in reversed(d['result']['list'])]


class YahooSource:
    """Nến Yahoo Finance chart API (công khai, KHÔNG chính thức, trễ ~15 phút) cho hợp đồng tương lai COMEX/NYMEX/ICE, ngoại hối, chỉ số.
    Yahoo chỉ có 1m, 5m, 15m, 60m, 1d: 4h và 1d được GỘP từ nến 60m theo mốc UTC (cùng quy ước OKX), khối lượng cộng dồn.
    Khối lượng thiếu (ngoại hối) ghi 0: bảng candles không cho NULL và giao diện chỉ hiện khối lượng khi instrument có khối lượng thật.
    Có thể bị chặn hay đổi định dạng bất cứ lúc nào: lỗi được ném ra, bộ đồng bộ ghi failed, KHÔNG thay bằng nguồn khác."""
    name = 'yahoo'
    URL = 'https://query1.finance.yahoo.com/v8/finance/chart/{sym}'
    UA = 'Mozilla/5.0 (compatible; VietTradingCollector/1.0)'
    INTERVAL = {'1m': '1m', '5m': '5m', '15m': '15m', '1h': '60m', '4h': '60m', '1d': '60m'}
    MAX_DAYS = {'1m': 7, '5m': 59, '15m': 59, '1h': 729, '4h': 729, '1d': 729}  # giới hạn của Yahoo cho từng khoảng nến

    def _bars(self, source_symbol: str, interval: str, p1: int, p2: int) -> list[Candle]:
        import requests
        r = requests.get(self.URL.format(sym=source_symbol), params={'interval': interval, 'period1': p1, 'period2': p2}, headers={'User-Agent': self.UA}, timeout=20)
        r.raise_for_status()
        res = r.json()['chart']['result']
        if not res:
            return []
        q, ts = res[0]['indicators']['quote'][0], res[0].get('timestamp') or []
        out = []
        for i, t in enumerate(ts):
            o, h, l, c = (q[k][i] for k in ('open', 'high', 'low', 'close'))
            if None in (o, h, l, c) or t % {'1m': 60, '5m': 300, '15m': 900, '60m': 3600}[interval]:
                continue  # nến rỗng (phiên đóng cửa) hoặc nến cuối mang giờ của tick gần nhất (lệch mốc): bỏ, không điền
            g = lambda x: dec(float(f'{x:.7g}'))  # Yahoo trả số float32 (3604.1000976563): giữ 7 chữ số có nghĩa
            out.append(Candle(ms_to_dt(t * 1000), g(o), g(h), g(l), g(c), dec(q['volume'][i] or 0)))
        return out

    @staticmethod
    def _aggregate(bars: list[Candle], seconds: int) -> list[Candle]:
        buckets: dict[int, list[Candle]] = {}
        for b in bars:
            buckets.setdefault(dt_to_ms(b.open_time) // 1000 // seconds * seconds, []).append(b)
        return [Candle(ms_to_dt(k * 1000), v[0].open, max(x.high for x in v), min(x.low for x in v), v[-1].close, sum((x.volume for x in v), dec(0)))
                for k, v in sorted(buckets.items())]

    def fetch_ohlcv(self, source_symbol, timeframe, since, limit):
        import time
        now = int(time.time())
        span = min(self.MAX_DAYS[timeframe] * 86400, limit * tf_delta(timeframe).total_seconds() * (1.2 if timeframe in ('1m', '5m', '15m', '1h') else 3.0) + 3600)
        p1 = now - int(span) if since is None else max(int(dt_to_ms(since) // 1000), now - self.MAX_DAYS[timeframe] * 86400)
        bars = self._bars(source_symbol, self.INTERVAL[timeframe], p1, now)
        if timeframe in ('4h', '1d'):
            bars = self._aggregate(bars, 14400 if timeframe == '4h' else 86400)
        return bars[-limit:] if since is None else bars[:limit]


class FakeSource:
    """Nguồn giả: data[(source_symbol, timeframe)] = list[Candle]. Đếm số lần gọi để test."""
    name = 'fake'

    def __init__(self, data: dict | None = None, fail: Exception | None = None):
        self.data = data or {}
        self.fail = fail
        self.calls: list[tuple] = []

    def fetch_ohlcv(self, source_symbol, timeframe, since, limit):
        self.calls.append((source_symbol, timeframe, since, limit))
        if self.fail:
            raise self.fail
        rows = sorted(self.data.get((source_symbol, timeframe), []), key=lambda c: c.open_time)
        if since is None:
            return rows[-limit:]
        return [c for c in rows if c.open_time >= since][:limit]
