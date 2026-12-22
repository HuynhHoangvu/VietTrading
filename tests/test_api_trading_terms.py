"""Kỳ hạn vàng (XAU-USD-26Z, 27G, 27M; giá OKX + basis): /instruments đúng hợp đồng, seed tất định, P&L và ký quỹ tính TAY theo quy cách (contract 100, tick 0.01, ký quỹ 5%, phí 3/lot)."""
import os
from decimal import Decimal as D

import pytest
from sqlalchemy import text

from services.collector.seed import seed_okx_catalog, seed_term_contracts
from test_api_market_env import add_instr, assert_ledger_balanced, cash_balance, check, check_list, close, fund, order, platform_balance, q  # noqa: F401
from test_api_market_env import api, infra, make_client, tw, world  # noqa: F401
from test_api_trading_risk import mon  # noqa: F401


@pytest.fixture
def terms(api):
    raw = api.tw['engine'].raw_connection()
    try:
        assert seed_term_contracts(raw) == 3
        raw.commit()
        assert seed_term_contracts(raw) == 0  # chạy lại không đổi gì
        seed_okx_catalog(raw)  # BTC-USD-261225/270326 (và ETH) lấy từ snapshot OKX
        raw.commit()
    finally:
        raw.close()
    # giá giả cho động cơ giao dịch (bộ cấp giá giả của test); phép tính basis có test riêng: tests/test_basis.py
    api.fake.set('XAU-USD-26Z', '2006', '2006.5')
    api.fake.set('XAU-USD-27M', '2012', '2012.5')
    return api


def test_instruments_expose_underlying_kind_expiry_and_sim_flag(terms):
    api = terms
    r = api.get('/v1/instruments', headers=api.h['c1'])
    assert r.status_code == 200
    check_list('Instrument', r.json())
    m = {i['symbol']: i for i in r.json()}
    for s, exp in (('XAU-USD-26Z', '2026-12-31'), ('XAU-USD-27G', '2027-02-28'), ('XAU-USD-27M', '2027-06-30')):
        i = m[s]
        assert (i['underlying'], i['kind'], i['expiry_date'], i['price_source'], i['is_simulated'], i['status']) == ('XAU-USD', 'dated', exp, 'yahoo', False, 'active')
        assert D(i['contract_size']) == 100 and D(i['tick_size']) == D('0.01') and D(i['margin_rate']) == D('0.05') and D(i['commission_per_lot']) == 3
    for s, exp in (('BTC-USD-261225', '2026-12-25'), ('BTC-USD-270326', '2027-03-26')):
        i = m[s]
        assert (i['underlying'], i['kind'], i['expiry_date'], i['price_source'], i['is_simulated']) == ('BTC-USD', 'dated', exp, 'okx', False)
        assert D(i['tick_size']) == D('0.1')  # OKX tickSz thật
    x = m['XAU-USD']  # hợp đồng vĩnh viễn cũ vẫn còn, underlying = chính nó
    assert (x['underlying'], x['kind'], x['expiry_date']) == ('XAU-USD', 'perpetual', None)
    # giá đánh dấu và dải có khi có giá mới: 26Z mid = 2006.25, dải 5%: [1905.9375 -> 1905.94, 2106.5625 -> 2106.56]
    assert (D(m['XAU-USD-26Z']['mark_price']), D(m['XAU-USD-26Z']['price_band_min']), D(m['XAU-USD-26Z']['price_band_max'])) == (D('2006.25'), D('1905.94'), D('2106.56'))
    assert m['BTC-USD-261225']['mark_price'] is None  # chưa có giá: không bịa


