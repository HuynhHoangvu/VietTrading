"""POST /orders/{id}/cancel: chỉ lệnh chờ của chính chủ, idempotent, 409/404, sổ cái cân và không đổi."""
from decimal import Decimal as D

from services.api.trading import service as svc
from test_api_market_env import add_instr, assert_ledger_balanced, bearer, cash_balance, check, fund, order, q  # noqa: F401
from test_api_market_env import api, infra, make_client, tw, world  # noqa: F401


def cancel(api, who, oid, key='cancel-key-0001'):
    return api.post(f'/v1/orders/{oid}/cancel', headers={**api.h[who], 'Idempotency-Key': key})


def problem(r, status, code):
    assert r.status_code == status, r.text
    assert r.headers['content-type'].startswith('application/problem+json')
    check('Problem', r.json())
    assert r.json()['code'] == code


def pending(api, who='c1', acct=1, **kw):
    api.fake.set('XAU-USD', '2000', '2000.5')
    r = order(api, who, acct, typ='limit', price=kw.pop('price', '1990'), qty=kw.pop('qty', '0.5'), **kw)
    assert r.status_code == 201 and r.json()['status'] == 'pending', r.text
    return r.json()['id']


def test_cancel_pending_limit_releases_nothing_and_ledger_unchanged(api):
    fund(api.tw, 'c1', '10000')
    oid = pending(api)
    before = cash_balance(api.tw, 'c1')
    n_tx = q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_transactions')[0]['n']
    r = cancel(api, 'c1', oid)
    assert r.status_code == 200, r.text
    check('Order', r.json())
    assert r.json()['status'] == 'cancelled' and r.json()['id'] == oid
    # lệnh chờ không giữ ký quỹ (ký quỹ chỉ tính lúc khớp): hủy không đổi số dư, không thêm bút toán, không có vị thế
    assert cash_balance(api.tw, 'c1') == before == D('10000')
    assert q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_transactions')[0]['n'] == n_tx
    assert q(api.tw, 'SELECT COUNT(*) AS n FROM positions')[0]['n'] == 0
    assert_ledger_balanced(api.tw)
    g = api.get('/v1/orders?account_id=1', headers=api.h['c1']).json()
    assert g['items'][0]['status'] == 'cancelled'
    # ký quỹ khả dụng không đổi sau hủy
    b = api.get('/v1/ledger/balance?account_id=1', headers=api.h['c1']).json()
    assert D(b['free_margin']) == D('10000') and D(b['margin_used']) == 0


def test_cancelled_order_never_fills_even_when_price_hits(api):
    fund(api.tw, 'c1', '10000')
    oid = pending(api)
    assert cancel(api, 'c1', oid).status_code == 200
    api.fake.set('XAU-USD', '1985', '1989')  # ask 1989 <= 1990: nếu còn chờ thì đã khớp
    assert svc.scan_pending_orders(api.app.state.engine, api.fake) == []
    assert q(api.tw, 'SELECT COUNT(*) AS n FROM positions')[0]['n'] == 0
    assert q(api.tw, 'SELECT status FROM orders WHERE id=:i', i=oid)[0]['status'] == 'cancelled'


def test_idempotent_same_key_replays_and_other_key_is_409(api):
    fund(api.tw, 'c1', '10000')
    oid = pending(api)
    r1 = cancel(api, 'c1', oid, 'cancel-key-aaaa')
    r2 = cancel(api, 'c1', oid, 'cancel-key-aaaa')
    assert r1.status_code == r2.status_code == 200 and r1.json() == r2.json() and r2.headers.get('Idempotent-Replayed') == 'true'
    problem(cancel(api, 'c1', oid, 'cancel-key-bbbb'), 409, 'order_not_cancellable')  # khoá khác: đã hủy rồi
    assert q(api.tw, 'SELECT COUNT(*) AS n FROM ledger_transactions WHERE kind=\'adjustment\'')[0]['n'] == 0


def test_filled_and_rejected_orders_are_not_cancellable_and_unknown_is_404(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')
    filled = order(api, 'c1', 1, qty='0.5').json()
    assert filled['status'] == 'filled'
    problem(cancel(api, 'c1', filled['id']), 409, 'order_not_cancellable')
    rej = order(api, 'c1', 1, qty='500')  # vượt max_qty -> rejected, vẫn có bản ghi
    assert rej.status_code == 422
    rid = q(api.tw, "SELECT id FROM orders WHERE status='rejected'")[0]['id']
    problem(cancel(api, 'c1', rid, 'cancel-key-0002'), 409, 'order_not_cancellable')
    problem(cancel(api, 'c1', 999999, 'cancel-key-0003'), 404, 'order_not_found')
    assert cash_balance(api.tw, 'c1') == D('10000') - D('1.5')  # không bút toán mới
    assert_ledger_balanced(api.tw)


def test_scope_owner_admin_ib_other_client(api):
    fund(api.tw, 'c1', '10000')
    oid = pending(api)
    problem(cancel(api, 'c2', oid, 'cancel-key-0004'), 403, 'forbidden_scope')  # khách khác
    problem(cancel(api, 'ib2', oid, 'cancel-key-0005'), 403, 'forbidden_role')  # IB nhìn thấy khách nhưng không giao dịch thay
    assert q(api.tw, 'SELECT status FROM orders WHERE id=:i', i=oid)[0]['status'] == 'pending'
    assert cancel(api, 'admin', oid, 'cancel-key-0006').status_code == 200  # admin hủy được
    assert api.post(f'/v1/orders/{oid}/cancel', headers=api.h['c1']).status_code == 422  # thiếu Idempotency-Key
    assert api.post(f'/v1/orders/{oid}/cancel', headers={'Idempotency-Key': 'cancel-key-0007'}).status_code == 401


def test_cancel_stop_order_and_audit(api):
    fund(api.tw, 'c1', '10000')
    api.fake.set('XAU-USD', '2000', '2000.5')
    r = order(api, 'c1', 1, typ='stop', price='2010', qty='0.2')
    assert r.status_code == 201, r.text
    assert cancel(api, 'c1', r.json()['id']).json()['status'] == 'cancelled'
    assert q(api.tw, "SELECT COUNT(*) AS n FROM audit_log WHERE action='trading.order_cancel'")[0]['n'] == 1
