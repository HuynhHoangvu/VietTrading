"""Tiền ảo demo: POST /demo/fund-account và /demo/reset-account. Bút toán kép từ quỹ demo, idempotent, giới hạn, chỉ tài khoản demo;
cùng với khẳng định 'chế độ DEMO': không có đường code nào đặt lệnh ra ngoài."""
import re
import socket
from decimal import Decimal as D
from pathlib import Path

from jsonschema import Draft202012Validator

from services.api.trading import service as svc
from test_api_market_env import add_instr, assert_ledger_balanced, bearer, cash_balance, check, close, fund, order, platform_balance, q  # noqa: F401
from test_api_market_env import api, infra, make_client, tw, world  # noqa: F401

import pytest
from decimal import Decimal
from sqlalchemy import text


@pytest.fixture(autouse=True)
def demo_accounts(api):
    """Tài khoản mới mặc định là Live; các test ở đây kiểm tiền ảo nên đặt mọi tài khoản về demo (ví tiền ảo: client_cash_demo)."""
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE trading_accounts SET mode='demo'"))


def cash_balance(tw, client: str) -> Decimal:  # noqa: F811  ví tiền ảo, không phải ví Live
    with tw['engine'].connect() as c:
        return D(c.execute(text("SELECT COALESCE(SUM(e.amount),0) FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.ledger_account_id "
                                "WHERE a.kind='client_cash_demo' AND a.owner_user_id=:u"), {'u': tw['ids'][client]}).scalar_one())


def fund(tw, client: str, amount):  # noqa: F811  nạp thẳng vào ví tiền ảo bằng bút toán kép
    from libs.finance import ledger as fled
    with tw['engine'].begin() as c:
        uid = tw['ids'][client]
        c.execute(text("INSERT IGNORE INTO ledger_accounts (owner_user_id, kind, currency) VALUES (:u, 'client_cash_demo', 'USD')"), {'u': uid})
        cash = c.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id=:u AND kind='client_cash_demo'"), {'u': uid}).scalar_one()
        clr = c.execute(text("SELECT id FROM ledger_accounts WHERE kind='platform_clearing'")).scalar_one()
        tx = fled.deposit(f'dep-{client}-{amount}', cash, clr, amount)
        tid = c.execute(text("INSERT INTO ledger_transactions (idempotency_key, kind) VALUES (:k, 'deposit')"), {'k': tx.idempotency_key}).lastrowid
        for e in tx.entries:
            c.execute(text("INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount) VALUES (:t,:a,:m)"), {'t': tid, 'a': e.account_id, 'm': e.amount})

# Đề nghị đưa vào contracts/openapi.yaml (hợp đồng chưa có): DemoFundResult và DemoResetResult
DEC = {'type': 'string', 'pattern': r'^-?[0-9]+(\.[0-9]+)?$'}
QUOTA = {'received_total': DEC, 'limit': DEC, 'remaining': DEC}
FUND_RESULT = {'type': 'object', 'required': ['account_id', 'amount', 'balance', 'received_total', 'limit', 'remaining', 'ledger_transaction_id'],
               'properties': {'account_id': {'type': 'integer'}, 'amount': DEC, 'balance': DEC, **QUOTA, 'ledger_transaction_id': {'type': 'integer'}},
               'additionalProperties': False}
RESET_RESULT = {'type': 'object', 'required': ['account_id', 'balance', 'received_total', 'limit', 'remaining', 'orders_deleted', 'positions_deleted', 'ledger_transaction_id'],
                'properties': {'account_id': {'type': 'integer'}, 'balance': DEC, **QUOTA, 'orders_deleted': {'type': 'integer'}, 'positions_deleted': {'type': 'integer'},
                               'ledger_transaction_id': {'type': 'integer'}}, 'additionalProperties': False}
STATUS_RESULT = {'type': 'object', 'required': ['account_id', 'received_total', 'limit', 'remaining'], 'properties': {'account_id': {'type': 'integer'}, **QUOTA},
                 'additionalProperties': False}


def client(make_client, tw, **cfg):
    from test_api_trading_env import FakePriceProvider
    tc = make_client(rl_login_ip=10000, rl_login_email=10000, **cfg)
    tc.app.state.price_provider = tc.fake = FakePriceProvider()
    tc.tw, tc.h = tw, {n: bearer(tc, n) for n in ('c1', 'c2', 'admin', 'ib2')}
    return tc


