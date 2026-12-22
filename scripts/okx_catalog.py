"""Sinh snapshot danh mục hợp đồng OKX từ API CÔNG KHAI (không khoá), KHÔNG gõ tay danh sách. Chạy lại để làm mới:

    python scripts/okx_catalog.py [--out services/collector/okx_catalog.json] [--top 100]

Nguồn: GET /api/v5/public/instruments?instType=SWAP và FUTURES, GET /api/v5/market/tickers?instType=SWAP.
Chọn:
- crypto vĩnh cửu: instCategory=1, state=live, thanh toán USDT (tuyến tính), xếp theo doanh số 24h = volCcy24h x last (USD), lấy --top mã đầu;
- hàng hoá: mọi hợp đồng vĩnh cửu instCategory=4, state=live (BZ, CL, NG, XAG, XAU, ...);
- cổ phiếu/ETF (equity): instCategory=3, live, USDT tuyến tính, xếp theo doanh số 24h, lấy --equity-top mã đầu; chỉ số (index): các mã trong INDEX_FAMILIES (OKX gộp chung instCategory=3, không có trường riêng để tách);
- kỳ hạn: FUTURES của họ BTC-USD và ETH-USD, alias this_month và quarter (OKX chỉ có kỳ hạn cho hai họ này; altcoin không có kỳ hạn).
Snapshot ghi tickSz, lotSz, minSz, maxMktSz, ctVal, ctValCcy, ctType, expTime đúng như API; seed đọc snapshot (offline, test cố định)."""
import argparse
import json
import sys
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from services.api.trading import okx_feed as f  # noqa: E402

INDEX_FAMILIES = ('US100', 'US500', 'JP225', 'KR200')  # chỉ số trong instCategory=3 (liệt kê tay vì API không phân biệt)
DATED_FAMILIES = ('BTC-USD', 'ETH-USD')
DATED_ALIASES = ('this_month', 'quarter')


def _row(t: dict, cat: str, turnover=None) -> dict:
    return {'symbol': t['instId'], 'inst_type': t['instType'], 'category': cat, 'family': t.get('instFamily') or t.get('uly'), 'ct_val': t['ctVal'],
            'ct_val_ccy': t['ctValCcy'], 'ct_type': t['ctType'], 'tick_size': t['tickSz'], 'lot_size': t['lotSz'], 'min_size': t['minSz'],
            'max_mkt_size': t.get('maxMktSz'), 'settle_ccy': t['settleCcy'], 'exp_time_ms': int(t['expTime']) if t.get('expTime') else None,
            'turnover_24h_usd': None if turnover is None else format(turnover.quantize(Decimal('1')), 'f')}


def build(top: int, equity_top: int = 60, http=f.okx_http_get) -> dict:
    raw_swap = http(f.OKX_PATHS['instruments'], {'instType': 'SWAP'})
    swaps = f.parse_instruments(raw_swap)
    lever = {t['instId']: t.get('lever') for t in raw_swap['data']}  # đòn bẩy tối đa OKX theo mã (3x đến 100x); parse_instruments không giữ trường này
    tick = f.parse_tickers(http(f.OKX_PATHS['tickers'], {'instType': 'SWAP'}))
    live = [t for t in swaps if t['state'] == 'live' and t['settleCcy'] == 'USDT' and t['ctType'] == 'linear']
    crypto = []
    for t in live:
        if t['instCategory'] == '1' and t['instId'] in tick and tick[t['instId']]['vol24h']:
            crypto.append((Decimal(tick[t['instId']]['vol24h']) * Decimal(tick[t['instId']]['last']), t))
    crypto.sort(key=lambda x: (-x[0], x[1]['instId']))
    out = [_row(t, 'crypto', v) for v, t in crypto[:top]]
    out += [_row(t, 'commodity', Decimal(tick[t['instId']]['vol24h'] or 0) * Decimal(tick[t['instId']]['last']) if t['instId'] in tick else None)
            for t in sorted(live, key=lambda t: t['instId']) if t['instCategory'] == '4']
    stocks = []
    for t in live:
        if t['instCategory'] == '3' and t['instId'] in tick and tick[t['instId']]['vol24h']:
            stocks.append((Decimal(tick[t['instId']]['vol24h']) * Decimal(tick[t['instId']]['last']), t))
    stocks.sort(key=lambda x: (-x[0], x[1]['instId']))
    out += [_row(t, 'index', v) for v, t in sorted(stocks, key=lambda x: x[1]['instId']) if t['ctValCcy'] in INDEX_FAMILIES]
    out += [_row(t, 'equity', v) for v, t in [x for x in stocks if x[1]['ctValCcy'] not in INDEX_FAMILIES][:equity_top]]
    raw = http(f.OKX_PATHS['instruments'], {'instType': 'FUTURES'})['data']
    lever |= {t['instId']: t.get('lever') for t in raw}
    for t in sorted(raw, key=lambda t: t['instId']):
        if t['state'] == 'live' and t['instFamily'] in DATED_FAMILIES and t['alias'] in DATED_ALIASES and t['ctType'] == 'inverse':
            out.append(_row(t, 'dated'))
    for r in out:
        r['lever'] = lever.get(r['symbol'])
    return {'generated_at': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'sources': ['/api/v5/public/instruments?instType=SWAP', '/api/v5/public/instruments?instType=FUTURES', '/api/v5/market/tickers?instType=SWAP'],
            'rule': f'crypto: instCategory=1, live, USDT linear, top {top} theo volCcy24h*last; commodity: instCategory=4, live; equity: instCategory=3 top {equity_top} theo doanh số; index: {INDEX_FAMILIES}; dated: FUTURES {DATED_FAMILIES} alias {DATED_ALIASES}',
            'instruments': out}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(ROOT / 'services' / 'collector' / 'okx_catalog.json'))
    ap.add_argument('--top', type=int, default=100)
    ap.add_argument('--equity-top', type=int, default=60)
    a = ap.parse_args()
    snap = build(a.top, a.equity_top)
    Path(a.out).write_text(json.dumps(snap, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    c = {k: sum(1 for i in snap['instruments'] if i['category'] == k) for k in ('crypto', 'commodity', 'equity', 'index', 'dated')}
    print(f'wrote {a.out}: {c}')


if __name__ == '__main__':
    main()
