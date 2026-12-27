"""Route /v1: instruments, candles, orders, positions. Cài đúng contracts/openapi.yaml."""
from __future__ import annotations

import calendar
import hashlib
import json
import time
from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from services.api.core.errors import ApiError
from services.api.core.idempotency import IdempotentRoute
from services.api.core.rbac import Principal, assert_user_in_scope, get_db, get_principal

from . import demo, market, okx_feed, sentiment
from . import service as svc

QTY = r'^[0-9]{1,12}(\.[0-9]{1,8})?$'
PRICE = r'^[0-9]{1,14}(\.[0-9]{1,10})?$'
TF = Literal['1m', '5m', '15m', '1h', '4h', '1d']

router = APIRouter(prefix='/v1')
idem = APIRouter(route_class=IdempotentRoute)  # chỉ các lệnh ghi cần Idempotency-Key


class OrderIn(BaseModel):
    account_id: int = Field(ge=1)
    symbol: str = Field(min_length=1, max_length=32)
    side: Literal['buy', 'sell']
    type: Literal['market', 'limit', 'stop']
    qty: str = Field(pattern=QTY)
    price: Optional[str] = Field(None, pattern=PRICE)
    sl: Optional[str] = Field(None, pattern=PRICE)
    tp: Optional[str] = Field(None, pattern=PRICE)
    signal_id: Optional[int] = Field(None, ge=1)


def provider_of(request: Request):
    """app.state.price_provider (test/worker gán sẵn); mặc định Redis rồi dự phòng nến DB."""
    st = request.app.state
    if getattr(st, 'price_provider', None) is None:
        st.price_provider = okx_feed.build_provider(st, st.engine)
    return st.price_provider


def _account_scope(db: Session, p: Principal, account_id: int) -> int:
    row = db.execute(text('SELECT user_id FROM trading_accounts WHERE id=:i'), {'i': account_id}).first()
    if not row:
        raise ApiError(404, 'not_found', 'Không có tài khoản giao dịch.')
    assert_user_in_scope(db, p, row[0])
    return row[0]


class AccountIn(BaseModel):
    account_id: int = Field(ge=1)


CATEGORIES = ('major', 'alt', 'commodity', 'equity', 'index', 'fx', 'dated')


def category_of(r) -> str:
    """dated: có ngày đáo hạn; equity: cổ phiếu/ETF; index: chỉ số; fx: ngoại hối (giá mô phỏng); commodity: kim loại, năng lượng, nông sản; major: crypto cơ sở BTC hoặc ETH; còn lại alt (altcoin)."""
    if r['expiry_date'] is not None:
        return 'dated'
    if r['grp'] in ('equity', 'index', 'fx'):
        return r['grp']
    if r['grp'] != 'crypto':
        return 'commodity'
    return 'major' if (r['underlying'] or r['symbol']).split('-')[0] in ('BTC', 'ETH') else 'alt'


def catalog_rows(request: Request, db: Session) -> list:
    """Bảng instruments (thông số hợp đồng ít đổi). cfg.catalog_cache_s > 0: giữ trong bộ nhớ ngần ấy giây; nơi ghi bảng này xoá `catalog_rows`."""
    st, ttl = request.app.state, request.app.state.cfg.catalog_cache_s
    c = getattr(st, 'catalog_rows', None)
    if ttl > 0 and c and time.monotonic() - c[0] < ttl:
        return c[1]
    rows = [dict(r) for r in db.execute(text("SELECT * FROM instruments WHERE status <> 'delisted' ORDER BY id")).mappings().all()]
    st.catalog_rows = (time.monotonic(), rows) if ttl > 0 else None
    return rows