def status(api, who='c1', acct=1):
    r = api.get(f'/v1/demo/fund-status?account_id={acct}', headers=api.h[who])
    assert r.status_code == 200, r.text
    Draft202012Validator(STATUS_RESULT).validate(r.json())
    return {k: D(v) for k, v in r.json().items() if k != 'account_id'}


def fund_req(api, who='c1', acct=1, key='fund-key-00001'):
    return api.post('/v1/demo/fund-account', json={'account_id': acct}, headers={**api.h[who], 'Idempotency-Key': key})


def reset_req(api, who='c1', acct=1, key='reset-key-0001'):
    return api.post('/v1/demo/reset-account', json={'account_id': acct}, headers={**api.h[who], 'Idempotency-Key': key})


def problem(r, status, code):
    assert r.status_code == status, r.text
    check('Problem', r.json())
    assert r.json()['code'] == code, r.json()


def fund_balance(tw):
    return D(q(tw, "SELECT COALESCE(SUM(e.amount),0) AS b FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.ledger_account_id WHERE a.kind='demo_fund'")[0]['b'])


def test_fund_posts_double_entry_from_demo_fund(api):
    r = fund_req(api)
    assert r.status_code == 200, r.text
    Draft202012Validator(FUND_RESULT).validate(r.json())
    j = r.json()
    assert (D(j['amount']), D(j['balance']), D(j['received_total']), D(j['limit']), D(j['remaining'])) == (D(10000), D(10000), D(10000), D(10000), D(0))
    assert status(api) == {'received_total': D(10000), 'limit': D(10000), 'remaining': D(0)}
    assert cash_balance(api.tw, 'c1') == D(10000) and fund_balance(api.tw) == D(-10000)  # nguồn là quỹ demo, không chèn số dư tay
    tx = q(api.tw, 'SELECT * FROM ledger_transactions')
    assert len(tx) == 1 and tx[0]['kind'] == 'adjustment' and tx[0]['id'] == j['ledger_transaction_id'] and tx[0]['created_by'] == api.tw['ids']['c1']
    assert q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_entries')[0]['n'] == 2
    assert q(api.tw, "SELECT COUNT(*) AS n FROM ledger_accounts WHERE kind='demo_fund'")[0]['n'] == 1
    assert_ledger_balanced(api.tw)
    # hiện trong sao kê và số dư của khách
    assert D(api.get('/v1/ledger/balance?account_id=1', headers=api.h['c1']).json()['balance']) == D(10000)
    ent = api.get('/v1/ledger/entries?account_id=1', headers=api.h['c1']).json()
    check('LedgerPage', ent)
    assert ent['items'][0]['kind'] == 'adjustment' and D(ent['items'][0]['amount']) == D(10000)


def test_same_key_does_not_double_even_after_redis_replay_cache_is_gone(api):
    r1 = fund_req(api, key='fund-key-same')
    r2 = fund_req(api, key='fund-key-same')
    assert r1.json() == r2.json() and r2.headers.get('Idempotent-Replayed') == 'true'
    api.app.state.redis.flushdb()  # mất bộ nhớ phản hồi: tầng sổ cái vẫn chặn cấp đôi (khoá bút toán duy nhất)
    api.h['c1'] = bearer(api, 'c1')
    r3 = fund_req(api, key='fund-key-same')
    assert r3.status_code == 200 and r3.json()['ledger_transaction_id'] == r1.json()['ledger_transaction_id']
    assert cash_balance(api.tw, 'c1') == D(10000) and q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_transactions')[0]['n'] == 1
    problem(api.post('/v1/demo/fund-account', json={'account_id': 1}, headers=api.h['c1']), 422, 'idempotency_key_required')


def test_cap_10000_last_claim_truncated_then_limit_reached(make_client, tw):
    tc = client(make_client, tw, demo_fund_amount=4000, demo_fund_min_interval=0)
    got = []
    for i in range(1, 4):
        r = fund_req(tc, key=f'fund-key-000{i}')
        assert r.status_code == 200, r.text
        Draft202012Validator(FUND_RESULT).validate(r.json())
        got.append((D(r.json()['amount']), D(r.json()['received_total']), D(r.json()['remaining'])))
    # 4000, 4000, rồi lần cuối bị cắt đúng phần còn lại 2000 (không phải 4000)
    assert got == [(D(4000), D(4000), D(6000)), (D(4000), D(8000), D(2000)), (D(2000), D(10000), D(0))]
    r = fund_req(tc, key='fund-key-0004')
    problem(r, 422, 'demo_fund_limit_reached')
    assert '10000' in r.json()['detail']
    assert cash_balance(tw, 'c1') == D(10000) and fund_balance(tw) == D(-10000)
    assert status(tc) == {'received_total': D(10000), 'limit': D(10000), 'remaining': D(0)}
    assert_ledger_balanced(tw)


