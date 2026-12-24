"""Bộ giám sát rủi ro: SL/TP, margin_call, stop_out (số liệu tính tay), lệnh chờ, hoa hồng IB, sổ cái luôn cân bằng."""
import threading
import time
from decimal import Decimal as D

from sqlalchemy import text

from services.api.trading import service as svc
from services.api.trading.monitor import monitor_all, run_loop, run_once
from test_api_trading_env import (api, assert_ledger_balanced, bearer, cash_balance, check, close, fund,  # noqa: F401
                                  infra, make_client, order, platform_balance, q, tw, world)


def mon(api, acct):
    return svc.monitor_account(api.app.state.engine, acct, api.fake)


def setup_two_positions(api):
    """c2 (tài khoản 2) nạp 10000. Mở TST-USD trước (id 1) rồi XAU-USD (id 2), spread 0.
    TST: mua 10 lot @100, contract 10: ký quỹ = 10*10*100*0.1 = 1000, phí 0.
    XAU: mua 0.5 lot @2000: ký quỹ = 0.5*100*2000*0.05 = 5000, phí 0.5*3 = 1.5.
    balance = 10000 - 1.5 = 9998.5, margin_used = 6000."""
    fund(api.tw, 'c2', '10000')
    api.fake.set('TST-USD', '100')
    api.fake.set('XAU-USD', '2000')
    assert order(api, 'c2', 2, symbol='TST-USD', qty='10').json()['position_id'] == 1
    assert order(api, 'c2', 2, symbol='XAU-USD', qty='0.5').json()['position_id'] == 2
    assert [p['margin_used'] for p in q(api.tw, 'SELECT margin_used FROM positions ORDER BY id')] == [D('1000'), D('5000')]
    assert cash_balance(api.tw, 'c2') == D('9998.5')


def acct_status(api, i=2):
    return q(api.tw, 'SELECT status FROM trading_accounts WHERE id=:i', i=i)[0]['status']


