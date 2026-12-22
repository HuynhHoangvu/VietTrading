"""Đặt lệnh, từ chối, idempotency, song song, phạm vi dữ liệu, hợp đồng, nguồn giá. MySQL 8.4 + Redis thật."""
import json
import time
from calendar import timegm
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D
from pathlib import Path

import pytest
from jsonschema import Draft7Validator
from sqlalchemy import text

from services.api.trading.prices import DbPriceProvider, RedisPriceProvider, now_ms
from test_api_trading_env import (api, assert_ledger_balanced, bearer, cash_balance, check, check_list, close, fund,  # noqa: F401
                                  infra, make_client, order, platform_balance, q, tw, world)

EVENTS = json.loads((Path(__file__).parent.parent / 'contracts' / 'events.schema.json').read_text(encoding='utf-8'))


def problem(r, status, code):
    assert r.status_code == status, r.text
    assert r.headers['content-type'].startswith('application/problem+json')
    check('Problem', r.json())
    assert r.json()['code'] == code, r.json()


def test_market_buy_fills_at_ask_and_books_everything(api):
    # Tính tay: ask 2000.5, 0.5 lot XAU (100/lot, ký quỹ 5%): ký quỹ = 0.5*100*2000.5*0.05 = 5001.25; phí mở = 0.5*3 = 1.5
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')
    r = order(api, 'c1', 1, qty='0.5', sl='1990', tp='2020')
    assert r.status_code == 201, r.text
    check('Order', r.json())
    o = r.json()
    assert o['status'] == 'filled' and D(o['price']) == D('2000.5') and o['symbol'] == 'XAU-USD'
    pos = q(api.tw, 'SELECT * FROM positions')
    assert len(pos) == 1 and pos[0]['status'] == 'open' and pos[0]['entry_price'] == D('2000.5') and pos[0]['margin_used'] == D('5001.25')
    assert pos[0]['sl'] == D('1990') and pos[0]['tp'] == D('2020')
    tr = q(api.tw, 'SELECT * FROM trades')
    assert len(tr) == 1 and tr[0]['kind'] == 'open' and tr[0]['fee'] == D('1.5') and tr[0]['qty'] == D('0.5')
    assert cash_balance(api.tw, 'c1') == D('9998.5') and platform_balance(api.tw, 'platform_fees') == D('1.5')
    assert_ledger_balanced(api.tw)
    # GET /positions: mark = bid 2000 -> lãi lỗ chưa chốt = (2000-2000.5)*0.5*100 = -25
    g = api.get('/v1/positions?account_id=1&status=open', headers=api.h['c1'])
    assert g.status_code == 200
    check_list('Position', g.json())
    p = g.json()[0]
    assert D(p['mark_price']) == D('2000') and D(p['unrealized_pnl']) == D('-25') and D(p['margin_used']) == D('5001.25')
    assert p['sl'] == '1990.0000000000' and 'realized_pnl' not in p
    lo = api.get('/v1/orders?account_id=1', headers=api.h['c1'])
    check('OrderPage', lo.json())
    assert lo.json()['total'] == 1