def test_parallel_claims_never_exceed_cap(make_client, tw):
    from concurrent.futures import ThreadPoolExecutor
    tc = client(make_client, tw, demo_fund_amount=3000, demo_fund_min_interval=0)
    for rnd in range(2):  # hai vòng, mỗi vòng 5 luồng cùng lúc; vòng 2 chỉ còn lỗi
        with ThreadPoolExecutor(5) as ex:
            rs = list(ex.map(lambda i: fund_req(tc, key=f'fund-par-{rnd}-{i:04d}'), range(5)))
        ok = [r for r in rs if r.status_code == 200]
        bad = [r for r in rs if r.status_code != 200]
        assert all(r.status_code == 422 and r.json()['code'] == 'demo_fund_limit_reached' for r in bad), [r.text for r in bad]
        assert cash_balance(tw, 'c1') <= D(10000)
        if rnd == 0:
            assert sorted(D(r.json()['amount']) for r in ok) == [D(1000), D(3000), D(3000), D(3000)] and len(bad) == 1  # 3000*3 + 1000 cắt
        else:
            assert ok == []
    assert cash_balance(tw, 'c1') == D(10000) and fund_balance(tw) == D(-10000) and status(tc)['remaining'] == 0
    assert_ledger_balanced(tw)


def test_trading_profit_does_not_count_against_cap(api):
    assert fund_req(api).status_code == 200
    api.fake.set('XAU-USD', '2000', '2000.5')
    pid = order(api, 'c1', 1, qty='0.5').json()['position_id']
    api.fake.set('XAU-USD', '2050', '2050.5')
    assert close(api, 'c1', pid).status_code == 200  # lãi: (2050-2000.5)*0.5*100 = 2475, trừ phí 1.5 + 1.5 -> số dư 10000 + 2472 = 12472
    assert cash_balance(api.tw, 'c1') == D('12472')
    assert status(api) == {'received_total': D(10000), 'limit': D(10000), 'remaining': D(0)}  # lãi không làm đổi tổng đã nhận
    problem(fund_req(api, key='fund-key-0002'), 422, 'demo_fund_limit_reached')


def test_reset_restarts_the_allowance(make_client, tw):
    tc = client(make_client, tw, demo_fund_amount=4000, demo_fund_min_interval=0)
    for i in range(3):
        assert fund_req(tc, key=f'fund-key-100{i}').status_code == 200
    problem(fund_req(tc, key='fund-key-1009'), 422, 'demo_fund_limit_reached')
    r = reset_req(tc, key='reset-key-1000')
    assert r.status_code == 200, r.text
    # sau đặt lại: số dư = lần cấp lại 4000, kỳ nhận mới bắt đầu từ bút toán đó (nhận 4000 / 10000)
    assert (D(r.json()['balance']), D(r.json()['received_total']), D(r.json()['remaining'])) == (D(4000), D(4000), D(6000))
    assert status(tc) == {'received_total': D(4000), 'limit': D(10000), 'remaining': D(6000)}
    assert D(fund_req(tc, key='fund-key-1010').json()['amount']) == D(4000)
    assert D(fund_req(tc, key='fund-key-1011').json()['amount']) == D(2000)  # cắt phần còn lại
    problem(fund_req(tc, key='fund-key-1012'), 422, 'demo_fund_limit_reached')
    assert cash_balance(tw, 'c1') == D(10000)
    assert_ledger_balanced(tw)


def test_fund_status_scope_and_live(api):
    assert api.get('/v1/demo/fund-status?account_id=1').status_code == 401
    assert api.get('/v1/demo/fund-status?account_id=1', headers=api.h['c2']).status_code == 403
    assert api.get('/v1/demo/fund-status?account_id=999', headers=api.h['c1']).status_code == 404


def test_rate_limit_between_grants(make_client, tw):
    api = client(make_client, tw, demo_fund_amount=1000)
    assert fund_req(api, key='fund-key-0001').status_code == 200
    r = fund_req(api, key='fund-key-0002')  # mặc định 30 giây giữa hai lần
    problem(r, 429, 'rate_limited')
    assert 1 <= int(r.headers['Retry-After']) <= 30
    assert cash_balance(api.tw, 'c1') == D(1000)


