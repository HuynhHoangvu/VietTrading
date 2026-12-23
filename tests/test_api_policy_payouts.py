"""Trần rebate, phí theo sản phẩm có lịch sử, ngưỡng bốn mắt đổi được, hoa hồng không vượt phí thực thu, chi trả theo kỳ vào ví IB. MySQL+Redis thật."""
from decimal import Decimal as D

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance import ledger as fl
from services.api.crm.ib import accrue_commissions
from services.api.crm.ledger import platform_account_id, post
from test_api_crm_env import acct, assert_ledger_ok, bearer, check, infra, make_client, world  # noqa: F401


@pytest.fixture(autouse=True)
def _ledger_invariant(world):
    yield
    assert_ledger_ok(world['engine'])


def H(tc, name):
    c = tc.__dict__.setdefault('_tok', {})
    if name not in c:
        c[name] = bearer(tc, name)
    return c[name]


def one(eng, sql, **kw):
    with eng.connect() as c:
        return c.execute(text(sql), kw).scalar()


def instrument(eng, sym='XAU-USD', fee='3'):
    with eng.begin() as c:
        c.execute(text("INSERT INTO instruments (symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, commission_per_lot, price_source, source_symbol) "
                       "VALUES (:s, :s, 'metal', 100, 0.01, 2, 0.05, 0.025, :f, 'sim', 'X')"), {'s': sym, 'f': fee})
    return one(eng, 'SELECT id FROM instruments WHERE symbol = :s', s=sym)


def closed_trade(w, client, qty, fee, mode='live', iid=None):
    """Vị thế đã đóng của khách với phí thực thu `fee` (một dòng trade đóng). Trả trade_id."""
    eng = w['engine']
    iid = iid or one(eng, 'SELECT MIN(id) FROM instruments')
    with eng.begin() as c:
        if mode == 'demo':
            c.execute(text("INSERT INTO trading_accounts (user_id, currency, mode) VALUES (:u, 'USD', 'demo')"), {'u': w['ids'][client]})
            aid = c.execute(text("SELECT id FROM trading_accounts WHERE user_id = :u AND mode = 'demo'"), {'u': w['ids'][client]}).scalar()
        else:
            aid = c.execute(text("SELECT id FROM trading_accounts WHERE user_id = :u AND mode = 'live'"), {'u': w['ids'][client]}).scalar()
        pid = c.execute(text("INSERT INTO positions (account_id, instrument_id, side, qty, entry_price, margin_used, status, closed_at, close_price, close_reason, realized_pnl) "
                             "VALUES (:a, :i, 'buy', :q, 2000, 100, 'closed', UTC_TIMESTAMP(3), 2010, 'manual', 0)"), {'a': aid, 'i': iid, 'q': qty}).lastrowid
        tid = c.execute(text("INSERT INTO trades (position_id, kind, qty, price, fee) VALUES (:p, 'close', :q, 2010, :f)"), {'p': pid, 'q': qty, 'f': fee}).lastrowid
    return tid


def accrue(w, tid):
    with Session(w['engine']) as s, s.begin():
        return accrue_commissions(s, tid)


def commissions(w, tid):
    with w['engine'].connect() as c:
        return {r[0]: D(r[1]) for r in c.execute(text('SELECT ib_user_id, amount FROM commissions WHERE trade_id = :t'), {'t': tid})}


def fund_fees(w, amount):
    """Phí thực thu trong sổ cái: platform_clearing -a, platform_fees +a (đủ tiền để chi trả)."""
    eng = w['engine']
    fees, clr = platform_account_id(eng, 'platform_fees', 'USD'), platform_account_id(eng, 'platform_clearing', 'USD')
    with Session(eng) as s, s.begin():
        post(s, fl.make_transaction('fee', f'seed-fees-{amount}', [fl.PostingEntry(clr, -D(amount), 'USD'), fl.PostingEntry(fees, D(amount), 'USD')]), ref_type='test', ref_id=1, created_by=w['ids']['admin'])