def test_market_sell_fills_at_bid(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')
    r = order(api, 'c1', 1, side='sell', qty='0.5', sl='2010', tp='1980')
    assert r.status_code == 201, r.text
    assert D(r.json()['price']) == D('2000')
    assert q(api.tw, 'SELECT margin_used FROM positions')[0]['margin_used'] == D('5000')  # 0.5*100*2000*0.05
    # mark của vị thế bán là ask 2000.5: lỗ chưa chốt = (2000.5-2000)*50*(-1) = -25
    p = api.get('/v1/positions?account_id=1', headers=api.h['c1']).json()[0]
    assert D(p['mark_price']) == D('2000.5') and D(p['unrealized_pnl']) == D('-25')


def test_manual_close_buy_and_sell_and_double_close_409(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')
    pid = order(api, 'c1', 1, qty='0.5').json()['position_id']
    api.fake.set('XAU-USD', '2010', '2010.5')
    r = close(api, 'c1', pid, key='close-key-0001')
    assert r.status_code == 200, r.text
    check('Position', r.json())
    # mua đóng bằng bid 2010: gross = (2010-2000.5)*0.5*100 = 475; phí 1.5 + 1.5 -> realized = 472
    assert r.json()['status'] == 'closed' and r.json()['close_reason'] == 'manual' and D(r.json()['realized_pnl']) == D('472')
    assert cash_balance(api.tw, 'c1') == D('10000') - D('1.5') + D('475') - D('1.5')
    assert_ledger_balanced(api.tw)
    assert [t['kind'] for t in q(api.tw, 'SELECT kind FROM trades ORDER BY id')] == ['open', 'close']
    problem(close(api, 'c1', pid), 409, 'position_closed')
    rep = close(api, 'c1', pid, key='close-key-0001')  # cùng khoá: trả lại phản hồi cũ
    assert rep.status_code == 200 and rep.headers['idempotent-replayed'] == 'true'
    assert cash_balance(api.tw, 'c1') == D('10000') - D('1.5') + D('475') - D('1.5')
    # bán đóng bằng ask: bán @2010 (bid lúc mở), ask 2000.5 khi đóng -> gross = (2000.5-2010)*50*(-1) = +475
    pid2 = order(api, 'c1', 1, side='sell', qty='0.5').json()['position_id']
    api.fake.set('XAU-USD', '1999', '2000.5')
    r = close(api, 'c1', pid2)
    assert D(r.json()['realized_pnl']) == D('475') - D('3') and D(r.json()['close_price']) == D('2000.5')
    assert_ledger_balanced(api.tw)


@pytest.mark.parametrize('qty', ['0.005', '0.015', '101', '0.00000001'])
def test_reject_invalid_qty(api, qty):
    fund(api.tw, 'c1', '1000000')
    api.fake.set('XAU-USD', '2000')
    problem(order(api, 'c1', 1, qty=qty), 422, 'invalid_qty')
    o = q(api.tw, 'SELECT status, reject_reason FROM orders')
    assert len(o) == 1 and o[0]['status'] == 'rejected' and o[0]['reject_reason'].startswith('invalid_qty')
    assert q(api.tw, 'SELECT COUNT(*) n FROM positions')[0]['n'] == 0


def test_reject_zero_qty_and_bad_shapes(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000')
    problem(order(api, 'c1', 1, qty='0'), 422, 'invalid_qty')
    problem(order(api, 'c1', 1, qty=0.5), 422, 'validation_error')  # số thực JSON bị từ chối
    problem(order(api, 'c1', 1, qty='abc'), 422, 'validation_error')
    problem(order(api, 'c1', 1, typ='limit'), 422, 'validation_error')
    problem(order(api, 'c1', 1, symbol='NOPE-USD'), 422, 'instrument_not_found')
    problem(order(api, 'c1', 999), 404, 'not_found')
    r = api.post('/v1/orders', json={'account_id': 1, 'symbol': 'XAU-USD', 'side': 'buy', 'type': 'market', 'qty': '1'}, headers=api.h['c1'])
    problem(r, 422, 'idempotency_key_required')


def test_reject_invalid_sl_tp(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')
    problem(order(api, 'c1', 1, sl='2100'), 422, 'invalid_sl_tp')            # mua: sl phải < entry
    problem(order(api, 'c1', 1, tp='1900'), 422, 'invalid_sl_tp')            # mua: tp phải > entry
    problem(order(api, 'c1', 1, side='sell', sl='1900'), 422, 'invalid_sl_tp')  # bán: sl phải > entry
    problem(order(api, 'c1', 1, side='sell', tp='2100'), 422, 'invalid_sl_tp')
    problem(order(api, 'c1', 1, sl='2000.5'), 422, 'invalid_sl_tp')          # bằng entry cũng sai
    assert q(api.tw, "SELECT COUNT(*) n FROM orders WHERE status='rejected'")[0]['n'] == 5


def test_insufficient_margin_boundary_to_the_cent(api):
    # 0.5 lot @ ask 2000: ký quỹ 5000 + phí 1.5 = 5001.5. Free margin 5001.5 đủ; 5001.49999999 không đủ.
    api.fake.set('XAU-USD', '2000')
    fund(api.tw, 'c3', '5001.49999999')
    problem(order(api, 'c3', 3, qty='0.5'), 422, 'insufficient_margin')
    fund(api.tw, 'c3', '0.00000001')
    r = order(api, 'c3', 3, qty='0.5')
    assert r.status_code == 201, r.text
    assert cash_balance(api.tw, 'c3') == D('5000')  # 5001.5 - phí 1.5; ký quỹ 5000 giữ lại trong equity, free margin = 0
    problem(order(api, 'c3', 3, qty='0.01'), 422, 'insufficient_margin')
    assert_ledger_balanced(api.tw)


def test_open_position_uses_free_margin_of_existing_positions(api):
    # Có vị thế lỗ: equity giảm nên free margin giảm, không được mở thêm dù số dư sổ cái còn.
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000')
    assert order(api, 'c1', 1, qty='0.5').status_code == 201  # balance 9998.5, ký quỹ 5000
    api.fake.set('XAU-USD', '1900')  # lỗ -5000: equity 4998.5, free = -1.5
    problem(order(api, 'c1', 1, qty='0.01'), 422, 'insufficient_margin')


@pytest.mark.parametrize('how', ['missing', 'stale_flag', 'too_old'])
def test_price_unavailable(api, how):
    fund(api.tw, 'c1', '10000')
    if how == 'stale_flag':
        api.fake.set('XAU-USD', '2000', stale=True)
    elif how == 'too_old':
        api.fake.set('XAU-USD', '2000', ts_ms=now_ms() - 60_000)
    problem(order(api, 'c1', 1), 422, 'price_unavailable')
    assert q(api.tw, 'SELECT reject_reason FROM orders')[0]['reject_reason'].startswith('price_unavailable')
    assert q(api.tw, 'SELECT COUNT(*) n FROM positions')[0]['n'] == 0
    assert cash_balance(api.tw, 'c1') == D('10000')


def test_reject_halted_instrument_and_suspended_account(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('HLT-USD', '10')
    problem(order(api, 'c1', 1, symbol='HLT-USD', qty='1'), 422, 'instrument_not_active')
    api.fake.set('XAU-USD', '2000')
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE trading_accounts SET status='suspended' WHERE id=1"))
    problem(order(api, 'c1', 1), 422, 'account_not_tradable')
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE trading_accounts SET status='closed' WHERE id=1"))
    problem(order(api, 'c1', 1), 422, 'account_not_tradable')


def test_rejected_key_replays_same_rejection_without_new_row(api):
    fund(api.tw, 'c1', '10000')
    problem(order(api, 'c1', 1, key='rej-key-0001'), 422, 'price_unavailable')
    api.fake.set('XAU-USD', '2000')  # giá có lại nhưng cùng khoá vẫn trả lại từ chối cũ; muốn thử lại phải đổi khoá
    problem(order(api, 'c1', 1, key='rej-key-0001'), 422, 'price_unavailable')
    assert q(api.tw, 'SELECT COUNT(*) n FROM orders')[0]['n'] == 1
    assert order(api, 'c1', 1, key='rej-key-0002').status_code == 201


def test_same_idempotency_key_never_opens_two_positions(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000')
    a = order(api, 'c1', 1, key='dup-key-0001')
    b = order(api, 'c1', 1, key='dup-key-0001')
    assert (a.status_code, b.status_code) == (201, 200) and a.json() == b.json() and b.headers['idempotent-replayed'] == 'true'
    # Redis mất khoá (hết hạn): lớp cuối là UNIQUE(account_id, client_order_id) trong DB
    api.app.state.redis.flushdb()
    api.h['c1'] = bearer(api, 'c1')  # phiên cũ nằm trong Redis vừa xoá, đăng nhập lại
    c = order(api, 'c1', 1, key='dup-key-0001')
    assert c.status_code == 201 and c.json()['id'] == a.json()['id'] and c.json()['position_id'] == a.json()['position_id']
    assert q(api.tw, 'SELECT COUNT(*) n FROM positions')[0]['n'] == 1 and q(api.tw, 'SELECT COUNT(*) n FROM orders')[0]['n'] == 1
    assert cash_balance(api.tw, 'c1') == D('9998.5')
    # cùng khoá, nội dung khác: 422 (Idempotency của gói B)
    d = api.post('/v1/orders', json={'account_id': 1, 'symbol': 'XAU-USD', 'side': 'buy', 'type': 'market', 'qty': '0.7'},
                 headers={**api.h['c1'], 'Idempotency-Key': 'dup-key-0001'})
    problem(d, 422, 'idempotency_key_reuse')
    assert_ledger_balanced(api.tw)


def test_parallel_orders_consuming_all_margin_only_one_wins(api):
    # 0.9 lot @2000: ký quỹ 9000 + phí 2.7 = 9002.7; hai lệnh = 18005.4 > 10000 -> đúng một lệnh thành công
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000')
    with ThreadPoolExecutor(6) as ex:
        res = list(ex.map(lambda i: order(api, 'c1', 1, qty='0.9', key=f'par-key-{i:04d}'), range(6)))
    codes = sorted(r.status_code for r in res)
    assert codes == [201] + [422] * 5, [r.text for r in res]
    assert all(r.json()['code'] == 'insufficient_margin' for r in res if r.status_code == 422)
    assert q(api.tw, 'SELECT COUNT(*) n FROM positions')[0]['n'] == 1
    assert cash_balance(api.tw, 'c1') == D('9997.3')
    assert_ledger_balanced(api.tw)


def test_scope_client_cannot_see_or_close_others(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000')
    pid = order(api, 'c1', 1).json()['position_id']
    problem(api.get('/v1/positions?account_id=1', headers=api.h['c2']), 403, 'forbidden_scope')
    problem(api.get('/v1/orders?account_id=1', headers=api.h['c2']), 403, 'forbidden_scope')
    problem(order(api, 'c2', 1), 403, 'forbidden_scope')
    problem(close(api, 'c2', pid), 403, 'forbidden_scope')
    problem(close(api, 'c2', 99999), 404, 'not_found')
    # IB: thấy khách thuộc cây của mình nhưng không giao dịch thay
    assert api.get('/v1/positions?account_id=1', headers=api.h['ib2']).status_code == 200   # IB trực tiếp của c1
    assert api.get('/v1/positions?account_id=1', headers=api.h['ib1']).status_code == 200   # tổ tiên
    problem(api.get('/v1/positions?account_id=3', headers=api.h['ib2']), 403, 'forbidden_scope')  # c3 không có IB
    problem(order(api, 'ib2', 1), 403, 'forbidden_role')
    problem(close(api, 'ib2', pid), 403, 'forbidden_role')
    assert q(api.tw, "SELECT status FROM positions")[0]['status'] == 'open'
    assert close(api, 'admin', pid).status_code == 200  # admin đóng được


def test_instruments_and_candles_match_contract(api):
    r = api.get('/v1/instruments', headers=api.h['c1'])
    assert r.status_code == 200
    check_list('Instrument', r.json())
    xau = next(i for i in r.json() if i['symbol'] == 'XAU-USD')
    assert xau['contract_size'] == '100.00000000' and xau['margin_rate'] == '0.050000' and xau['commission_per_lot'] == '3.00000000'
    assert api.get('/v1/instruments').status_code == 401
    iid = xau['id']
    t0 = datetime(2026, 1, 1)
    with api.tw['engine'].begin() as c:
        for k in range(5):
            o = D('2000') + k
            c.execute(text("INSERT INTO candles VALUES (:i,'1h',:t,:o,:h,:l,:c,:v,:t)"),
                      {'i': iid, 't': t0 + timedelta(hours=k), 'o': o, 'h': o + 5, 'l': o - 5, 'c': o + 1, 'v': D('10.5') + k})
    r = api.get('/v1/candles?symbol=XAU-USD&timeframe=1h&limit=3', headers=api.h['c1'])
    assert r.status_code == 200
    check_list('Candle', r.json())
    assert [c['time'] for c in r.json()] == [timegm((t0 + timedelta(hours=h)).timetuple()) for h in (2, 3, 4)]  # mới nhất, tăng dần, giây Unix
    assert r.json()[0]['open'] == '2002.0000000000' and r.json()[0]['volume'] == '12.5000000000'
    r = api.get('/v1/candles?symbol=XAU-USD&timeframe=1h&limit=2&before=2026-01-01T03:00:00Z', headers=api.h['c1'])
    assert [c['time'] for c in r.json()] == [timegm((t0 + timedelta(hours=h)).timetuple()) for h in (1, 2)]
    assert api.get('/v1/candles?symbol=XAU-USD&timeframe=4h', headers=api.h['c1']).json() == []
    problem(api.get('/v1/candles?symbol=NOPE&timeframe=1h', headers=api.h['c1']), 404, 'instrument_not_found')
    problem(api.get('/v1/candles?symbol=XAU-USD&timeframe=2h', headers=api.h['c1']), 422, 'validation_error')
    problem(api.get('/v1/candles?symbol=XAU-USD&timeframe=1h&limit=1001', headers=api.h['c1']), 422, 'validation_error')


def _tick(bid, ask, ts=None, stale=None):
    t = {'v': 1, 'type': 'tick', 'symbol': 'XAU-USD', 'ts': now_ms() if ts is None else ts, 'bid': bid, 'ask': ask, 'last': bid}
    if stale is not None:
        t['stale'] = stale
    Draft7Validator({'$ref': '#/definitions/tick', 'definitions': EVENTS['definitions']}).validate(t)  # đúng hợp đồng sự kiện
    return json.dumps(t)


def test_redis_tick_is_primary_source_and_stale_tick_rejected(api):
    fund(api.tw, 'c1', '10000')
    api.app.state.price_provider = None  # dùng nguồn mặc định: Redis rồi DB
    r = api.app.state.redis
    r.set('tick:last:XAU-USD', _tick('2000', '2000.5', stale=True))
    problem(order(api, 'c1', 1), 422, 'price_unavailable')           # stale=true
    r.set('tick:last:XAU-USD', _tick('2000', '2000.5', ts=now_ms() - 120_000))
    problem(order(api, 'c1', 1), 422, 'price_unavailable')           # quá cũ
    r.set('tick:last:XAU-USD', _tick('2001', '2000'))                # bid > ask: giá hỏng
    problem(order(api, 'c1', 1), 422, 'price_unavailable')
    r.set('tick:last:XAU-USD', 'khong-phai-json')
    problem(order(api, 'c1', 1), 422, 'price_unavailable')
    r.set('tick:last:XAU-USD', _tick('2000', '2000.5'))
    o = order(api, 'c1', 1)
    assert o.status_code == 201 and D(o.json()['price']) == D('2000.5')
    assert RedisPriceProvider(r).get_quote('xau-usd').ask == D('2000.5')
    assert RedisPriceProvider(r).get_quote('NOPE') is None


def test_db_candle_fallback_when_no_tick(api):
    fund(api.tw, 'c1', '10000')
    api.app.state.price_provider = None
    prov = DbPriceProvider(api.app.state.engine)
    assert prov.get_quote('XAU-USD') is None  # chưa có nến
    problem(order(api, 'c1', 1), 422, 'price_unavailable')
    iid = q(api.tw, "SELECT id FROM instruments WHERE symbol='XAU-USD'")[0]['id']
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    with api.tw['engine'].begin() as c:
        c.execute(text("INSERT INTO candles VALUES (:i,'1m',:t,2000,2005,1995,2001,3,:a)"), {'i': iid, 't': now.replace(second=0, microsecond=0) - timedelta(minutes=1), 'a': now})
    qt = prov.get_quote('XAU-USD')
    assert qt.bid == qt.ask == D('2001')
    o = order(api, 'c1', 1)
    assert o.status_code == 201 and D(o.json()['price']) == D('2001')
    # nến cũ quá 2 khung + 60s thì không dùng
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE candles SET available_at = available_at - INTERVAL 1 HOUR"))
    problem(order(api, 'c1', 1), 422, 'price_unavailable')


def test_positions_without_price_omit_mark(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000')
    order(api, 'c1', 1)
    api.fake.clear('XAU-USD')
    p = api.get('/v1/positions?account_id=1', headers=api.h['c1']).json()
    check_list('Position', p)
    assert 'mark_price' not in p[0] and 'unrealized_pnl' not in p[0]
    problem(close(api, 'c1', p[0]['id']), 422, 'price_unavailable')


def test_ledger_balance_unrealized_uses_current_price(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')
    order(api, 'c1', 1, qty='0.5')                       # mua @2000.5, phí mở 1.5
    api.fake.set('XAU-USD', '2010', '2010.5')            # mua đóng bằng bid: (2010-2000.5)*0.5*100 = 475
    b = api.get('/v1/ledger/balance?account_id=1', headers=api.h['c1']).json()
    assert (D(b['balance']), D(b['unrealized_pnl']), D(b['equity'])) == (D('9998.5'), D('475'), D('10473.5'))
    api.fake.set('XAU-USD', '2010', '2010.5', stale=True)  # giá cũ: không đoán, tính 0
    assert D(api.get('/v1/ledger/balance?account_id=1', headers=api.h['c1']).json()['unrealized_pnl']) == 0