def test_scope_roles_live_and_closed_accounts(api):
    problem(fund_req(api, who='c2', acct=1, key='fund-key-0003'), 403, 'forbidden_scope')  # tài khoản của khách khác
    problem(fund_req(api, who='ib2', acct=1, key='fund-key-0004'), 403, 'forbidden_role')
    problem(fund_req(api, acct=999, key='fund-key-0005'), 404, 'not_found')
    assert api.post('/v1/demo/fund-account', json={'account_id': 1}, headers={'Idempotency-Key': 'fund-key-0006'}).status_code == 401
    with api.tw['engine'].begin() as c:
        from sqlalchemy import text
        c.execute(text("UPDATE trading_accounts SET mode='live' WHERE id=1"))
    problem(fund_req(api, key='fund-key-0007'), 403, 'forbidden_scope')  # tài khoản live: không nhận tiền ảo
    problem(reset_req(api, key='reset-key-0007'), 403, 'forbidden_scope')
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE trading_accounts SET mode='demo', status='closed' WHERE id=1"))
    problem(fund_req(api, key='fund-key-0008'), 422, 'account_not_tradable')
    assert q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_transactions')[0]['n'] == 0
    assert fund_req(api, who='admin', key='fund-key-0009').status_code == 422  # admin cũng không cấp cho tài khoản đã đóng


def test_fund_then_trade_with_virtual_money(api):
    assert fund_req(api).status_code == 200
    api.fake.set('XAU-USD', '2000', '2000.5')
    assert order(api, 'c1', 1, qty='0.5').status_code == 201
    assert D(api.get('/v1/ledger/balance?account_id=1', headers=api.h['c1']).json()['margin_used']) == D('5001.25')
    assert_ledger_balanced(api.tw)


def test_reset_clears_trading_and_regrants_via_ledger(api):
    assert fund_req(api).status_code == 200
    api.fake.set('XAU-USD', '2000', '2000.5')
    assert order(api, 'c1', 1, qty='0.5').status_code == 201  # vị thế mở, phí 1.5 -> cash 9998.5
    assert order(api, 'c1', 1, typ='limit', price='1990', qty='0.1').status_code == 201
    assert cash_balance(api.tw, 'c1') == D('9998.5')
    r = reset_req(api)
    assert r.status_code == 200, r.text
    Draft202012Validator(RESET_RESULT).validate(r.json())
    assert (r.json()['orders_deleted'], r.json()['positions_deleted'], D(r.json()['balance'])) == (2, 1, D(10000))
    for t in ('orders', 'positions', 'trades'):
        assert q(api.tw, f'SELECT COUNT(*) AS n FROM {t}')[0]['n'] == 0
    # quỹ demo: cấp 10000, nhận lại 9998.5, cấp lại 10000 => -10001.5; phí 1.5 vẫn ở platform_fees. Sổ cái chỉ thêm, luôn cân.
    assert cash_balance(api.tw, 'c1') == D(10000) and fund_balance(api.tw) == D('-10001.5') and platform_balance(api.tw, 'platform_fees') == D('1.5')
    kinds = q(api.tw, "SELECT idempotency_key FROM ledger_transactions WHERE idempotency_key LIKE 'demo-reset:%' ORDER BY id")
    assert [k['idempotency_key'].rsplit(':', 1)[1] for k in kinds] == ['sweep', 'grant']
    assert_ledger_balanced(api.tw)
    # lặp lại cùng khoá: không thêm bút toán
    n = q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_transactions')[0]['n']
    api.app.state.redis.flushdb()
    api.h['c1'] = bearer(api, 'c1')
    r2 = reset_req(api)
    assert r2.status_code == 200 and q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_transactions')[0]['n'] == n
    # bút toán cấp lại là mốc kỳ mới: đã nhận 10000 / 10000 (chỉ đếm từ bút toán đó)
    assert (D(r.json()['received_total']), D(r.json()['remaining'])) == (D(10000), D(0))
    assert q(api.tw, "SELECT COUNT(*) AS n FROM ledger_transactions WHERE idempotency_key LIKE 'demo-fund:%'")[0]['n'] == 1