# ---- bước 1: trần rebate và hoa hồng không vượt phí ----
def test_rebate_cap_on_create_and_edit_and_cap_is_editable(make_client, world):
    tc, ids = make_client(), world['ids']
    r = tc.post('/v1/staff/users', json={'email': 'ibx@example.com', 'full_name': 'Ib X', 'password': 'Passw0rd!new1', 'role': 'ib', 'rebate_per_lot': '7'}, headers=H(tc, 'admin'))
    assert r.status_code == 422 and r.json()['code'] == 'rebate_exceeds_cap'
    bad = tc.patch(f"/v1/ib/nodes/{ids['ib3']}", json={'rebate_per_lot': '6.5', 'reason': 'thử'}, headers=H(tc, 'admin'))
    assert bad.status_code == 422 and bad.json()['code'] == 'rebate_exceeds_cap'
    assert tc.patch(f"/v1/ib/nodes/{ids['ib3']}", json={'rebate_per_lot': '6', 'reason': 'đúng trần'}, headers=H(tc, 'admin')).status_code == 200
    assert tc.put('/v1/policy/settings/ib_max_rebate_per_lot', json={'value': '8', 'reason': 'nâng trần'}, headers=H(tc, 'manager')).status_code == 403
    assert tc.put('/v1/policy/settings/ib_max_rebate_per_lot', json={'value': '8', 'reason': 'nâng trần'}, headers=H(tc, 'admin')).status_code == 200
    assert tc.patch(f"/v1/ib/nodes/{ids['ib3']}", json={'rebate_per_lot': '7', 'reason': 'trần mới'}, headers=H(tc, 'admin')).status_code == 200
    low = tc.put('/v1/policy/settings/ib_max_rebate_per_lot', json={'value': '4', 'reason': 'hạ trần'}, headers=H(tc, 'admin'))
    assert low.status_code == 409 and low.json()['code'] == 'cap_below_existing'  # IB đang hưởng 7
    hist = tc.get('/v1/policy/history', headers=H(tc, 'manager')).json()
    assert [h['subject'] for h in hist['items']][:2] == [f"rebate:{ids['ib3']}", 'setting:ib_max_rebate_per_lot'] and hist['items'][0]['reason'] == 'trần mới'
    assert tc.put('/v1/policy/settings/ib_max_rebate_per_lot', json={'value': 'abc', 'reason': 'sai'}, headers=H(tc, 'admin')).status_code == 422


def test_commission_never_exceeds_fees_collected_and_demo_earns_none(world):
    instrument(world['engine'])
    t_zero = closed_trade(world, 'c1', '2', '0')   # sản phẩm phí 0: không có hoa hồng
    accrue(world, t_zero)
    assert commissions(world, t_zero) == {}
    t_part = closed_trade(world, 'c1', '2', '4')   # 2 lot: hoa hồng đầy đủ = 3*2 + (5-3)*2 = 10 > phí 4 -> thu nhỏ còn đúng 4
    accrue(world, t_part)
    got = commissions(world, t_part)
    assert sum(got.values()) <= D('4') and sum(got.values()) > D('3.99999')
    t_full = closed_trade(world, 'c4', '1', '50')  # c4 thuộc ib1 (rebate 5): phí đủ -> 5 nguyên vẹn
    accrue(world, t_full)
    assert commissions(world, t_full) == {world['ids']['ib1']: D('5')}
    t_demo = closed_trade(world, 'c1', '2', '50', mode='demo')
    accrue(world, t_demo)
    assert commissions(world, t_demo) == {}