def test_margin_call_then_stop_out_at_exact_thresholds(api):
    setup_two_positions(api)
    api.h['c2'] = bearer(api, 'c2')
    # TST giảm còn 90: lãi lỗ TST = (90-100)*10*10 = -1000.
    # equity = 9998.5 + (XAU-2000)*50 - 1000. Margin call khi equity <= 100% * 6000 -> (XAU-2000)*50 <= -2998.5 -> XAU <= 1940.03
    api.fake.set('TST-USD', '90')
    api.fake.set('XAU-USD', '1940.04')   # equity = 9998.5 - 2998 - 1000 = 6000.5 > 6000
    r = mon(api, 2)
    assert r['margin_status'] == 'ok' and r['closed'] == [] and acct_status(api) == 'active'
    api.fake.set('XAU-USD', '1940.03')   # equity = 9998.5 - 2998.5 - 1000 = 6000.0 -> level đúng 100% (biên: <=) -> margin_call
    r = mon(api, 2)
    assert r['margin_status'] == 'margin_call' and r['closed'] == [] and acct_status(api) == 'margin_call'
    # đang margin_call: lệnh mở thêm bị chặn (free margin = equity - margin_used = 0 < ký quỹ + phí)
    api.fake.set('XAU-USD', '1900')
    assert order(api, 'c2', 2, symbol='TST-USD', qty='0.01').status_code == 422
    # Stop-out khi equity <= 50% * 6000 = 3000 -> (XAU-2000)*50 <= -5998.5 -> XAU <= 1880.03
    api.fake.set('XAU-USD', '1880.04')   # equity = 3000.5 > 3000
    r = mon(api, 2)
    assert r['margin_status'] == 'margin_call' and r['closed'] == [] and acct_status(api) == 'margin_call'
    api.fake.set('XAU-USD', '1880.03')   # equity = 3000.0 -> level đúng 50% -> stop_out
    r = mon(api, 2)
    # Thứ tự: lỗ lớn nhất trước. XAU -5998.5 < TST -1000 nên đóng XAU (id 2) trước; sau đó mu = 1000, equity 3000 -> 300% > 50% nên dừng.
    assert [c['id'] for c in r['closed']] == [2] and r['closed'][0]['reason'] == 'stop_out'
    # XAU: gross = (1880.03-2000)*0.5*100 = -5998.5; phí đóng 1.5; realized = -5998.5 - 1.5 - 1.5 = -6001.5
    assert r['closed'][0]['realized_pnl'] == D('-6001.5')
    # balance mới = 9998.5 - 5998.5 - 1.5 = 3998.5; equity = 3998.5 - 1000 = 2998.5; mu = 1000 -> 299.85% -> ok
    assert cash_balance(api.tw, 'c2') == D('3998.5')
    assert r['margin_status'] == 'ok' and acct_status(api) == 'active'
    st = {p['id']: p for p in q(api.tw, 'SELECT id, status, close_reason, close_price, realized_pnl FROM positions')}
    assert st[1]['status'] == 'open' and st[2]['status'] == 'closed' and st[2]['close_reason'] == 'stop_out' and st[2]['close_price'] == D('1880.03')
    assert platform_balance(api.tw, 'platform_pnl') == D('5998.5') and platform_balance(api.tw, 'platform_fees') == D('3')
    assert_ledger_balanced(api.tw)
    # chạy lại không đóng thêm, không ghi thêm gì
    before = (q(api.tw, 'SELECT COUNT(*) n FROM trades')[0]['n'], q(api.tw, 'SELECT COUNT(*) n FROM ledger_entries')[0]['n'])
    r = mon(api, 2)
    assert r['closed'] == [] and before == (q(api.tw, 'SELECT COUNT(*) n FROM trades')[0]['n'], q(api.tw, 'SELECT COUNT(*) n FROM ledger_entries')[0]['n'])
    # giá hồi: trạng thái trở lại active
    api.fake.set('TST-USD', '100')
    assert mon(api, 2)['margin_status'] == 'ok' and acct_status(api) == 'active'


def test_stop_out_closes_all_dangerous_positions_in_loss_order(api):
    setup_two_positions(api)
    # XAU 1800: lỗ (1800-2000)*50 = -10000; TST 80: lỗ (80-100)*10*10 = -2000. equity = 9998.5 - 12000 = -2001.5 -> level âm -> stop_out.
    # Thứ tự lỗ lớn nhất trước: XAU (id 2, -10000) rồi TST (id 1, -2000); sau khi đóng XAU, mu = 1000, equity -2001.5 vẫn <= 500 -> đóng nốt TST.
    api.fake.set('XAU-USD', '1800')
    api.fake.set('TST-USD', '80')
    r = mon(api, 2)
    assert [c['id'] for c in r['closed']] == [2, 1] and {c['reason'] for c in r['closed']} == {'stop_out'}
    assert [c['realized_pnl'] for c in r['closed']] == [D('-10003'), D('-2000')]  # -10000 - 1.5 - 1.5 ; -2000 - 0 - 0
    # balance = 10000 - 1.5 (phí mở) - 10000 - 1.5 (phí đóng) - 2000 = -2003
    assert cash_balance(api.tw, 'c2') == D('-2003')
    assert r['margin_status'] == 'ok' and acct_status(api) == 'active'  # hết vị thế: margin_used = 0
    ids = [t['position_id'] for t in q(api.tw, "SELECT position_id FROM trades WHERE kind='close' ORDER BY id")]
    assert ids == [2, 1]
    assert platform_balance(api.tw, 'platform_pnl') == D('12000') and platform_balance(api.tw, 'platform_fees') == D('3')
    assert_ledger_balanced(api.tw)
    assert mon(api, 2)['closed'] == []


