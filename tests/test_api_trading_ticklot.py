"""POST /orders: bước giá (invalid_price_tick), bước lot (invalid_qty), phía giá lệnh chờ, dải giá limit, hợp đồng tạm dừng/quá đáo hạn."""
from decimal import Decimal as D

from test_api_market_env import add_instr, assert_ledger_balanced, cash_balance, check, days, fund, order, q  # noqa: F401
from test_api_market_env import api, infra, make_client, tw, world  # noqa: F401


def rej(r, code, *contains):
    assert r.status_code == 422, r.text
    check('Problem', r.json())
    assert r.json()['code'] == code, r.json()
    for c in contains:
        assert c in r.json().get('detail', ''), r.json()


def setup(api):
    fund(api.tw, 'c1', '100000')
    api.fake.set('XAU-USD', '2000', '2000.5')  # mark 2000.25, dải 5% = [1900.24, 2100.26]


def test_tick_limit_stop_sl_tp_must_be_multiples(api):
    setup(api)
    rej(order(api, 'c1', 1, typ='limit', price='1990.005'), 'invalid_price_tick', 'tick_size 0.01')
    rej(order(api, 'c1', 1, typ='stop', price='2010.001'), 'invalid_price_tick')
    rej(order(api, 'c1', 1, sl='1990.005'), 'invalid_price_tick', 'sl')
    rej(order(api, 'c1', 1, tp='2020.003'), 'invalid_price_tick', 'tp')
    # lệnh bị từ chối vẫn được lưu kèm lý do, không có vị thế, không bút toán
    rows = q(api.tw, "SELECT status, reject_reason FROM orders")
    assert len(rows) == 4 and all(r['status'] == 'rejected' and r['reject_reason'].startswith('invalid_price_tick') for r in rows)
    assert q(api.tw, 'SELECT COUNT(*) AS n FROM positions')[0]['n'] == 0
    # đúng bội thì nhận
    assert order(api, 'c1', 1, typ='limit', price='1990.01', sl='1980.5', tp='2000.25').status_code == 201


def test_tick_half_and_error_message_names_valid_steps(api):
    add_instr(api.tw, 'HLF-USD', tick='0.5', cs='10', qty_step='0.1', min_qty='0.1', max_qty='5')
    fund(api.tw, 'c1', '100000')
    api.fake.set('HLF-USD', '100', '100.5')
    r = order(api, 'c1', 1, symbol='HLF-USD', typ='limit', price='99.25', qty='0.2')
    rej(r, 'invalid_price_tick', 'tick_size 0.5', '99')  # gợi ý bội gần nhất 99.0 hoặc 99.5
    assert order(api, 'c1', 1, symbol='HLF-USD', typ='limit', price='99.5', qty='0.2').status_code == 201


def test_qty_step_min_max(api):
    add_instr(api.tw, 'HLF-USD', tick='0.5', cs='10', qty_step='0.1', min_qty='0.1', max_qty='5')
    fund(api.tw, 'c1', '100000')
    api.fake.set('HLF-USD', '100', '100.5')
    for qty, why in (('0.15', 'qty_step 0.1'), ('0.05', '[0.1, 5]'), ('5.1', '[0.1, 5]'), ('0.25', 'qty_step')):
        rej(order(api, 'c1', 1, symbol='HLF-USD', qty=qty), 'invalid_qty', why)
    assert order(api, 'c1', 1, symbol='HLF-USD', qty='0.3').status_code == 201
    assert order(api, 'c1', 1, symbol='HLF-USD', qty='5').status_code == 201  # đúng biên max (ký quỹ 5*10*100.5*0.05 = 251.25, đủ)
    r = order(api, 'c1', 1, symbol='HLF-USD', qty='0')
    assert r.status_code == 422 and r.json()['code'] in ('invalid_qty', 'validation_error')


