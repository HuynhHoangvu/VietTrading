"""Danh mục OKX từ snapshot (100 crypto vĩnh cửu + hàng hoá + kỳ hạn BTC/ETH-USD): sinh snapshot, seed offline, lọc/tìm/phân trang /instruments,
P&L tuyến tính theo ctVal của altcoin (tính tay)."""
import json
from decimal import Decimal as D
from pathlib import Path

import pytest

import scripts.okx_catalog as gen
from services.api.trading import okx_feed
from services.collector.seed import margin_for, retire_instruments, CATALOG_FILE, catalog_rows, seed_okx_catalog, seed_term_contracts
from test_api_market_env import assert_ledger_balanced, cash_balance, check, check_list, close, fund, order, q  # noqa: F401
from test_api_market_env import api, infra, make_client, tw, world  # noqa: F401

SNAP = json.loads(Path(CATALOG_FILE).read_text(encoding='utf-8'))


def test_snapshot_shape_and_rules():
    ins = SNAP['instruments']
    by = {k: [i for i in ins if i['category'] == k] for k in ('crypto', 'commodity', 'equity', 'index', 'dated')}
    assert (len(by['crypto']), len(by['commodity']), len(by['equity']), len(by['index']), len(by['dated'])) == (100, 9, 60, 4, 4)
    assert {i['symbol'] for i in by['index']} == {'US100-USDT-SWAP', 'US500-USDT-SWAP', 'JP225-USDT-SWAP', 'KR200-USDT-SWAP'}
    assert not ({i['symbol'] for i in by['equity']} & {i['symbol'] for i in by['index']})
    assert len({i['symbol'] for i in ins}) == len(ins)
    assert all(i['ct_type'] == 'linear' and i['settle_ccy'] == 'USDT' and i['symbol'].endswith('-USDT-SWAP') and i['exp_time_ms'] is None for i in by['crypto'] + by['commodity'] + by['equity'] + by['index'])
    assert {i['symbol'] for i in by['dated']} == {f'{c}-USD-{d}' for c in ('BTC', 'ETH') for d in ('261225', '270326')}
    for k in ('crypto', 'equity'):
        turn = [D(i['turnover_24h_usd']) for i in by[k]]
        assert turn == sorted(turn, reverse=True)  # xếp theo doanh số 24h giảm dần
    assert all(i['tick_size'] and i['lot_size'] and i['ct_val'] for i in ins)


def test_generator_selection_logic_from_fake_okx_payloads():
    """build() chọn đúng: crypto instCategory=1 live USDT tuyến tính top N theo volCcy24h*last, hàng hoá instCategory=4, cổ phiếu (3) thành 'equity' (hoặc 'index' nếu thuộc INDEX_FAMILIES), kỳ hạn BTC/ETH-USD this_month/quarter."""
    def inst(i, cat, ctype='linear', settle='USDT', state='live', typ='SWAP', **kw):
        return {'instId': i, 'instType': typ, 'uly': i.rsplit('-', 1)[0], 'instFamily': kw.get('fam', i.rsplit('-', 1)[0]), 'instCategory': cat, 'ctVal': '1', 'ctValCcy': 'X',
                'ctType': ctype, 'tickSz': '0.01', 'lotSz': '1', 'minSz': '1', 'expTime': kw.get('exp', ''), 'state': state, 'settleCcy': settle, 'maxMktSz': '9', 'alias': kw.get('alias', '')}

    def tk(i, last, vol):
        return {'instId': i, 'last': last, 'bidPx': last, 'askPx': last, 'volCcy24h': vol, 'vol24h': vol, 'ts': '1'}
    swaps = [inst('A-USDT-SWAP', '1'), inst('B-USDT-SWAP', '1'), inst('C-USDT-SWAP', '1'), inst('STK-USDT-SWAP', '3'), inst('GLD-USDT-SWAP', '4'),
             inst('DEAD-USDT-SWAP', '1', state='suspend'), inst('INV-USD-SWAP', '1', ctype='inverse', settle='INV')]
    tks = [tk('A-USDT-SWAP', '1', '10'), tk('B-USDT-SWAP', '2', '100'), tk('C-USDT-SWAP', '1', '50'), tk('STK-USDT-SWAP', '1', '9999'), tk('GLD-USDT-SWAP', '3', '2'),
           tk('DEAD-USDT-SWAP', '1', '9999'), tk('INV-USD-SWAP', '1', '9999')]
    fut = [inst('BTC-USD-261225', '1', ctype='inverse', settle='BTC', typ='FUTURES', fam='BTC-USD', exp='1798185600000', alias='this_month'),
           inst('BTC-USD-270129', '1', ctype='inverse', settle='BTC', typ='FUTURES', fam='BTC-USD', exp='1', alias='next_month'),
           inst('SOL-USD-261225', '1', ctype='inverse', settle='SOL', typ='FUTURES', fam='SOL-USD', exp='1', alias='this_month')]

    def http(path, params):
        if path == okx_feed.OKX_PATHS['instruments']:
            return {'code': '0', 'data': swaps if params['instType'] == 'SWAP' else fut}
        return {'code': '0', 'data': tks}
    snap = gen.build(2, http=http)
    assert [i['symbol'] for i in snap['instruments']] == ['B-USDT-SWAP', 'C-USDT-SWAP', 'GLD-USDT-SWAP', 'STK-USDT-SWAP', 'BTC-USD-261225']
    assert [i['category'] for i in snap['instruments']] == ['crypto', 'crypto', 'commodity', 'equity', 'dated']
    assert snap['instruments'][0]['turnover_24h_usd'] == '200'  # 100 * 2