def test_monitor_skips_margin_when_a_price_is_missing_but_still_runs_sl_tp(api):
    setup_two_positions(api)
    api.fake.clear('TST-USD')
    api.fake.set('XAU-USD', '1000')  # lỗ khổng lồ nhưng không có giá TST nên không tính được equity: không cắt bừa
    r = mon(api, 2)
    assert r['margin_status'] is None and r['closed'] == [] and acct_status(api) == 'active'
    api.fake.set('TST-USD', '100')
    assert [c['id'] for c in mon(api, 2)['closed']] == [2, 1]  # có đủ giá thì mới cắt: XAU lỗ nhất trước
    assert_ledger_balanced(api.tw)


def test_sl_tp_buy_positions(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')  # mua entry 2000.5 (ask); đóng bằng bid
    assert order(api, 'c1', 1, qty='0.5', sl='1990', tp='2020').status_code == 201
    # chưa chạm: bid 1990.01 và 2019.99
    for bid in ('1990.01', '2010', '2019.99'):
        api.fake.set('XAU-USD', bid, str(D(bid) + D('0.5')))
        assert mon(api, 1)['closed'] == []
    # SL: bid <= 1990. Đóng ở bid 1990: gross = (1990-2000.5)*50 = -525; phí 1.5+1.5 -> realized -528
    api.fake.set('XAU-USD', '1990', '1990.5')
    r = mon(api, 1)
    assert [(c['reason'], c['price'], c['realized_pnl']) for c in r['closed']] == [('sl', D('1990'), D('-528'))]
    assert cash_balance(api.tw, 'c1') == D('10000') - D('1.5') - D('525') - D('1.5')
    # TP: bid >= 2020
    api.fake.set('XAU-USD', '2000', '2000.5')
    assert order(api, 'c1', 1, qty='0.5', sl='1990', tp='2020').status_code == 201
    api.fake.set('XAU-USD', '2020', '2020.5')
    r = mon(api, 1)  # gross = (2020-2000.5)*50 = 975; realized = 975 - 3 = 972
    assert [(c['reason'], c['price'], c['realized_pnl']) for c in r['closed']] == [('tp', D('2020'), D('972'))]
    assert [p['close_reason'] for p in q(api.tw, 'SELECT close_reason FROM positions ORDER BY id')] == ['sl', 'tp']
    assert_ledger_balanced(api.tw)
    assert mon(api, 1)['closed'] == []


def test_sl_tp_sell_positions_use_ask(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')  # bán entry 2000 (bid); đóng bằng ask. sl 2010 > 2000 > tp 1980
    assert order(api, 'c1', 1, side='sell', qty='0.5', sl='2010', tp='1980').status_code == 201
    for ask in ('2009.99', '1990', '1980.01'):
        api.fake.set('XAU-USD', str(D(ask) - D('0.5')), ask)
        assert mon(api, 1)['closed'] == []
    # bid cao nhưng ask chưa chạm không kích hoạt: bán chỉ nhìn ask
    api.fake.set('XAU-USD', '2011', '2009')
    assert mon(api, 1)['closed'] == []  # bid > ask là giá hỏng: bị coi là không có giá
    api.fake.set('XAU-USD', '2009.5', '2010')  # SL: ask >= 2010. gross = (2010-2000)*50*(-1) = -500
    r = mon(api, 1)
    assert [(c['reason'], c['price'], c['realized_pnl']) for c in r['closed']] == [('sl', D('2010'), D('-503'))]
    api.fake.set('XAU-USD', '2000', '2000.5')
    assert order(api, 'c1', 1, side='sell', qty='0.5', sl='2010', tp='1980').status_code == 201
    api.fake.set('XAU-USD', '1979.5', '1980')  # TP: ask <= 1980. gross = (1980-2000)*50*(-1) = +1000 -> realized 997
    r = mon(api, 1)
    assert [(c['reason'], c['price'], c['realized_pnl']) for c in r['closed']] == [('tp', D('1980'), D('997'))]
    assert_ledger_balanced(api.tw)


def test_concurrent_monitor_and_manual_close_never_double_settle(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000')
    pid = order(api, 'c1', 1, qty='0.5', sl='1990').json()['position_id']
    api.fake.set('XAU-USD', '1985')
    out = []

    def go(f):
        try:
            out.append(f())
        except Exception as e:  # noqa: BLE001
            out.append(e)
    ts = [threading.Thread(target=go, args=(lambda: mon(api, 1),)) for _ in range(3)] + [threading.Thread(target=go, args=(lambda: close(api, 'c1', pid),))]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert q(api.tw, "SELECT COUNT(*) n FROM trades WHERE kind='close'")[0]['n'] == 1
    assert q(api.tw, "SELECT COUNT(*) n FROM ledger_transactions WHERE kind='pnl_settle'")[0]['n'] == 1
    assert_ledger_balanced(api.tw)


def test_ib_commissions_on_close_are_idempotent(api):
    # ib1 (gốc) rebate 8, ib2 (con, IB trực tiếp của c1) rebate 3; c1 đóng 0.5 lot: ib2 = 3*0.5 = 1.5, ib1 = (8-3)*0.5 = 2.5, tổng 4 = 8*0.5
    with api.tw['engine'].begin() as c:
        c.execute(text('UPDATE ib_nodes SET rebate_per_lot=8 WHERE user_id=:u'), {'u': api.tw['ids']['ib1']})
        c.execute(text('UPDATE ib_nodes SET rebate_per_lot=3 WHERE user_id=:u'), {'u': api.tw['ids']['ib2']})
        # tổng hoa hồng 4 phải nằm trong phí thực thu (mở + đóng), nếu không bị chốt chặn cắt theo tỷ lệ: phí 5/lot x 0.5 lot x 2 = 5
        c.execute(text("UPDATE instruments SET commission_per_lot=5 WHERE symbol='XAU-USD'"))
    fund(api.tw, 'c1', '10000')
    fund(api.tw, 'c3', '10000')
    api.fake.set('XAU-USD', '2000')
    for who, acc in (('c1', 1), ('c3', 3)):
        pid = order(api, who, acc, qty='0.5').json()['position_id']
        assert close(api, who, pid).status_code == 200
    rows = q(api.tw, 'SELECT c.ib_user_id, c.lots, c.rate, c.amount, c.status, t.kind FROM commissions c JOIN trades t ON t.id=c.trade_id ORDER BY c.ib_user_id')
    ids = api.tw['ids']
    assert [(r['ib_user_id'], r['lots'], r['rate'], r['amount'], r['status'], r['kind']) for r in rows] == [
        (ids['ib1'], D('0.5'), D('5'), D('2.5'), 'accrued', 'close'), (ids['ib2'], D('0.5'), D('3'), D('1.5'), 'accrued', 'close')]  # c3 không có IB
    tid = q(api.tw, "SELECT id FROM trades WHERE kind='close' ORDER BY id")[0]['id']
    with svc.session(api.app.state.engine) as db:
        assert len(svc.accrue_commissions(db, tid)) == 2  # tính lại cùng kết quả (bản của gói CRM)...
        db.commit()  # ...nhưng UNIQUE (trade_id, ib_user_id) chặn ghi lần hai
    assert q(api.tw, 'SELECT COUNT(*) n FROM commissions')[0]['n'] == 2
    assert_ledger_balanced(api.tw)


def test_pending_limit_and_stop_orders_fill_when_price_touches(api):
    fund(api.tw, 'c1', '20000')  # đủ ký quỹ cho cả hai vị thế khi lệnh thứ hai khớp lúc vị thế đầu đang lỗ 500
    api.fake.set('XAU-USD', '2000', '2000.5')
    eng = api.app.state.engine
    lim = order(api, 'c1', 1, typ='limit', qty='0.5', price='1990', sl='1980')
    assert lim.status_code == 201 and lim.json()['status'] == 'pending'
    check('Order', lim.json())
    stp = order(api, 'c1', 1, side='sell', typ='stop', qty='0.5', price='1980', tp='1970')
    assert stp.json()['status'] == 'pending'
    assert q(api.tw, 'SELECT COUNT(*) n FROM positions')[0]['n'] == 0 and cash_balance(api.tw, 'c1') == D('20000')
    assert svc.scan_pending_orders(eng, api.fake) == []
    api.fake.set('XAU-USD', '1990.5', '1991')   # buy limit 1990: ask 1991 > 1990 chưa chạm
    assert svc.scan_pending_orders(eng, api.fake) == []
    api.fake.set('XAU-USD', '1989', '1990')      # ask 1990 <= 1990: khớp tại ask 1990
    assert svc.scan_pending_orders(eng, api.fake) == [lim.json()['id']]
    p = q(api.tw, 'SELECT * FROM positions')[0]
    assert p['side'] == 'buy' and p['entry_price'] == D('1990') and p['margin_used'] == D('4975') and p['sl'] == D('1980')  # 0.5*100*1990*0.05
    api.fake.set('XAU-USD', '1980', '1980.5')    # sell stop 1980: bid 1980 <= 1980 -> khớp tại bid 1980
    assert svc.scan_pending_orders(eng, api.fake) == [stp.json()['id']]
    assert svc.scan_pending_orders(eng, api.fake) == []  # không khớp hai lần
    assert [(p['side'], p['entry_price']) for p in q(api.tw, 'SELECT side, entry_price FROM positions ORDER BY id')] == [('buy', D('1990')), ('sell', D('1980'))]
    assert {o['status'] for o in q(api.tw, 'SELECT status FROM orders')} == {'filled'}
    assert_ledger_balanced(api.tw)


def test_pending_order_rejected_at_fill_when_margin_missing(api):
    fund(api.tw, 'c1', '100')
    api.fake.set('XAU-USD', '2000')
    o = order(api, 'c1', 1, typ='limit', qty='0.5', price='1990').json()
    api.fake.set('XAU-USD', '1990')
    assert svc.scan_pending_orders(api.app.state.engine, api.fake) == [o['id']]
    r = q(api.tw, 'SELECT status, reject_reason FROM orders')[0]
    assert r['status'] == 'rejected' and r['reject_reason'].startswith('insufficient_margin')
    assert q(api.tw, 'SELECT COUNT(*) n FROM positions')[0]['n'] == 0
    lst = api.get('/v1/orders?account_id=1', headers=api.h['c1']).json()
    check('OrderPage', lst)
    assert lst['items'][0]['status'] == 'rejected'


def test_monitor_does_not_override_suspended_and_run_loop_cuts_in_background(api):
    setup_two_positions(api)
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE trading_accounts SET status='suspended' WHERE id=2"))
    api.fake.set('XAU-USD', '1800')
    api.fake.set('TST-USD', '80')
    eng, stop = api.app.state.engine, threading.Event()
    t = threading.Thread(target=run_loop, args=(eng, api.fake, 0.05, stop))
    t.start()
    try:
        for _ in range(100):
            if q(api.tw, "SELECT COUNT(*) n FROM positions WHERE status='open'")[0]['n'] == 0:
                break
            time.sleep(0.1)
    finally:
        stop.set()
        t.join(10)
    assert q(api.tw, "SELECT COUNT(*) n FROM positions WHERE status='open'")[0]['n'] == 0
    assert acct_status(api) == 'suspended'  # monitor vẫn cắt nhưng không đổi trạng thái do quản trị đặt
    assert cash_balance(api.tw, 'c2') == D('-2003')
    assert run_once(eng, api.fake) == {'filled': [], 'accounts': {}}
    assert monitor_all(eng, api.fake) == {}
    assert_ledger_balanced(api.tw)