def test_pending_price_side_rules(api):
    setup(api)  # bid 2000, ask 2000.5
    for side, typ, price in (('buy', 'limit', '2000.5'), ('buy', 'limit', '2001'), ('sell', 'limit', '2000'), ('sell', 'limit', '1999'),
                             ('buy', 'stop', '2000.5'), ('buy', 'stop', '2000'), ('sell', 'stop', '2000'), ('sell', 'stop', '2001')):
        r = order(api, 'c1', 1, side=side, typ=typ, price=price)
        rej(r, 'invalid_price_side', 'ask' if side == 'buy' else 'bid')
    for side, typ, price in (('buy', 'limit', '2000.49'), ('sell', 'limit', '2000.01'), ('buy', 'stop', '2000.51'), ('sell', 'stop', '1999.99')):
        r = order(api, 'c1', 1, side=side, typ=typ, price=price)
        assert r.status_code == 201 and r.json()['status'] == 'pending', (side, typ, price, r.text)


def test_limit_price_band_boundaries_and_stop_is_exempt(api):
    setup(api)
    rej(order(api, 'c1', 1, typ='limit', price='1900.23'), 'invalid_price_band', '1900.24', '2100.26', '2000.25')
    assert order(api, 'c1', 1, typ='limit', price='1900.24').status_code == 201  # đúng biên dưới
    rej(order(api, 'c1', 1, side='sell', typ='limit', price='2100.27'), 'invalid_price_band')
    assert order(api, 'c1', 1, side='sell', typ='limit', price='2100.26').status_code == 201  # đúng biên trên
    assert order(api, 'c1', 1, typ='stop', price='2500').status_code == 201  # stop không bị dải (chỉ limit)
    # không có giá mới: không tính được dải, lệnh chờ vẫn nhận (kiểm lại bằng giá thật lúc khớp)
    api.fake.clear('XAU-USD')
    assert order(api, 'c1', 1, typ='limit', price='1000').status_code == 201


def test_band_width_is_configurable(make_client, tw):
    from test_api_trading_env import FakePriceProvider
    from test_api_core_env import bearer
    tc = make_client(rl_login_ip=10000, rl_login_email=10000, price_band_bps=100)  # ±1%
    tc.app.state.price_provider = tc.fake = FakePriceProvider()
    tc.h = {'c1': bearer(tc, 'c1')}
    fund(tw, 'c1', '100000')
    tc.fake.set('XAU-USD', '2000', '2000.5')  # mark 2000.25: 1% -> [1980.25, 2020.25] (làm tròn vào trong theo tick)
    rej(order(tc, 'c1', 1, typ='limit', price='1980.24'), 'invalid_price_band', '1%')
    assert order(tc, 'c1', 1, typ='limit', price='1980.25').status_code == 201


def test_halted_and_expired_instruments_rejected_expiry_day_still_open(api):
    fund(api.tw, 'c1', '100000')
    add_instr(api.tw, 'EXP-USD', expiry=str(days(-1)))
    add_instr(api.tw, 'LAST-USD', expiry=str(days(0)))
    add_instr(api.tw, 'FUT-USD', expiry=str(days(30)))
    for s in ('EXP-USD', 'LAST-USD', 'FUT-USD', 'HLT-USD'):
        api.fake.set(s, '100', '100.5')
    r = order(api, 'c1', 1, symbol='HLT-USD')
    rej(r, 'instrument_not_active', 'halted')
    r = order(api, 'c1', 1, symbol='EXP-USD')
    rej(r, 'instrument_not_active', 'đáo hạn')
    rej(order(api, 'c1', 1, symbol='EXP-USD', typ='limit', price='99'), 'instrument_not_active')
    assert order(api, 'c1', 1, symbol='LAST-USD').status_code == 201  # đúng ngày đáo hạn vẫn giao dịch (quá ngày mới chặn)
    assert order(api, 'c1', 1, symbol='FUT-USD').status_code == 201
    assert_ledger_balanced(api.tw)