def test_catalog_rows_mapping_linear_and_inverse():
    rows = {r[0]: r for r in catalog_rows(SNAP)}
    # cột: symbol, name, grp, underlying, contract_size, tick, decimals, qty_step, min, max, margin, maint, comm, meta, source, source_symbol, expiry
    doge = rows['DOGE-USDT-SWAP']
    assert (doge[2], doge[3], doge[4], doge[5], doge[6], doge[7], doge[8], doge[14], doge[16]) == ('crypto', 'DOGE-USDT', '1000', '0.00001', 5, '0.01', '0.01', 'okx', None)
    xau = rows['XAU-USDT-SWAP']
    assert (xau[2], xau[4], xau[5], xau[7]) == ('metal', '0.001', '0.1', '1') and rows['CL-USDT-SWAP'][2] == 'energy'
    btc = rows['BTC-USD-261225']
    assert (btc[2], btc[3], btc[4], btc[7], btc[16]) == ('crypto', 'BTC-USD', '1', '0.01', '2026-12-25')
    assert json.loads(btc[13])['okx']['ct_val'] == '100' and 'tuyến tính' in json.loads(btc[13])['note']


@pytest.fixture
def cat(api):
    raw = api.tw['engine'].raw_connection()
    try:
        assert seed_okx_catalog(raw) == 177
        raw.commit()
        assert seed_okx_catalog(raw) == 0  # chạy lại không đổi gì
        assert seed_term_contracts(raw) == 3
        raw.commit()
    finally:
        raw.close()
    return api


def test_instruments_category_search_pagination(cat):
    api = cat
    r = api.get('/v1/instruments', headers=api.h['c1'])
    assert r.status_code == 200
    check_list('Instrument', r.json())
    allr = r.json()
    assert len(allr) == int(r.headers['X-Total-Count']) == 3 + 177 + 3  # 3 của tw + catalog + 3 vàng kỳ hạn

    def sel(**kw):
        qs = '&'.join(f'{k}={v}' for k, v in kw.items())
        x = api.get(f'/v1/instruments?{qs}', headers=api.h['c1'])
        assert x.status_code == 200, x.text
        return x
    maj = sel(category='major')
    assert {i['symbol'] for i in maj.json()} == {'BTC-USDT-SWAP', 'ETH-USDT-SWAP'}
    assert len(sel(category='alt').json()) == 98
    assert len(sel(category='dated').json()) == 7 and all(i['kind'] == 'dated' and i['expiry_date'] for i in sel(category='dated').json())
    com = sel(category='commodity').json()
    assert len(com) == 8 + 3  # 8 hàng hoá OKX (H100 là chỉ số giá nên thuộc 'index') + XAU-USD, TST-USD, HLT-USD của tw (grp metal)
    assert {'XAU-USDT-SWAP', 'CL-USDT-SWAP', 'XAU-USD'} <= {i['symbol'] for i in com} and all(i['category'] == 'commodity' for i in com)
    assert not ({'XAU-USD-26Z'} - {i['symbol'] for i in sel(category='dated').json()})  # kỳ hạn vàng thuộc 'dated', không phải 'commodity'
    eq, ix = sel(category='equity').json(), sel(category='index').json()
    assert len(eq) == 60 and all(i['grp'] == 'equity' and i['category'] == 'equity' for i in eq) and 'AAPL-USDT-SWAP' in {i['symbol'] for i in eq}
    assert {'US500-USDT-SWAP', 'US100-USDT-SWAP', 'H100-USDT-SWAP'} <= {i['symbol'] for i in ix} and all(i['grp'] == 'index' for i in ix)
    d = sel(q='doge').json()
    assert [i['symbol'] for i in d] == ['DOGE-USDT-SWAP'] and d[0]['category'] == 'alt'
    assert sel(q='BTC-USD').json() and all('BTC-USD' in (i['underlying'] or '') for i in sel(q='btc-usd').json())
    p1 = sel(category='alt', limit=10)
    assert len(p1.json()) == 10 and p1.headers['X-Total-Count'] == '98'
    p2 = sel(category='alt', limit=10, offset=95)
    assert len(p2.json()) == 3 and p1.json()[0]['symbol'] not in {i['symbol'] for i in p2.json()}
    assert sel(category='alt', limit=10, offset=500).json() == []
    assert api.get('/v1/instruments?category=stock', headers=api.h['c1']).status_code == 422
    assert api.get('/v1/instruments?limit=0', headers=api.h['c1']).status_code == 422