# ---- bước 3: phí theo sản phẩm, có lịch sử ----
def test_fee_admin_with_history_and_ranges(make_client, world):
    tc = make_client()
    iid = instrument(world['engine'], 'XAU-USD', '3')
    instrument(world['engine'], 'XAG-USD', '3')
    r = tc.put(f'/v1/policy/fees/{iid}', json={'commission_per_lot': '4.5', 'reason': 'tăng phí vàng'}, headers=H(tc, 'admin'))
    assert r.status_code == 200 and r.json()['commission_per_lot'] == '4.50000000'
    assert one(world['engine'], 'SELECT commission_per_lot FROM instruments WHERE id = :i', i=iid) == D('4.5')
    for body in ({'commission_per_lot': '-1', 'reason': 'sai'}, {'commission_per_lot': '1001', 'reason': 'sai'}, {'commission_per_lot': 'x', 'reason': 'sai'}):
        assert tc.put(f'/v1/policy/fees/{iid}', json=body, headers=H(tc, 'admin')).status_code == 422
    assert tc.put(f'/v1/policy/fees/{iid}', json={'commission_per_lot': '1', 'reason': 'x'}, headers=H(tc, 'admin')).status_code == 422  # lý do >= 3 ký tự
    assert tc.put(f'/v1/policy/fees/{iid}', json={'commission_per_lot': '2', 'reason': 'thử manager'}, headers=H(tc, 'manager')).status_code == 403
    g = tc.put('/v1/policy/fees', json={'grp': 'metal', 'commission_per_lot': '2', 'reason': 'đồng giá kim loại'}, headers=H(tc, 'admin')).json()
    assert g['changed'] == 2
    page = tc.get('/v1/policy/fees', params={'grp': 'metal'}, headers=H(tc, 'manager')).json()
    assert {i['commission_per_lot'] for i in page['items']} == {'2.00000000'}
    hist = tc.get('/v1/policy/history', params={'prefix': 'fee:XAU'}, headers=H(tc, 'risk' if False else 'admin')).json()['items']
    assert [(h['old_value'], h['new_value']) for h in hist] == [('4.50000000', '2.00000000'), ('3.00000000', '4.50000000')]
    assert tc.get('/v1/policy/fees', headers=H(tc, 'c1')).status_code == 403


# ---- ngưỡng bốn mắt đổi được từ trang quy định ----
def test_four_eyes_threshold_is_a_setting(make_client, world):
    tc = make_client()
    with world['engine'].begin() as c:
        uid = c.execute(text("INSERT INTO users (email, password_hash, full_name, role) SELECT 'risk1@example.com', password_hash, 'R', 'risk' FROM users WHERE id = 1")).lastrowid
    world['ids']['risk1'] = uid
    r = tc.post('/v1/funding-requests', json={'account_id': acct(world, 'c1'), 'kind': 'deposit', 'amount': '600'}, headers={**H(tc, 'c1'), 'Idempotency-Key': 'req-fe-600-0001'})
    rid = r.json()['id']
    dec = lambda k: tc.post(f'/v1/funding-requests/{rid}/decision', json={'decision': 'approve'}, headers={**H(tc, 'risk1'), 'Idempotency-Key': k})
    assert tc.put('/v1/policy/settings/four_eyes_usd', json={'value': '500', 'reason': 'siết ngưỡng'}, headers=H(tc, 'admin')).status_code == 200
    b = dec('dec-fe-0000001')
    assert b.status_code == 403 and b.json()['code'] == 'four_eyes_required' and '500' in b.json()['detail']
    tc.put('/v1/policy/settings/four_eyes_usd', json={'value': '1000', 'reason': 'nới ngưỡng'}, headers=H(tc, 'admin'))
    assert dec('dec-fe-0000002').status_code == 200


# ---- bước 2: chốt kỳ, duyệt bởi người khác, ghi sổ vào ví IB ----
def make_accrued(world):
    instrument(world['engine'])
    t1 = closed_trade(world, 'c4', '1', '50')   # ib1: 5
    t2 = closed_trade(world, 'c1', '1', '50')   # ib2: 3, ib1: 2
    accrue(world, t1)
    accrue(world, t2)
    return t1, t2


