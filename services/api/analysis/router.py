"""GET /v1/analysis/scenario: kịch bản có điều kiện của engine (contracts/openapi.yaml). Chỉ đọc nến ĐÃ ĐÓNG và ĐÃ CÓ (available_at <= bây giờ).
Không chạy nền, không cache: cùng dữ liệu cho cùng kết quả (input_hash). Mọi người dùng đã đăng nhập đều gọi được (dữ liệu thị trường chung)."""
from __future__ import annotations

import calendar
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from services.api.core.errors import ApiError
from services.api.core.rbac import Principal, get_db, get_principal
from services.engine.analysis import Bar, analyze
from services.engine.analysis.validate import TF_SECONDS

TF = Literal['1m', '5m', '15m', '1h', '4h', '1d']
MAX_BARS = 500  # số nến đóng gần nhất đưa vào engine
router = APIRouter(prefix='/v1')


@router.get('/analysis/scenario')
def scenario(symbol: str, timeframe: TF, as_of: Optional[int] = Query(None, ge=0), p: Principal = Depends(get_principal),
             db: Session = Depends(get_db)):
    inst = db.execute(text('SELECT id, tick_size, price_decimals FROM instruments WHERE symbol=:s'), {'s': symbol}).mappings().first()
    if inst is None:
        raise ApiError(404, 'instrument_not_found', 'Không có hợp đồng này.')
    tf = TF_SECONDS[timeframe]
    now = datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)
    sql = ('SELECT open_time, open, high, low, close, volume FROM candles WHERE instrument_id=:i AND timeframe=:t '
           'AND available_at <= :now AND open_time <= :closed')  # đã có dữ liệu và đã đóng (giờ mở + khung <= bây giờ)
    args = {'i': inst['id'], 't': timeframe, 'now': now, 'closed': now - timedelta(seconds=tf), 'n': MAX_BARS}
    if as_of is not None:
        sql += ' AND open_time <= :asof'
        args['asof'] = datetime.fromtimestamp(as_of, timezone.utc).replace(tzinfo=None)
    rows = db.execute(text(sql + ' ORDER BY open_time DESC LIMIT :n'), args).all()
    bars = [Bar(calendar.timegm(r[0].timetuple()), r[1], r[2], r[3], r[4], r[5]) for r in reversed(rows)]
    return analyze(bars, symbol=symbol, timeframe=timeframe, tick_size=inst['tick_size'], price_decimals=inst['price_decimals'],
                   now=calendar.timegm(now.timetuple()), as_of=as_of)
