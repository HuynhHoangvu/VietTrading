"""GET /v1/signals: tín hiệu và kết quả theo dõi (contracts/openapi.yaml). Dữ liệu chung, mọi người dùng đã đăng nhập đều đọc được; chỉ đọc."""
import json

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, get_principal

router = APIRouter(prefix='/v1')
STATUSES = ('open', 'tp', 'sl', 'expired')


def _item(r) -> dict:
    out = {'id': r['id'], 'symbol': r['symbol'], 'strategy': r['strategy'], 'version': r['version'], 'timeframe': r['timeframe'],
           'side': r['side'], 'signal_time': r['signal_time'].isoformat() + 'Z', 'entry': str(r['entry']), 'sl': str(r['sl']),
           'tp': str(r['tp']), 'status': r['status']}  # DB lưu UTC; DECIMAL -> chuỗi thập phân
    if r['flags'] is not None:
        out['flags'] = r['flags'] if isinstance(r['flags'], dict) else json.loads(r["flags"])
    if r['pnl_pct'] is not None:
        out['pnl_pct'] = str(r['pnl_pct'])
    return out


@router.get('/signals')
def list_signals(status: str | None = Query(None), page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
                 p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if status is not None and status not in STATUSES:
        raise ApiError(422, 'validation_error', f'status phải là một trong {", ".join(STATUSES)}.')
    where, args = ('WHERE s.status = :st', {'st': status}) if status else ('', {})
    total = db.execute(text(f'SELECT COUNT(*) FROM signals s {where}'), args).scalar_one()
    rows = db.execute(text(
        'SELECT s.id, i.symbol, s.strategy, s.version, s.timeframe, s.side, s.signal_time, s.entry, s.sl, s.tp, s.flags, s.status, s.pnl_pct '
        f'FROM signals s JOIN instruments i ON i.id = s.instrument_id {where} ORDER BY s.signal_time DESC, s.id DESC LIMIT :n OFFSET :o'),
        {**args, 'n': page_size, 'o': (page - 1) * page_size}).mappings().all()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [_item(r) for r in rows]}