def test_period_close_approve_pays_ib_wallets_once(make_client, world):
    tc, ids = make_client(), world['ids']
    make_accrued(world)
    today = one(world['engine'], 'SELECT DATE(UTC_TIMESTAMP())').isoformat()
    body = {'from': today, 'to': today}
    assert tc.post('/v1/commission-periods', json=body, headers=H(tc, 'ib1')).status_code == 403
    p = tc.post('/v1/commission-periods', json=body, headers=H(tc, 'manager'))
    assert p.status_code == 201 and p.json()['total_amount'] == '10.00000000' and p.json()['ib_count'] == 2
    pid = p.json()['id']
    assert tc.post('/v1/commission-periods', json=body, headers=H(tc, 'manager')).status_code == 422  # đã chốt hết, không chốt hai lần
    assert tc.post(f'/v1/commission-periods/{pid}/approve', headers=H(tc, 'manager')).status_code == 403  # không tự duyệt kỳ mình chốt
    fund_fees(world, '4')
    short = tc.post(f'/v1/commission-periods/{pid}/approve', headers=H(tc, 'admin'))
    assert short.status_code == 422 and short.json()['code'] == 'insufficient_fees'
    fund_fees(world, '100')
    ok = tc.post(f'/v1/commission-periods/{pid}/approve', headers=H(tc, 'admin'))
    assert ok.status_code == 200 and ok.json()['status'] == 'paid' and {l['full_name']: l['amount'] for l in ok.json()['lines']} == {'IB1': '7.00000000', 'IB2': '3.00000000'}
    assert tc.post(f'/v1/commission-periods/{pid}/approve', headers=H(tc, 'admin')).status_code == 409  # không trả hai lần
    assert tc.get('/v1/ib/wallet', headers=H(tc, 'ib1')).json()['balance'] == '7.00000000'
    assert tc.get('/v1/ib/wallet', headers=H(tc, 'ib2')).json()['paid_total'] == '3.00000000'
    assert one(world['engine'], "SELECT COUNT(*) FROM commissions WHERE status = 'paid' AND ledger_transaction_id IS NOT NULL") == 3
    assert tc.get('/v1/commission-periods', headers=H(tc, 'ib1')).status_code == 403


def test_period_cancel_returns_commissions_to_open(make_client, world):
    tc = make_client()
    make_accrued(world)
    today = one(world['engine'], 'SELECT DATE(UTC_TIMESTAMP())').isoformat()
    pid = tc.post('/v1/commission-periods', json={'from': today, 'to': today}, headers=H(tc, 'manager')).json()['id']
    assert tc.get('/v1/commission-periods', headers=H(tc, 'manager')).json()['unassigned_count'] == 0
    assert tc.post(f'/v1/commission-periods/{pid}/cancel', headers=H(tc, 'admin')).status_code == 200
    assert tc.get('/v1/commission-periods', headers=H(tc, 'manager')).json()['unassigned_count'] == 3
    assert tc.post(f'/v1/commission-periods/{pid}/approve', headers=H(tc, 'admin')).status_code == 409


def test_tai_khoan_demo_chi_xem(make_client, world, monkeypatch):
    tc = make_client()
    em = one(world['engine'], "SELECT email FROM users WHERE role = 'admin' LIMIT 1")
    monkeypatch.setenv('DEMO_READONLY_EMAILS', em)
    h = H(tc, 'admin')
    assert tc.get('/v1/policy/settings', headers=h).status_code == 200
    r = tc.put('/v1/policy/settings/ib_max_rebate_per_lot', json={'value': '9', 'reason': 'thử'}, headers=h)
    assert r.status_code == 403 and r.json()['code'] == 'demo_readonly'
    monkeypatch.delenv('DEMO_READONLY_EMAILS')
    assert tc.put('/v1/policy/settings/ib_max_rebate_per_lot', json={'value': '9', 'reason': 'thử'}, headers=h).status_code == 200
