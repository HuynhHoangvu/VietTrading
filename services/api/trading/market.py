"""Sổ lệnh (order book) và lịch sử khớp (trade tape) cho GET /v1/market/orderbook và /market/trades.

- Hợp đồng price_source='okx': lấy từ API CÔNG KHAI của OKX (GET /api/v5/market/books, /market/trades), chỉ đọc, không khoá API.
  Có cache ngắn trong Redis (market_cache_ms) và giới hạn tần suất gọi OKX (okx_rate_limit mỗi 2 giây, toàn tiến trình API).
  OKX lỗi hoặc bị giới hạn: còn bản cache cũ dưới market_stale_ms thì trả bản đó với stale=true; không còn thì 503 dependency_unavailable.
  KHÔNG BAO GIỜ bịa số cho hợp đồng OKX. instId OKX = symbol (cùng quy ước với gateway/okx.go).
- Hợp đồng price_source='sim': sinh TẤT ĐỊNH quanh bid/ask của nguồn giá (kịch bản gateway): cùng (symbol, bid, ask, giây) cho cùng kết quả. simulated=true.
- price_source='okx_basis' (vàng kỳ hạn): sổ lệnh và lệnh khớp là của mã gốc OKX (source_symbol, vd XAU-USDT-SWAP), GIÁ nhân hệ số basis theo ngày
  (services/collector/basis.py, cùng công thức với gateway Go), khối lượng giữ nguyên. Không bịa độ sâu. simulated=false, source='okx_basis'.
- price_source='mexc': chưa có nguồn sổ lệnh, trả 503 (không bịa).
Toàn bộ chỉ ĐỌC dữ liệu công khai; không có đường code nào gửi lệnh ra sàn ngoài (whitelist OKX_PATHS).
"""
from __future__ import annotations

import hashlib
import logging
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_EVEN, Decimal

from services.api.core.errors import ApiError
from services.collector import basis

from . import okx_feed
from . import service as svc
from .okx_feed import OKX_PATHS, okx_http_get  # noqa: F401
from .prices import Quote, now_ms

log = logging.getLogger('market')
# OKX_PATHS, okx_http_get: xem okx_feed (re-export để test và nơi khác dùng chung)


def _h(*parts) -> int:
    return int.from_bytes(hashlib.sha256('|'.join(map(str, parts)).encode()).digest()[:8], 'big')


def _top(tick: Decimal, bid: Decimal, ask: Decimal) -> tuple[Decimal, Decimal]:
    bb = (bid / tick).to_integral_value(ROUND_FLOOR) * tick
    ba = (ask / tick).to_integral_value(ROUND_CEILING) * tick
    return bb, (ba if ba > bb else bb + tick)


def sim_book(symbol: str, tick: Decimal, qty_step: Decimal, bid: Decimal, ask: Decimal, bucket: int, depth: int) -> tuple[list, list]:
    """Mức giá cách nhau `step` = max(1 tick, ~0,5 bp giá); mức sâu hơn có size lớn hơn. size 1.00-19.99 lot x (1 + 0,1*k), bước qty_step.
    bucket = giây Unix: đổi mỗi giây nên size nhấp nháy nhẹ như sổ thật, nhưng cùng giây thì giống hệt."""
    mid = (bid + ask) / 2
    step = tick * max(1, int((mid * Decimal('0.00005') / tick).to_integral_value(ROUND_HALF_EVEN)))
    bb, ba = _top(tick, bid, ask)

    def size(side: str, k: int) -> Decimal:
        raw = Decimal(100 + _h(symbol, side, k, bucket) % 1900) / 100 * (10 + k) / 10
        return max(qty_step, (raw / qty_step).to_integral_value(ROUND_FLOOR) * qty_step)
    bids = [(bb - k * step, size('b', k)) for k in range(depth) if bb - k * step > 0]
    asks = [(ba + k * step, size('a', k)) for k in range(depth)]
    return bids, asks