def test_linear_pnl_hand_computed_with_altcoin_ctval(cat):
    """DOGE-USDT-SWAP: ctVal = 1000 DOGE/hợp đồng (BTC là 0.01), tick 0.00001, qty_step 0.01, ký quỹ 5%, phí 0.
    Mua 5 hợp đồng tại ask 0.1401: danh nghĩa = 5*1000*0.1401 = 700.5, ký quỹ = 700.5*0.05 = 35.025.
    Giá lên bid 0.15000: lãi gộp = (0.15 - 0.1401) * 5 * 1000 = 0.0099 * 5000 = 49.5; phí 0 nên realized = 49.5."""
    api = cat
    s = 'DOGE-USDT-SWAP'
    ins = {i['symbol']: i for i in api.get('/v1/instruments', headers=api.h['c1']).json()}[s]
    assert (D(ins['contract_size']), D(ins['tick_size']), D(ins['qty_step']), ins['price_source'], ins['is_simulated'], ins['kind']) == \
        (D(1000), D('0.00001'), D('0.01'), 'okx', False, 'perpetual')
    fund(api.tw, 'c1', '1000')
    api.fake.set(s, '0.14', '0.1401')
    bad = order(api, 'c1', 1, symbol=s, qty='5', typ='limit', price='0.130005')
    assert bad.status_code == 422 and bad.json()['code'] == 'invalid_price_tick'
    r = order(api, 'c1', 1, symbol=s, qty='5')
    assert r.status_code == 201, r.text
    assert D(r.json()['price']) == D('0.1401')
    assert q(api.tw, 'SELECT margin_used FROM positions')[0]['margin_used'] == D('35.025')
    api.fake.set(s, '0.15', '0.1501')
    p = api.get('/v1/positions?account_id=1&status=open', headers=api.h['c1']).json()[0]
    assert D(p['unrealized_pnl']) == D('49.5') and D(p['mark_price']) == D('0.15')
    c = close(api, 'c1', r.json()['position_id'])
    assert D(c.json()['realized_pnl']) == D('49.5') and cash_balance(api.tw, 'c1') == D('1049.5')
    assert_ledger_balanced(api.tw)
    # so với BTC (ctVal 0.01): mua 5 hợp đồng tại ask 45000, bid ra 45100 -> lãi = 100 * 5 * 0.01 = 5.0
    api.fake.set('BTC-USDT-SWAP', '45000', '45000.1')
    pid = order(api, 'c1', 1, symbol='BTC-USDT-SWAP', qty='5').json()['position_id']
    api.fake.set('BTC-USDT-SWAP', '45100', '45100.1')
    assert D(close(api, 'c1', pid).json()['realized_pnl']) == D('4.995')  # (45100 - 45000.1) * 5 * 0.01 = 99.9 * 0.05


def test_retired_instrument_is_hidden_and_cannot_be_ordered(cat):
    api = cat
    fund(api.tw, 'c1', '1000')
    raw = api.tw['engine'].raw_connection()
    try:
        assert retire_instruments(raw, ('TST-USD',)) == 1
        assert retire_instruments(raw, ('TST-USD',)) == 0  # chạy lại không đổi gì
        raw.commit()
    finally:
        raw.close()
    syms = {i['symbol'] for i in api.get('/v1/instruments', headers=api.h['c1']).json()}
    assert 'TST-USD' not in syms and 'XAU-USD' in syms
    r = order(api, 'c1', 1, symbol='TST-USD', qty='1')
    assert r.status_code == 422 and r.json()['code'] == 'instrument_not_found'


def test_margin_follows_okx_leverage_capped_at_20x():
    assert margin_for('100') == ('0.050000', '0.025000')   # BTC, vàng: OKX 100x nhưng demo trần 20x
    assert margin_for('20') == ('0.050000', '0.025000')
    assert margin_for('10') == ('0.100000', '0.050000')    # mã OKX chỉ cho 10x thì ký quỹ 10%
    assert margin_for('3') == ('0.333333', '0.166667')     # 1/3, duy trì bằng một nửa
    assert margin_for(None) == ('0.050000', '0.025000') and margin_for('0') == ('0.050000', '0.025000') and margin_for('abc') == ('0.050000', '0.025000')


def test_snapshot_has_lever_and_rows_use_it():
    ins = SNAP['instruments']
    assert all(i.get('lever') for i in ins)
    rows = {r[0]: r for r in catalog_rows(SNAP)}
    for i in ins:
        n = min(int(i['lever']), 20)
        assert abs(D(rows[i['symbol']][10]) - D(1) / D(n)) < D('0.000001')
        assert abs(D(rows[i['symbol']][11]) - D(rows[i['symbol']][10]) / 2) < D('0.000001')
    assert any(int(i['lever']) < 20 for i in ins)  # có mã bị OKX giới hạn dưới 20x


def test_category_of_fx_is_its_own_category_not_commodity():
    from services.api.trading.router import category_of
    row = {'expiry_date': None, 'grp': 'fx', 'underlying': 'EUR', 'symbol': 'EURUSD'}
    assert category_of(row) == 'fx'