@router.get('/instruments')
def instruments(request: Request, response: Response, category: Optional[Literal['major', 'alt', 'commodity', 'equity', 'index', 'fx', 'dated']] = None,
                q: Optional[str] = Query(None, max_length=32), limit: Optional[int] = Query(None, ge=1, le=500), offset: int = Query(0, ge=0),
                p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    """Không tham số: toàn bộ danh mục (tương thích cũ). category lọc theo nhóm, q tìm không phân biệt hoa thường theo symbol/name/underlying,
    limit+offset phân trang; tổng số dòng sau lọc nằm ở header X-Total-Count."""
    rows = catalog_rows(request, db)
    if category:
        rows = [r for r in rows if category_of(r) == category]
    if q:
        k = q.strip().lower()
        rows = [r for r in rows if k in f"{r['symbol']} {r['name']} {r['underlying'] or ''}".lower()]
    response.headers['X-Total-Count'] = str(len(rows))
    rows = rows[offset:offset + limit] if limit else rows[offset:]
    keys = ('contract_size', 'tick_size', 'qty_step', 'min_qty', 'max_qty', 'margin_rate', 'maintenance_rate', 'commission_per_lot')
    def hours(v):  # cột JSON: pymysql trả chuỗi
        return json.loads(v) if isinstance(v, (str, bytes)) else v
    prov, now, band, out = provider_of(request), svc._now_ms(), request.app.state.cfg.price_band_bps, []
    today = datetime.fromtimestamp(now / 1000, timezone.utc).date()
    quotes = market.instrument_quotes(request.app.state, rows, prov, now)
    for r in rows:
        px = quotes[r['symbol']]
        mark = svc.mark_price(r['tick_size'], px['quote']) if px['quote'] is not None and svc.is_fresh(px['quote'], now) else None
        lo, hi = svc.price_band(r['tick_size'], mark, band) if mark is not None else (None, None)
        out.append({'id': r['id'], 'category': category_of(r), 'symbol': r['symbol'], 'name': r['name'], 'grp': r['grp'], 'quote_currency': r['quote_currency'],
                    'price_decimals': r['price_decimals'], 'status': 'delisted' if r['status'] == 'active' and r['expiry_date'] and r['expiry_date'] < today else r['status'],  # quá ngày đáo hạn: lệnh bị từ chối (service._inactive_reason), bảng giá chỉ cho xem
                    'price_source': r['price_source'],
                    'underlying': r['underlying'] or r['symbol'], 'kind': r['kind'],
                    'is_simulated': r['price_source'] == 'sim', 'expiry_date': r['expiry_date'].isoformat() if r.get('expiry_date') else None,
                    'trading_hours': hours(r['trading_hours']), **{k: svc.fmt(r[k]) for k in keys},
                    **{k: v for k, v in px.items() if k != 'quote'},
                    'mark_price': None if mark is None else svc.fmt(mark), 'price_band_min': None if lo is None else svc.fmt(lo),
                    'price_band_max': None if hi is None else svc.fmt(hi)})
    # ETag + no-cache: trình duyệt luôn hỏi lại, nội dung không đổi thì nhận 304 (giá đổi mỗi giây nên chủ yếu lợi khi lọc theo mã/nhóm ít biến động)
    body = json.dumps(jsonable_encoder(out), ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    etag = 'W/"' + hashlib.md5(body).hexdigest() + '"'  # noqa: S324 (băm nhận dạng nội dung, không phải bảo mật)
    headers = {'ETag': etag, 'Cache-Control': 'private, no-cache', 'X-Total-Count': response.headers['X-Total-Count']}
    if request.headers.get('if-none-match') == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=body, media_type='application/json', headers=headers)


@router.get('/market/orderbook')
def orderbook(request: Request, symbol: str, depth: int = Query(10, ge=1, le=50), p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return market.orderbook(request.app.state, db, provider_of(request), symbol, depth, request.app.state.cfg.price_band_bps)


@router.get('/market/sentiment')
def market_sentiment(request: Request, p: Principal = Depends(get_principal)):
    return sentiment.get(request.app.state, svc._now_ms())


@router.get('/market/trades')
def market_trades(request: Request, symbol: str, limit: int = Query(50, ge=1, le=100), p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return market.trades(request.app.state, db, provider_of(request), symbol, limit)


@router.get('/candles')
def candles(request: Request, response: Response, symbol: str, timeframe: TF, before: Optional[datetime] = None, limit: int = Query(300, ge=1, le=1000),
            p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    ins = db.execute(text('SELECT id, price_source FROM instruments WHERE symbol=:s'), {'s': symbol}).first()
    if ins is None:
        raise ApiError(404, 'instrument_not_found', 'Không có hợp đồng này.')
    iid = ins[0]
    if ins[1] == 'okx':  # nến thật từ OKX công khai qua cache; chỉ nến đã đóng. Header X-Data-Stale: true khi phải dùng bản cũ (OKX lỗi)
        b = None if before is None else int((before if before.tzinfo else before.replace(tzinfo=timezone.utc)).timestamp() * 1000)
        rows, _, stale = okx_feed.candles(request.app.state, symbol, timeframe, limit, b, svc._now_ms())
        response.headers['X-Data-Stale'] = 'true' if stale else 'false'
        return [{'time': r[0], 'open': r[1], 'high': r[2], 'low': r[3], 'close': r[4], 'volume': r[5]} for r in rows][-limit:]
    cond, args = '', {'i': iid, 't': timeframe, 'n': limit}
    if before is not None:
        cond, args['b'] = 'AND open_time < :b', (before.astimezone(timezone.utc) if before.tzinfo else before).replace(tzinfo=None)
    rows = db.execute(text(f'SELECT open_time, open, high, low, close, volume FROM candles WHERE instrument_id=:i AND timeframe=:t {cond} '
                           'ORDER BY open_time DESC LIMIT :n'), args).all()
    return [{'time': calendar.timegm(r[0].timetuple()), 'open': svc.fmt(r[1]), 'high': svc.fmt(r[2]), 'low': svc.fmt(r[3]),
             'close': svc.fmt(r[4]), 'volume': svc.fmt(r[5])} for r in reversed(rows)]


@router.get('/orders')
def orders(account_id: int = Query(ge=1), page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
           p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    _account_scope(db, p, account_id)
    total = db.execute(text('SELECT COUNT(*) FROM orders WHERE account_id=:a'), {'a': account_id}).scalar_one()
    rows = db.execute(text('SELECT o.*, i.symbol FROM orders o JOIN instruments i ON i.id=o.instrument_id WHERE o.account_id=:a '
                           'ORDER BY o.id DESC LIMIT :n OFFSET :o'), {'a': account_id, 'n': page_size, 'o': (page - 1) * page_size}).mappings().all()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [svc.order_out(r, r['symbol']) for r in rows]}


@router.get('/positions')
def positions(request: Request, account_id: int = Query(ge=1), status: Optional[Literal['open', 'closed']] = None,
              p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    _account_scope(db, p, account_id)
    sql = ('SELECT p.*, i.symbol, i.contract_size, i.quote_currency FROM positions p JOIN instruments i ON i.id=p.instrument_id WHERE p.account_id=:a'
           + (' AND p.status=:s' if status else '') + ' ORDER BY p.id DESC')
    prov, now, out = provider_of(request), svc._now_ms(), []
    for r in db.execute(text(sql), {'a': account_id, 's': status}).mappings():
        r, mark, upnl = dict(r), None, None
        if r['status'] == 'open':
            q = svc.fresh_quote(prov, r['symbol'], now)
            k = svc.usd_factor(prov, r['quote_currency'], now) if q is not None else None
            if k is not None:
                mark = svc.close_price(r['side'], q)
                upnl = svc.fpnl.gross_pnl(r['side'], r['entry_price'], mark, r['qty'], r['contract_size']) * k
        out.append(svc.position_out(r, mark, upnl))
    return out


@idem.post('/orders', status_code=201)
def place_order(body: OrderIn, request: Request, idempotency_key: str = Header(alias='Idempotency-Key'),
                p: Principal = Depends(get_principal)):
    return svc.place_order(request.app.state.engine, provider_of(request), p.role, p.id, body.model_dump(), idempotency_key,
                           band_bps=request.app.state.cfg.price_band_bps)


@idem.post('/orders/{order_id}/cancel')
def cancel_order(order_id: int, request: Request, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    row = db.execute(text('SELECT account_id FROM orders WHERE id=:i'), {'i': order_id}).first()
    if not row:
        raise ApiError(404, 'order_not_found', 'Không có lệnh này.')
    owner = _account_scope(db, p, row[0])  # 403 forbidden_scope nếu ngoài phạm vi
    svc.authorize(p.role, p.id, owner)
    return svc.cancel_order(request.app.state.engine, p.role, p.id, order_id, row[0])


@router.get('/demo/fund-status')
def fund_status(request: Request, account_id: int = Query(ge=1), p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    _account_scope(db, p, account_id)
    acct = db.execute(text('SELECT id, mode FROM trading_accounts WHERE id=:i'), {'i': account_id}).mappings().one()
    if acct['mode'] != 'demo':
        raise ApiError(403, 'forbidden_scope', 'Chỉ tài khoản demo.')
    return demo.fund_status(db, request.app.state.cfg, acct)


@router.post('/demo/open-account')
def open_demo_account(request: Request, p: Principal = Depends(get_principal)):
    if p.role != 'client':
        raise ApiError(403, 'forbidden_role', 'Chỉ khách hàng mới có tài khoản demo.')
    return demo.open_demo_account(request.app.state.engine, p.id)


@idem.post('/demo/fund-account')
def fund_account(body: AccountIn, request: Request, idempotency_key: str = Header(alias='Idempotency-Key'), p: Principal = Depends(get_principal),
                 db: Session = Depends(get_db)):
    _account_scope(db, p, body.account_id)
    return demo.fund_account(request.app.state.engine, request.app.state.cfg, p.role, p.id, body.account_id, idempotency_key)


@idem.post('/demo/reset-account')
def reset_account(body: AccountIn, request: Request, idempotency_key: str = Header(alias='Idempotency-Key'), p: Principal = Depends(get_principal),
                  db: Session = Depends(get_db)):
    _account_scope(db, p, body.account_id)
    return demo.reset_account(request.app.state.engine, request.app.state.cfg, p.role, p.id, body.account_id, idempotency_key)


@idem.post('/positions/{position_id}/close')
def close_position(position_id: int, request: Request, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    row = db.execute(text('SELECT account_id FROM positions WHERE id=:i'), {'i': position_id}).first()
    if not row:
        raise ApiError(404, 'not_found', 'Không có vị thế.')
    owner = _account_scope(db, p, row[0])  # 403 forbidden_scope nếu không thuộc phạm vi nhìn thấy
    svc.authorize(p.role, p.id, owner, risk_ok=True)  # risk được đóng cưỡng bức
    return svc.close_position(request.app.state.engine, provider_of(request), p.role, p.id, position_id, row[0])


router.include_router(idem)