def sim_trades(symbol: str, tick: Decimal, qty_step: Decimal, bid: Decimal, ask: Decimal, now: int, limit: int) -> list[dict]:
    """Mỗi giây có 0-2 lệnh khớp (băm theo symbol và giây). Mua khớp tại ask trở lên, bán khớp tại bid trở xuống (0-2 tick), nên nhất quán với sổ lệnh."""
    bb, ba = _top(tick, bid, ask)
    out: list[dict] = []
    for s in range(now // 1000, now // 1000 - 2000, -1):
        slot = []
        for j in range(_h(symbol, 'n', s) % 3):
            t = s * 1000 + _h(symbol, 't', s, j) % 1000
            if t > now:
                continue
            h = _h(symbol, 'p', s, j)
            side = 'buy' if h % 2 else 'sell'
            off = (h // 2 % 3) * tick
            px = ba + off if side == 'buy' else max(tick, bb - off)
            sz = max(qty_step, (Decimal(1 + h // 8 % 500) / 100 / qty_step).to_integral_value(ROUND_FLOOR) * qty_step)
            slot.append({'time': t, 'price': svc.fmt(px), 'size': svc.fmt(sz), 'side': side})
        out += sorted(slot, key=lambda x: -x['time'])
        if len(out) >= limit:
            break
    return out[:limit]


def _ins(db, symbol: str):
    from sqlalchemy import text
    r = db.execute(text('SELECT symbol, price_source, tick_size, qty_step, source_symbol FROM instruments WHERE symbol=:s'), {'s': symbol}).mappings().first()
    if not r:
        raise ApiError(404, 'instrument_not_found', 'Không có hợp đồng này.')
    return r


def _sim_quote(provider, symbol: str) -> Quote:
    q = provider.get_quote(symbol)
    if q is None or q.bid <= 0 or q.ask < q.bid:
        raise ApiError(503, 'dependency_unavailable', 'Chưa có giá kịch bản cho hợp đồng mô phỏng này.')
    return q


def price_status(q, now: int, delayed: bool = False) -> str:
    """LIVE | DELAYED | STALE | DISCONNECTED | MARKET_CLOSED. Không có giá = DISCONNECTED; nguồn trễ tự khai MARKET_CLOSED/DISCONNECTED qua q.status."""
    if q is None:
        return 'DISCONNECTED'
    if q.status in ('MARKET_CLOSED', 'DISCONNECTED'):
        return q.status
    if not svc.is_fresh(q, now):
        return 'STALE'
    return 'DELAYED' if delayed else 'LIVE'


def _bx(symbol: str, price, now: int) -> str:
    """Giá của mã gốc OKX -> giá hợp đồng basis `symbol` tại thời điểm `now` (mili giây, ngày UTC)."""
    from datetime import datetime, timezone
    return basis.scale_price(symbol, price, datetime.fromtimestamp(now / 1000, timezone.utc))


def _no_source(ins):
    raise ApiError(503, 'dependency_unavailable', f"Chưa có nguồn sổ lệnh cho price_source={ins['price_source']}.")


def orderbook(state, db, provider, symbol: str, depth: int, band_bps: int, now: int | None = None) -> dict:
    now = now_ms() if now is None else now
    ins = _ins(db, symbol)
    tick, src = ins['tick_size'], ins['price_source']
    if src in ('okx', 'okx_basis'):
        data, at, stale = okx_feed.book(state, ins['source_symbol'] if src == 'okx_basis' else symbol, now)
        bids, asks = data['bids'][:depth], data['asks'][:depth]
        if src == 'okx_basis':
            bids, asks = [[_bx(symbol, p, now), sz] + list(rest) for p, sz, *rest in bids], [[_bx(symbol, p, now), sz] + list(rest) for p, sz, *rest in asks]
        ts = data['ts']
        stale = stale or now - ts > 15000
        mark = svc.mark_price(tick, Quote(Decimal(bids[0][0]), Decimal(asks[0][0]), ts)) if bids and asks else None
        out = {'bids': [{'price': p, 'size': s} for p, s in bids], 'asks': [{'price': p, 'size': s} for p, s in asks]}
    elif src == 'yahoo':  # nguồn trễ không có sổ lệnh: trả rỗng (không bịa độ sâu), giá đánh dấu = last
        q = _sim_quote(provider, symbol)
        ts, stale, mark = q.ts_ms, not svc.is_fresh(q, now), svc.mark_price(tick, q)
        out = {'bids': [], 'asks': []}
    elif src == 'sim':
        q = _sim_quote(provider, symbol)
        bb, aa = sim_book(symbol, tick, ins['qty_step'], q.bid, q.ask, now // 1000, depth)
        ts, stale = now // 1000 * 1000, not svc.is_fresh(q, now)
        mark = svc.mark_price(tick, q)
        out = {'bids': [{'price': svc.fmt(p), 'size': svc.fmt(s)} for p, s in bb], 'asks': [{'price': svc.fmt(p), 'size': svc.fmt(s)} for p, s in aa]}
    else:
        _no_source(ins)
    res = {'symbol': symbol, 'source': src, 'simulated': src == 'sim', 'ts': ts, 'stale': stale, **out, 'mark_price': None, 'price_band_min': None, 'price_band_max': None}
    if mark is not None:
        lo, hi = svc.price_band(tick, mark, band_bps)
        res.update(mark_price=svc.fmt(mark), price_band_min=svc.fmt(lo), price_band_max=svc.fmt(hi))
    return res


def trades(state, db, provider, symbol: str, limit: int, now: int | None = None) -> dict:
    now = now_ms() if now is None else now
    ins = _ins(db, symbol)
    src = ins['price_source']
    if src in ('okx', 'okx_basis'):
        data, _, stale = okx_feed.trades(state, ins['source_symbol'] if src == 'okx_basis' else symbol, now)
        items = data[:limit]
        if src == 'okx_basis':
            items = [{**t, 'price': _bx(symbol, t['price'], t.get('time') or now)} for t in items]
    elif src == 'yahoo':  # không có lệnh khớp thật
        items, stale = [], not svc.is_fresh(_sim_quote(provider, symbol), now)
    elif src == 'sim':
        q = _sim_quote(provider, symbol)
        items, stale = sim_trades(symbol, ins['tick_size'], ins['qty_step'], q.bid, q.ask, now, limit), not svc.is_fresh(q, now)
    else:
        _no_source(ins)
    return {'symbol': symbol, 'source': src, 'simulated': src == 'sim', 'stale': stale, 'items': items}


def _pct(last: str, open_: str | None) -> str | None:
    if not open_ or Decimal(open_) == 0:
        return None
    return format(((Decimal(last) - Decimal(open_)) / Decimal(open_) * 100).quantize(Decimal('0.01'), ROUND_HALF_EVEN), 'f')


def _contracts(vol, r):
    """Khối lượng đồng cơ sở -> số hợp đồng của ta (giao diện nhân lại với contract_size và giá để ra doanh số)."""
    return None if vol is None else svc.hum(Decimal(vol) / Decimal(r['contract_size']))


def instrument_quotes(state, rows, provider, now: int) -> dict:
    """Giá cho danh sách hợp đồng: {symbol: {price, bid, ask, change_24h(%), high_24h, low_24h, volume_24h, exchange_mark_price, price_ts, price_stale, quote}}.
    OKX: mỗi loại (SWAP/FUTURES/SPOT) MỘT lời gọi ticker + MỘT lời gọi mark-price cho cả danh sách (có cache). OKX lỗi và không còn cache: giá = None,
    price_stale = True (không bịa). Mô phỏng: lấy bid/ask của nguồn giá kịch bản (price = trung điểm), không có 24h."""
    out = {}
    okx_types = {okx_feed.inst_type(r['symbol']) for r in rows if r['price_source'] == 'okx'}
    basis_rows = any(r['price_source'] == 'okx_basis' for r in rows)  # mã basis lấy thống kê 24h từ ticker SWAP của mã gốc
    snaps = okx_feed.snapshots(state, okx_types | ({'SWAP'} if basis_rows else set()), now, marks_for=okx_types, ttl_ms=okx_feed.request_ttl_ms(state))
    okx_feed.warmer(state).touch(okx_types | ({'SWAP'} if basis_rows else set()))
    prim = getattr(provider, 'primary', provider)  # chỉ nguồn chính (Redis): không truy vấn DB cho từng mã
    rest = [r['symbol'] for r in rows if r['price_source'] != 'okx']
    quotes = prim.get_quotes(rest) if hasattr(prim, 'get_quotes') else {s: prim.get_quote(s) for s in rest}  # một lệnh MGET cho cả lô
    for r in rows:
        sym = r['symbol']
        empty = {'price': None, 'bid': None, 'ask': None, 'change_24h': None, 'high_24h': None, 'low_24h': None, 'volume_24h': None,
                 'exchange_mark_price': None, 'price_ts': None, 'price_stale': True, 'price_status': 'DISCONNECTED', 'quote': None}
        if r['price_source'] == 'okx':
            snap = snaps[okx_feed.inst_type(sym)]
            t = snap[0].get(sym) if snap else None
            if t is None:
                out[sym] = empty
                continue
            q = Quote(Decimal(t['bid']), Decimal(t['ask']), t['ts'], snap[2])
            out[sym] = {'price': t['last'], 'bid': t['bid'], 'ask': t['ask'], 'change_24h': _pct(t['last'], t['open24h']), 'high_24h': t['high24h'],
                        'low_24h': t['low24h'], 'volume_24h': _contracts(t['vol24h'], r), 'exchange_mark_price': (snap[1].get(sym) or {}).get('mark'),
                        'price_ts': t['ts'], 'price_stale': not svc.is_fresh(q, now), 'price_status': price_status(q, now), 'quote': q}
        else:
            q = quotes[sym]
            if q is None:
                out[sym] = empty
                continue
            out[sym] = {**empty, 'price': svc.fmt((q.bid + q.ask) / 2), 'bid': svc.fmt(q.bid), 'ask': svc.fmt(q.ask), 'price_ts': q.ts_ms,
                        'price_stale': not svc.is_fresh(q, now), 'price_status': price_status(q, now), 'quote': q}
            if r['price_source'] == 'yahoo':  # Yahoo không có bid/ask: bid = ask = last ở tầng khớp lệnh, nhưng KHÔNG công bố ra ngoài như một spread
                out[sym].update(bid=None, ask=None, price_status=price_status(q, now, delayed=True))
            if r['price_source'] == 'okx_basis':  # giá lấy từ gateway (cùng giá giao dịch); thống kê 24h lấy từ mã gốc OKX rồi nhân basis, khối lượng giữ nguyên, lỗi thì bỏ trống (không bịa)
                t = snaps['SWAP'][0].get(r['source_symbol']) if snaps['SWAP'] else None
                if t is not None:
                    out[sym].update(change_24h=_pct(t['last'], t['open24h']), volume_24h=_contracts(t['vol24h'], r),
                                    **{k: (_bx(sym, t[src], now) if t[src] else None) for k, src in (('high_24h', 'high24h'), ('low_24h', 'low24h'))})
    return out