def test_pnl_margin_hand_computed_on_both_terms(terms):
    api = terms
    fund(api.tw, 'c1', '50000')
    # MỞ. Mua 1 lot 26Z tại ask 2006.50: ký quỹ = 1*100*2006.5*0.05 = 10032.50, phí 1*3 = 3.
    # Bán 2 lot 27M tại bid 2012.00: ký quỹ = 2*100*2012*0.05 = 20120, phí 2*3 = 6.
    a = order(api, 'c1', 1, symbol='XAU-USD-26Z', qty='1')
    b = order(api, 'c1', 1, symbol='XAU-USD-27M', side='sell', qty='2')
    assert a.status_code == b.status_code == 201, (a.text, b.text)
    assert (D(a.json()['price']), D(b.json()['price'])) == (D('2006.5'), D('2012'))
    assert [p['margin_used'] for p in q(api.tw, 'SELECT margin_used FROM positions ORDER BY id')] == [D('10032.5'), D('20120')]
    assert cash_balance(api.tw, 'c1') == D('50000') - D('9')  # 49991
    # LÃI LỖ CHƯA CHỐT khi 26Z -> 2016.00/2016.50, 27M -> 2022.00/2022.50:
    # mua 26Z đánh dấu theo bid 2016.00: (2016-2006.5)*1*100 = +950; bán 27M đánh dấu theo ask 2022.50: (2012-2022.5)*2*100 = -2100
    api.fake.set('XAU-USD-26Z', '2016', '2016.5')
    api.fake.set('XAU-USD-27M', '2022', '2022.5')
    b = api.get('/v1/ledger/balance?account_id=1', headers=api.h['c1']).json()
    assert D(b['unrealized_pnl']) == D('-1150') and D(b['equity']) == D('49991') + D('-1150') == D('48841')
    assert D(b['margin_used']) == D('30152.5') and D(b['free_margin']) == D('48841') - D('30152.5')
    ps = {p['symbol']: p for p in api.get('/v1/positions?account_id=1&status=open', headers=api.h['c1']).json()}
    assert (D(ps['XAU-USD-26Z']['unrealized_pnl']), D(ps['XAU-USD-27M']['unrealized_pnl'])) == (D('950'), D('-2100'))
    # ĐÓNG: 26Z tại bid 2016.00: gross +950, phí đóng 3 => realized = 950 - 3 (mở) - 3 (đóng) = 944
    # 27M tại ask 2022.50: gross -2100, phí đóng 6 => realized = -2100 - 6 - 6 = -2112
    r1 = close(api, 'c1', 1)
    r2 = close(api, 'c1', 2)
    assert (D(r1.json()['realized_pnl']), D(r2.json()['realized_pnl'])) == (D('944'), D('-2112'))
    assert cash_balance(api.tw, 'c1') == D('50000') + D('944') + D('-2112') == D('48832')
    assert platform_balance(api.tw, 'platform_fees') == D('18')  # (3+3) + (6+6)
    assert_ledger_balanced(api.tw)


def test_stop_out_boundaries_each_term(terms):
    api = terms
    fund(api.tw, 'c1', '13000')
    # 26Z mua 1 lot @2006.5: ký quỹ 10032.5, phí 3 -> số dư 12997. Stop-out khi equity <= 50% * 10032.5 = 5016.25
    # equity = 12997 + (bid-2006.5)*100 <= 5016.25 -> bid <= 1926.6925. bid 1926.70: equity 5017 (chỉ margin_call); bid 1926.69: equity 4996 -> stop_out
    assert order(api, 'c1', 1, symbol='XAU-USD-26Z', qty='1').status_code == 201
    api.fake.set('XAU-USD-26Z', '1926.70', '1927')
    r = mon(api, 1)
    assert r['margin_status'] == 'margin_call' and r['closed'] == []
    api.fake.set('XAU-USD-26Z', '1926.69', '1927')
    r = mon(api, 1)
    assert [c['reason'] for c in r['closed']] == ['stop_out']
    # gross = (1926.69-2006.5)*100 = -7981; realized = -7981 - 3 - 3 = -7987; số dư = 13000 - 3 - 7981 - 3 = 5013
    assert r['closed'][0]['realized_pnl'] == D('-7987') and cash_balance(api.tw, 'c1') == D('5013')
    assert_ledger_balanced(api.tw)


