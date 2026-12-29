"""Lớp dữ liệu thị trường OKX CÔNG KHAI (chỉ GET, không khoá API) dùng chung cho sổ lệnh, lịch sử khớp, ticker, giá đánh dấu, nến và nguồn giá giao dịch.

Nguyên tắc (trình duyệt KHÔNG bao giờ gọi OKX, chỉ qua API của ta):
- Cache Redis ngắn (TTL theo loại dữ liệu) + giới hạn tần suất toàn tiến trình (okx_rate_limit lần/2 giây, cửa sổ cố định, MỖI LOẠI gọi một hạn mức riêng vì OKX giới hạn theo từng endpoint).
- Ticker và giá đánh dấu lấy THEO LOẠI (instType=SWAP|FUTURES|SPOT) bằng MỘT lời gọi cho cả trăm mã, không gọi từng mã.
- OKX lỗi hoặc bị giới hạn: còn bản cache dưới market_stale_ms thì trả bản đó kèm stale=true; không còn thì ApiError 503 dependency_unavailable.
  KHÔNG BAO GIỜ bịa số.
- Whitelist đường dẫn: chỉ các endpoint đọc dữ liệu công khai bên dưới; không có đường nào đặt lệnh.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal, InvalidOperation
from typing import Callable, Optional

from services.api.core.errors import ApiError

from .prices import Quote

log = logging.getLogger('okx_feed')
OKX_BASE = 'https://www.okx.com'
OKX_PATHS = {'books': '/api/v5/market/books', 'trades': '/api/v5/market/trades', 'tickers': '/api/v5/market/tickers',
             'candles': '/api/v5/market/candles', 'history_candles': '/api/v5/market/history-candles', 'mark': '/api/v5/public/mark-price',
             'instruments': '/api/v5/public/instruments'}
# khung của ta -> bar của OKX (ngày dùng 1Dutc để mốc ngày theo UTC như phần còn lại của hệ thống)
OKX_BAR = {'1m': '1m', '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1Dutc'}
TICKER_TTL_MS, CANDLE_TTL_MS = 1000, 2000  # TTL mặc định theo loại; sổ lệnh/khớp dùng cfg.market_cache_ms
SLOW_CANDLE_TTL_MS = 20_000  # nến 1h trở lên (nến đã đóng) chỉ đổi mỗi giờ; bảng giá gọi nến cho cả trang nên cache ngắn làm tràn hạn mức OKX


def okx_http_get(path: str, params: dict, timeout: float = 3.0) -> dict:
    if path not in OKX_PATHS.values():
        raise ValueError('đường dẫn OKX ngoài whitelist')
    req = urllib.request.Request(f'{OKX_BASE}{path}?{urllib.parse.urlencode(params)}', headers={'User-Agent': 'viettrading-demo/0.1'}, method='GET')
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (URL cố định https)
        return json.loads(r.read())


def inst_type(symbol: str) -> str:
    """Loại hợp đồng OKX theo tên instId: ...-SWAP, ...-YYMMDD (kỳ hạn), còn lại là SPOT (BTC-USDT)."""
    if symbol.endswith('-SWAP'):
        return 'SWAP'
    return 'FUTURES' if re.search(r'-\d{6}$', symbol) else 'SPOT'


def _dec(x) -> Decimal:
    try:
        d = Decimal(str(x))
    except InvalidOperation as e:
        raise ValueError(f'số không hợp lệ: {x!r}') from e
    if not d.is_finite() or d < 0:
        raise ValueError(f'số không hợp lệ: {x!r}')
    return d


def _s(x) -> str:
    return format(_dec(x), 'f')


def _opt(x) -> Optional[str]:
    return None if x in (None, '') else _s(x)


def _check(payload: dict) -> list:
    if payload.get('code') != '0' or not isinstance(payload.get('data'), list):
        raise ValueError(f"OKX trả lỗi: {payload.get('code')} {payload.get('msg')}")
    return payload['data']


def parse_book(payload: dict) -> dict:
    data = _check(payload)
    if not data:
        raise ValueError('sổ lệnh rỗng')
    d = data[0]
    lv = lambda rows: [[_s(r[0]), _s(r[1])] for r in rows]  # noqa: E731
    return {'ts': int(d['ts']), 'bids': lv(d['bids']), 'asks': lv(d['asks'])}


def parse_trades(payload: dict) -> list[dict]:
    out = [{'time': int(t['ts']), 'price': _s(t['px']), 'size': _s(t['sz']), 'side': t['side']} for t in _check(payload)]
    if any(t['side'] not in ('buy', 'sell') for t in out):
        raise ValueError('side lạ')
    return sorted(out, key=lambda t: -t['time'])  # mới nhất trước


def parse_tickers(payload: dict) -> dict:
    """{instId: {last, bid, ask, open24h, high24h, low24h, vol24h (đồng cơ sở, vd BTC), ts}}. Dòng thiếu giá (last/bid/ask rỗng) bị bỏ, không điền số."""
    out = {}
    for t in _check(payload):
        vol = t.get('vol24h' if t.get('instType') == 'SPOT' else 'volCcy24h')  # OKX: volCcy24h của SPOT là tiền định giá (USDT), của SWAP/FUTURES là đồng cơ sở
        try:
            out[t['instId']] = {'last': _s(t['last']), 'bid': _s(t['bidPx']), 'ask': _s(t['askPx']), 'open24h': _opt(t.get('open24h')),
                                'high24h': _opt(t.get('high24h')), 'low24h': _opt(t.get('low24h')), 'vol24h': _opt(vol), 'ts': int(t['ts'])}
        except (ValueError, KeyError):
            continue
    return out


def parse_mark(payload: dict) -> dict:
    out = {}
    for t in _check(payload):
        try:
            out[t['instId']] = {'mark': _s(t['markPx']), 'ts': int(t['ts'])}
        except (ValueError, KeyError):
            continue
    return out


def parse_candles(payload: dict) -> list[list]:
    """[[time_s, o, h, l, c, vol], ...] cũ -> mới, CHỈ nến đã đóng (confirm=1); nến đang chạy bị bỏ (cùng nguyên tắc với bảng candles)."""
    rows = [[int(r[0]) // 1000, _s(r[1]), _s(r[2]), _s(r[3]), _s(r[4]), _s(r[5])] for r in _check(payload) if len(r) > 8 and r[8] == '1']
    return sorted(rows, key=lambda r: r[0])


def parse_instruments(payload: dict) -> list[dict]:
    return [{k: t.get(k) for k in ('instId', 'instType', 'uly', 'instFamily', 'instCategory', 'ctVal', 'ctValCcy', 'ctType', 'tickSz', 'lotSz', 'minSz',
                                   'expTime', 'state', 'settleCcy', 'baseCcy', 'quoteCcy', 'maxMktSz', 'alias')} for t in _check(payload)]


RATE_MULT = {'candles': 2}  # /market/candles cho 40 lần/2 giây (gấp đôi mặc định): bảng giá gọi nến cho cả trang 25 dòng cùng lúc


def cached(state, key: str, ttl_ms: int, fetch: Callable[[Callable], object], now: int) -> tuple[object, int, bool]:
    """(dữ liệu, thời điểm lấy (ms), stale). Redis cache -> gọi OKX (nếu còn hạn mức) -> bản cũ (stale) -> 503. fetch(http) gọi và phân tích."""
    r, cfg = state.redis, state.cfg
    rk = f'mkt:okx:{key}'
    raw = r.get(rk)
    hit = json.loads(raw) if raw else None
    if hit and now - hit['at'] <= ttl_ms:
        return hit['data'], hit['at'], False
    http = getattr(state, 'okx_http', None) or okx_http_get
    kind = key.split(':', 1)[0]
    win = f'rl:okx:{kind}:{now // 2000}'
    n = r.incr(win)  # cửa sổ cố định 2 giây, riêng từng loại gọi: luồng giữ ấm ticker không còn ăn hạn mức của nến
    if n == 1:
        r.expire(win, 5)
    if n <= cfg.okx_rate_limit * RATE_MULT.get(kind, 1):
        try:
            data = fetch(http)
            r.set(rk, json.dumps({'at': now, 'data': data}), px=max(cfg.market_stale_ms, ttl_ms))
            return data, now, False
        except Exception as e:  # mạng, JSON, định dạng, mã lỗi OKX: đều coi là OKX không dùng được
            log.warning('OKX %s lỗi: %s', key, type(e).__name__)
    if hit and now - hit['at'] <= cfg.market_stale_ms:
        return hit['data'], hit['at'], True
    raise ApiError(503, 'dependency_unavailable', 'Không lấy được dữ liệu thị trường từ OKX.')


def book(state, inst_id: str, now: int):
    return cached(state, f'books:{inst_id}', state.cfg.market_cache_ms,
                  lambda http: parse_book(http(OKX_PATHS['books'], {'instId': inst_id, 'sz': 50})), now)


def trades(state, inst_id: str, now: int):
    return cached(state, f'trades:{inst_id}', state.cfg.market_cache_ms,
                  lambda http: parse_trades(http(OKX_PATHS['trades'], {'instId': inst_id, 'limit': 100})), now)


def tickers(state, itype: str, now: int, ttl_ms: int = TICKER_TTL_MS):
    """Cả loại hợp đồng trong một lần gọi. Trả ({instId: ticker}, at, stale)."""
    return cached(state, f'tickers:{itype}', ttl_ms, lambda http: parse_tickers(http(OKX_PATHS['tickers'], {'instType': itype})), now)


def marks(state, itype: str, now: int, ttl_ms: int = TICKER_TTL_MS):
    if itype == 'SPOT':
        return {}, now, False  # spot không có giá đánh dấu
    return cached(state, f'mark:{itype}', ttl_ms, lambda http: parse_mark(http(OKX_PATHS['mark'], {'instType': itype})), now)


_POOL = ThreadPoolExecutor(max_workers=8, thread_name_prefix='okx')


WARM_TTL_MS = 800  # luồng giữ ấm làm mới khi bản cũ hơn mức này


def request_ttl_ms(state) -> int:
    """Có luồng giữ ấm (okx_keepwarm_s > 0) thì yêu cầu người dùng chấp nhận bản tới 5 giây tuổi. Luồng làm mới mỗi giây nên bình thường
    giá chỉ 1 đến 2 giây tuổi; phần dư để một lần OKX trả lời chậm không bắt mọi người dùng cùng đứng chờ. Đặt lệnh không đi đường này."""
    return TICKER_TTL_MS * 5 if state.cfg.okx_keepwarm_s > 0 else TICKER_TTL_MS


def snapshots(state, types: set, now: int, marks_for: Optional[set] = None, ttl_ms: int = TICKER_TTL_MS) -> dict:
    """{loại: (tickers, marks, stale)}, None nếu ticker của loại đó lỗi (mark lỗi thì marks = {}). Mọi lời gọi OKX chạy SONG SONG: mỗi lời gọi chờ OKX
    khoảng 300 ms, nên năm lời gọi lần lượt mất ~1,5 giây còn song song chỉ ~0,3 giây. marks_for: các loại cần giá đánh dấu (mặc định mọi loại)."""
    want = types if marks_for is None else marks_for
    jobs = {}
    for it in types:
        jobs[it, 't'] = _POOL.submit(tickers, state, it, now, ttl_ms)
        if it in want:
            jobs[it, 'm'] = _POOL.submit(marks, state, it, now, ttl_ms)
    out = {}
    for it in types:
        try:
            tk, _, tst = jobs[it, 't'].result()
        except ApiError:
            out[it] = None
            continue
        try:
            mk = jobs[it, 'm'].result()[0] if (it, 'm') in jobs else {}
        except ApiError:
            mk = {}
        out[it] = (tk, mk, tst)
    return out


class Warmer:
    """cfg.okx_keepwarm_s > 0: khi có người đang xem danh sách hợp đồng, luồng nền làm mới ticker/mark của các loại đang được hỏi mỗi 1 giây (khoảng 5 lời gọi
    OKX mỗi giây, trong hạn mức okx_rate_limit dùng chung) để yêu cầu của người dùng, vốn chấp nhận bản tới 5 giây tuổi, luôn trúng cache thay vì chờ OKX.
    Không ai gọi trong chừng đó giây thì tự dừng."""

    def __init__(self, state):
        self.state, self.types, self.last, self.t, self.lock = state, set(), 0.0, None, threading.Lock()

    def touch(self, types: set) -> None:
        if self.state.cfg.okx_keepwarm_s <= 0 or not types:
            return
        with self.lock:
            self.types |= types
            self.last = time.monotonic()
            if self.t is None:
                self.t = threading.Thread(target=self._run, name='okx-warm', daemon=True)
                self.t.start()

    def _run(self) -> None:
        nxt = time.monotonic()
        while True:
            nxt = max(nxt + TICKER_TTL_MS / 1000, time.monotonic())  # chu kỳ 1 giây tính từ lúc bắt đầu, không cộng thêm thời gian chờ OKX
            time.sleep(max(0.0, nxt - time.monotonic()))
            with self.lock:
                if time.monotonic() - self.last >= self.state.cfg.okx_keepwarm_s:
                    self.t = None
                    return
                types = set(self.types)
            try:
                snapshots(self.state, types, int(time.time() * 1000), ttl_ms=WARM_TTL_MS)
            except Exception as e:  # noqa: BLE001 (luồng nền không được chết vì một lần lỗi)
                log.warning('OKX giữ ấm lỗi: %s', type(e).__name__)


def warmer(state) -> Warmer:
    if getattr(state, 'okx_warmer', None) is None:
        state.okx_warmer = Warmer(state)
    return state.okx_warmer


def candles(state, inst_id: str, timeframe: str, limit: int, before_ms: Optional[int], now: int):
    """Nến đã đóng. Không có `before`: /market/candles (tối đa 300 nến mới nhất). Có `before`: /market/history-candles trước mốc đó (tối đa 100)."""
    bar = OKX_BAR[timeframe]
    if before_ms is None:
        lim = min(limit + 1, 300)  # +1: nến đang chạy bị bỏ, nên xin dư một nến để đủ `limit` nến đã đóng
        return cached(state, f'candles:{inst_id}:{bar}:{lim}', CANDLE_TTL_MS if bar in ('1m', '5m', '15m') else SLOW_CANDLE_TTL_MS,
                      lambda http: parse_candles(http(OKX_PATHS['candles'], {'instId': inst_id, 'bar': bar, 'limit': lim})), now)
    lim = min(limit, 100)
    return cached(state, f'hcandles:{inst_id}:{bar}:{lim}:{before_ms}', 60_000,
                  lambda http: parse_candles(http(OKX_PATHS['history_candles'], {'instId': inst_id, 'bar': bar, 'limit': lim, 'after': before_ms})), now)


class OkxQuoteProvider:
    """PriceProvider cho hợp đồng price_source='okx': bid/ask từ ticker theo loại (một lời gọi cho cả loại, có cache). Dùng trong Chain sau Redis.
    okx_symbols(): tập symbol thuộc OKX (đọc DB, cache 60 giây). Hợp đồng ngoài tập này trả None (không đụng tới mạng)."""

    def __init__(self, state, okx_symbols: Callable[[], set]):
        self.state, self.okx_symbols = state, okx_symbols

    def get_quote(self, symbol: str) -> Optional[Quote]:
        if symbol not in self.okx_symbols():
            return None
        try:
            tk, _, stale = tickers(self.state, inst_type(symbol), int(time.time() * 1000))
        except ApiError:
            return None
        t = tk.get(symbol)
        if t is None:
            return None
        return Quote(Decimal(t['bid']), Decimal(t['ask']), t['ts'], stale)


def build_provider(state, engine):
    """Chuỗi nguồn giá giao dịch: Redis (gateway, gồm kịch bản mô phỏng) -> OKX công khai (ticker có cache, chỉ cho price_source='okx') -> nến DB."""
    from sqlalchemy import text

    from .prices import ChainPriceProvider, DbPriceProvider, RedisPriceProvider
    box = {'at': 0.0, 'set': set()}

    def okx_symbols() -> set:
        if time.time() - box['at'] > 60:
            with engine.connect() as c:
                box['set'] = {r[0] for r in c.execute(text("SELECT symbol FROM instruments WHERE price_source='okx' AND status='active'"))}
            box['at'] = time.time()
        return box['set']
    return ChainPriceProvider(RedisPriceProvider(state.redis), ChainPriceProvider(OkxQuoteProvider(state, okx_symbols), DbPriceProvider(engine)))
