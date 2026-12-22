"""GET /v1/signals (phân trang, lọc, quyền) và POST /orders với signal_id. MySQL 8.4 + Redis thật (Docker).
Tín hiệu được chèn thẳng vào bảng signals: nền tảng không còn bộ nạp tín hiệu từ bot bên ngoài."""
from decimal import Decimal as D

import pytest
from sqlalchemy import text

from test_api_trading_env import (api, bearer, check, fund, infra, make_client, order, q, tw, world)  # noqa: F401

# (coin, side, status, phút lệch từ 00:00): ADA là tín hiệu mới nhất, đang mở, bán
SIGNALS = [
    ('ETH', 'buy', 'sl', 0), ('SOL', 'sell', 'sl', 60), ('LINK', 'buy', 'tp', 120),
    ('AVAX', 'sell', 'tp', 180), ('DOGE', 'buy', 'open', 240), ('ADA', 'sell', 'open', 300),
]


@pytest.fixture
def seeded(tw):
    eng = tw['engine']
    with eng.begin() as c:
        for coin, side, status, mins in SIGNALS:
            iid = c.execute(text("INSERT INTO instruments (symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, "
                                 "commission_per_lot, price_source, source_symbol) VALUES (:s,:s,'crypto',1,0.00001,5,0.05,0.025,0,'okx',:s)"),
                            {'s': f'{coin}-USDT'}).lastrowid
            closed = status != 'open'
            c.execute(text("INSERT INTO signals (instrument_id, strategy, version, timeframe, side, signal_time, entry, sl, tp, flags, status, closed_at, exit_price, pnl_pct) "
                           "VALUES (:i,'test','v1','1h',:sd,DATE_ADD('2026-12-01 00:00:00', INTERVAL :m MINUTE),0.3615,:sl,:tp,'{}',:st,:ca,:ex,:pn)"),
                      {'i': iid, 'sd': side, 'm': mins, 'sl': 0.37 if side == 'sell' else 0.35, 'tp': 0.34 if side == 'sell' else 0.38, 'st': status,
                       'ca': '2026-12-02 00:00:00' if closed else None, 'ex': 0.34 if closed else None, 'pn': 1.5 if closed else None})
    return tw


def test_api_signals_pagination_filter_schema_auth(api, seeded):
    assert api.get('/v1/signals').status_code == 401
    h = api.h['c1']  # khách thường đọc được
    r = api.get('/v1/signals?page_size=4', headers=h)
    assert r.status_code == 200, r.text
    check('SignalPage', r.json())
    b = r.json()
    assert (b['page'], b['page_size'], b['total'], len(b['items'])) == (1, 4, 6, 4)
    times = [i['signal_time'] for i in b['items']]
    assert times == sorted(times, reverse=True) and b['items'][0]['symbol'] == 'ADA-USDT' and b['items'][0]['entry'] == '0.3615000000'
    p2 = api.get('/v1/signals?page_size=4&page=2', headers=h).json()
    assert len(p2['items']) == 2 and not {i['id'] for i in b['items']} & {i['id'] for i in p2['items']}
    for st, n in (('open', 2), ('tp', 2), ('sl', 2), ('expired', 0)):
        j = api.get(f'/v1/signals?status={st}', headers=h).json()
        check('SignalPage', j)
        assert j['total'] == n and all(i['status'] == st for i in j['items'])
    assert api.get('/v1/signals?status=bogus', headers=h).status_code == 422
    assert api.get('/v1/signals?page_size=999', headers=h).status_code == 422


def test_order_with_signal_id(api, seeded):
    sig = api.get('/v1/signals?status=open', headers=api.h['c1']).json()['items'][0]  # ADA-USDT sell
    fund(api.tw, 'c1', '10000')
    api.fake.set(sig['symbol'], '0.3610', '0.3615')
    r = order(api, 'c1', 1, symbol=sig['symbol'], side=sig['side'], qty='100', sl=str(D(sig['sl']).quantize(D('0.00001'))), tp=str(D(sig['tp']).quantize(D('0.00001'))), signal_id=sig['id'])
    assert r.status_code == 201, r.text
    check('Order', r.json())
    assert q(api.tw, 'SELECT signal_id FROM orders')[0]['signal_id'] == sig['id']
    assert q(api.tw, 'SELECT signal_id FROM positions')[0]['signal_id'] == sig['id']
    bad = order(api, 'c1', 1, symbol=sig['symbol'], side='sell', qty='100', signal_id=999999)
    assert bad.status_code == 422 and bad.json()['code'] == 'signal_not_found'
    assert q(api.tw, 'SELECT COUNT(*) n FROM orders')[0]['n'] == 1