def test_stop_out_boundary_short_27m(terms):
    api = terms
    fund(api.tw, 'c2', '13000')
    # 27M bán 1 lot @bid 2012.00: ký quỹ 1*100*2012*0.05 = 10060, phí 3 -> số dư 12997. Stop-out khi equity <= 5030:
    # equity = 12997 + (2012 - ask)*100 <= 5030 -> ask >= 2091.67. ask 2091.66: equity 5031 (margin_call); ask 2091.67: equity 5030 đúng biên -> stop_out
    assert order(api, 'c2', 2, symbol='XAU-USD-27M', side='sell', qty='1').status_code == 201
    api.fake.set('XAU-USD-27M', '2091', '2091.66')
    assert mon(api, 2)['margin_status'] == 'margin_call'
    api.fake.set('XAU-USD-27M', '2091', '2091.67')
    r = mon(api, 2)
    # gross = (2012-2091.67)*100 = -7967; realized = -7967 - 3 - 3 = -7973; số dư = 13000 - 3 - 7967 - 3 = 5027
    assert [c['reason'] for c in r['closed']] == ['stop_out'] and r['closed'][0]['realized_pnl'] == D('-7973') and cash_balance(api.tw, 'c2') == D('5027')
    assert_ledger_balanced(api.tw)


def test_tick_enforced_on_dated_contract_and_expired_term_rejected(terms):
    api = terms
    fund(api.tw, 'c1', '50000')
    r = order(api, 'c1', 1, symbol='XAU-USD-26Z', typ='limit', price='2000.005')
    assert r.status_code == 422 and r.json()['code'] == 'invalid_price_tick'
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE instruments SET expiry_date='2020-01-01' WHERE symbol='XAU-USD-26Z'"))
    r = order(api, 'c1', 1, symbol='XAU-USD-26Z')
    assert r.status_code == 422 and r.json()['code'] == 'instrument_not_active'
    assert order(api, 'c1', 1, symbol='XAU-USD-27M').status_code == 201  # kỳ hạn kia không ảnh hưởng


def test_seed_never_fabricates_gold_candles_and_purges_old_fake_ones(tw, infra, monkeypatch):
    """Vàng kỳ hạn không còn nến sinh tay: seed_demo không ghi nến cho vàng; seed_term_contracts xoá nến giả cũ (nguồn sim) khi đổi sang yahoo, chạy lại thì giữ nến thật."""
    import importlib
    monkeypatch.setenv('DATABASE_URL', infra['db'])
    monkeypatch.setenv('SEED_PASSWORD', 'Passw0rd!seed')
    sd = importlib.import_module('scripts.seed_demo')
    sd.main()
    gold = "('XAU-USD','XAU-USD-26Z','XAU-USD-27G','XAU-USD-27M')"
    assert q(tw, f"SELECT COUNT(*) AS n FROM candles c JOIN instruments i ON i.id=c.instrument_id WHERE i.symbol IN {gold}")[0]['n'] == 0
    with tw['engine'].begin() as c:  # dựng lại tình huống cũ: kỳ hạn nguồn sim kèm nến giả
        c.execute(text("UPDATE instruments SET price_source='sim' WHERE symbol='XAU-USD-26Z'"))
        c.execute(text("INSERT INTO candles (instrument_id, timeframe, open_time, open, high, low, close, volume, available_at) "
                       "SELECT id, '5m', '2026-12-01 00:00:00', 2000, 2001, 1999, 2000, 1, '2026-12-01 00:05:00' FROM instruments WHERE symbol='XAU-USD-26Z'"))
    raw = tw['engine'].raw_connection()
    try:
        seed_term_contracts(raw); raw.commit()
    finally:
        raw.close()
    assert q(tw, "SELECT price_source FROM instruments WHERE symbol='XAU-USD-26Z'")[0]['price_source'] == 'yahoo'
    assert q(tw, "SELECT COUNT(*) AS n FROM candles c JOIN instruments i ON i.id=c.instrument_id WHERE i.symbol='XAU-USD-26Z'")[0]['n'] == 0