def test_reset_handles_negative_balance_zero_balance_and_margin_call(api):
    from sqlalchemy import text
    # số dư 0 (chưa nhận tiền): chỉ có bút toán cấp, không có bút toán hoàn
    assert reset_req(api, key='reset-key-0001').status_code == 200
    assert q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_transactions WHERE idempotency_key LIKE :p', p='%:sweep')[0]['n'] == 0 and cash_balance(api.tw, 'c1') == D(10000)
    # lỗ vượt số dư (âm): hoàn bù từ quỹ
    fund(api.tw, 'c1', '5')  # không liên quan: dựng số âm bằng bút toán phí trực tiếp qua sổ cái
    with api.tw['engine'].begin() as c:
        from libs.finance import ledger as fled
        cash = c.execute(text("SELECT id FROM ledger_accounts WHERE kind='client_cash_demo'")).scalar_one()
        fees = c.execute(text("SELECT id FROM ledger_accounts WHERE kind='platform_fees'")).scalar_one()
        tx = fled.fee('t-neg', cash, fees, D('20000'))
        tid = c.execute(text("INSERT INTO ledger_transactions (idempotency_key, kind) VALUES ('t-neg','fee')")).lastrowid
        for e in tx.entries:
            c.execute(text('INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount) VALUES (:t,:a,:m)'), {'t': tid, 'a': e.account_id, 'm': e.amount})
        c.execute(text("UPDATE trading_accounts SET status='margin_call' WHERE id=1"))
    assert cash_balance(api.tw, 'c1') == D(10005) - D(20000)
    assert reset_req(api, key='reset-key-0002').status_code == 200
    assert cash_balance(api.tw, 'c1') == D(10000) and q(api.tw, 'SELECT status FROM trading_accounts WHERE id=1')[0]['status'] == 'active'
    assert_ledger_balanced(api.tw)


def test_reset_scope(api):
    problem(reset_req(api, who='c2', key='reset-key-0003'), 403, 'forbidden_scope')
    problem(reset_req(api, who='ib2', key='reset-key-0004'), 403, 'forbidden_role')


# ---------- chế độ DEMO: không có đường nào ra sàn ngoài ----------
def test_order_flow_makes_no_outbound_network_calls(api, monkeypatch):
    """Chặn mọi kết nối socket ra ngoài loopback (MySQL/Redis của test chạy ở 127.0.0.1), rồi chạy trọn luồng nhận tiền, đặt, hủy, đóng, đặt lại và đọc sổ lệnh mô phỏng."""
    attempts = []
    real = socket.socket.connect

    def guard(self, address, *a, **k):
        host = address[0] if isinstance(address, tuple) else address
        if host not in ('127.0.0.1', '::1', 'localhost'):
            attempts.append(address)
            raise OSError('mạng ngoài bị chặn trong test')
        return real(self, address, *a, **k)
    monkeypatch.setattr(socket.socket, 'connect', guard)
    assert fund_req(api).status_code == 200
    api.fake.set('XAU-USD', '2000', '2000.5')
    pid = order(api, 'c1', 1, qty='0.5').json()['position_id']
    oid = order(api, 'c1', 1, typ='limit', price='1990', qty='0.1').json()['id']
    assert api.post(f'/v1/orders/{oid}/cancel', headers={**api.h['c1'], 'Idempotency-Key': 'cancel-key-0001'}).status_code == 200
    assert close(api, 'c1', pid).status_code == 200
    assert api.get('/v1/market/orderbook?symbol=XAU-USD', headers=api.h['c1']).status_code == 200
    assert api.get('/v1/market/trades?symbol=XAU-USD', headers=api.h['c1']).status_code == 200
    assert reset_req(api).status_code == 200
    assert attempts == []


def test_no_code_path_places_orders_on_an_exchange():
    """Quét mã nguồn dịch vụ: không có đường dẫn API đặt/huỷ lệnh của sàn, chỉ có GET dữ liệu công khai."""
    root = Path(__file__).parent.parent / 'services'
    bad = re.compile(r'/api/v5/(trade|account|asset|finance)|order-algo|/private/|api[_-]?secret|OK-ACCESS|createOrder|create_order', re.I)
    hits = []
    for sub in ('api', 'collector', 'gateway'):
        for f in (root / sub).rglob('*'):
            if f.suffix in ('.py', '.go') and not f.name.endswith(('_test.go',)) and '__pycache__' not in f.parts:
                for i, line in enumerate(f.read_text(encoding='utf-8', errors='ignore').splitlines(), 1):
                    if bad.search(line):
                        hits.append(f'{f.relative_to(root)}:{i}: {line.strip()[:100]}')
    assert hits == [], hits
