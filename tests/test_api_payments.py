"""Nạp tiền VNPay (sandbox): tạo đơn, IPN, trang trả về, đọc, khoá production. MySQL+Redis thật (Docker); sau MỌI test kiểm sổ cái cân bằng."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D

import pytest
from sqlalchemy import text

from services.api.crm import ledger as crm
from services.api.core.rbac import Principal
from services.api.payments.config import PaymentsConfig
from scripts import fake_vnpay
from test_api_payments_env import (ACCT, bearer, SECRET, TMN, assert_ledger_balanced, cash_balance, cfg, check, count, create, intent_row, ipn, ipn_params,  # noqa: F401
                                   make_api, make_client, make_intent, pay, problem, pw, papi, q, qs, set_expired, tw, world, infra)  # noqa: F401


@pytest.fixture(autouse=True)
def _ledger_invariant(pw):
    yield
    assert_ledger_balanced(pw)


# ---- cấu hình và khoá production ----
def test_config_endpoint_and_notice(papi):
    r = papi.get('/v1/payments/config', headers=papi.h['c2'])
    assert r.status_code == 200, r.text
    check('PaymentConfig', r.json())
    assert r.json() == {'provider': 'vnpay', 'env': 'sandbox', 'vnd_per_usd': '25000', 'min_vnd': '100000', 'max_vnd': '100000000',
                        'notice': 'Thanh toán chạy sandbox, tiền không thật; khớp lệnh mô phỏng'}
    assert papi.get('/v1/payments/config').status_code == 401


def test_from_env_defaults_and_secret_not_in_repr():
    c = PaymentsConfig.from_env({})
    assert c.env == 'sandbox' and c.vnd_per_usd == D(25000) and (c.min_vnd, c.max_vnd) == (100_000, 100_000_000)
    assert c.disabled_reason()  # thiếu mã và khoá
    full = PaymentsConfig.from_env({'VNPAY_TMN_CODE': TMN, 'VNPAY_HASH_SECRET': SECRET, 'PAYMENT_VND_PER_USD': '24500'})
    assert full.disabled_reason() is None and full.vnd_per_usd == D('24500') and full.pay_url.startswith('https://sandbox.vnpayment.vn/')
    assert SECRET not in repr(full)
    assert PaymentsConfig.from_env({'VNPAY_ENV': 'production', 'VNPAY_TMN_CODE': TMN, 'VNPAY_HASH_SECRET': SECRET}).disabled_reason()
    assert PaymentsConfig.from_env({'VNPAY_ENV': 'bogus', 'VNPAY_TMN_CODE': TMN, 'VNPAY_HASH_SECRET': SECRET}).disabled_reason()


def all_endpoints_503(api):
    iid = 1
    calls = [api.get('/v1/payments/config', headers=api.h['c2']), create(api), api.get('/v1/payments', headers=api.h['c2']),
             api.get(f'/v1/payments/{iid}', headers=api.h['c2']), api.get('/v1/payments/vnpay/ipn', params=ipn_params('x', 100000)),
             api.get('/v1/payments/vnpay/return', params=ipn_params('x', 100000))]
    for r in calls:
        problem(r, 503, 'payments_disabled')


@pytest.mark.parametrize('kw', [dict(env='production'), dict(env='production', tmn_code='', hash_secret=''), dict(env='production', allow_production=True, pay_url=''),
                                dict(tmn_code=''), dict(hash_secret=''), dict(env='bogus')])
def test_production_lock_and_missing_keys_disable_everything(make_client, pw, kw):
    all_endpoints_503(make_api(make_client, pw, **kw))
    assert count(pw, 'payment_intents') == 0


def test_production_works_only_with_explicit_allow_and_all_settings(make_client, pw):
    api = make_api(make_client, pw, env='production', allow_production=True, pay_url='https://pay.example.test/vpcpay.html')
    r = api.get('/v1/payments/config', headers=api.h['c2'])
    assert r.status_code == 200 and r.json()['env'] == 'production'


# ---- tạo đơn ----
def test_create_signs_url_and_snapshots_rate(make_client, pw):
    api = make_api(make_client, pw, vnd_per_usd=D('24500'))
    r = create(api, amount='1000000', key='pay-key-fixed01')
    assert r.status_code == 201, r.text
    j = r.json()
    check('PaymentCreated', j)
    assert (j['status'], j['amount_vnd'], j['fx_vnd_per_usd'], j['account_id'], j['paid_at']) == ('created', '1000000', '24500.0000', 2, None)
    assert D(j['amount_usd']) == D('40.81632653')  # 1.000.000 / 24.500 làm tròn 8 chữ số, tính tay
    q_ = qs(j['payment_url'])
    assert j['payment_url'].startswith('https://sandbox.example.test/vpcpay.html?')
    assert q_['vnp_Amount'] == '100000000' and q_['vnp_TmnCode'] == TMN and q_['vnp_Command'] == 'pay' and q_['vnp_Version'] == '2.1.0'
    assert q_['vnp_CurrCode'] == 'VND' and q_['vnp_OrderType'] == 'other' and len(q_['vnp_CreateDate']) == 14 and q_['vnp_ExpireDate'] > q_['vnp_CreateDate']
    assert fake_vnpay.parse_pay_url(j['payment_url'], SECRET) and SECRET not in j['payment_url']
    row = intent_row(pw, j['id'])
    assert row['txn_ref'] == q_['vnp_TxnRef'] and len(row['txn_ref']) == 32 and D(row['amount_usd']) == D('40.81632653')
    # đổi tỷ giá sau đó không đổi đơn đã tạo
    api.app.state.payments_cfg = cfg(vnd_per_usd=D('30000'))
    assert api.get(f"/v1/payments/{j['id']}", headers=api.h['c2']).json()['fx_vnd_per_usd'] == '24500.0000'
    # cùng khoá, cùng nội dung: 200, một đơn
    again = create(api, amount='1000000', key='pay-key-fixed01')
    assert again.status_code == 200 and again.json()['id'] == j['id'] and count(pw, 'payment_intents') == 1
    # cùng khoá nhưng mất bộ nhớ Redis: tầng DB vẫn không tạo đơn thứ hai
    api.app.state.redis.flushdb()
    api.h['c2'] = bearer(api, 'c2')
    again = create(api, amount='1000000', key='pay-key-fixed01')
    assert again.status_code == 200 and again.json()['id'] == j['id'] and count(pw, 'payment_intents') == 1
    problem(create(api, amount='2000000', key='pay-key-fixed01'), 422, 'idempotency_key_reuse')


def test_create_requires_idempotency_key_and_auth(papi):
    r = papi.post('/v1/payments/vnpay/create', json={'account_id': 2, 'amount_vnd': '500000'}, headers=papi.h['c2'])
    problem(r, 422, 'idempotency_key_required')
    assert papi.post('/v1/payments/vnpay/create', json={'account_id': 2, 'amount_vnd': '500000'}, headers={'Idempotency-Key': 'abcdefgh1'}).status_code == 401


def test_demo_account_and_foreign_account_rejected(papi, pw):
    problem(create(papi, 'c1', acct=1), 403, 'account_not_live')
    problem(create(papi, 'c3', acct=2), 403, 'forbidden_scope')
    problem(create(papi, 'c2', acct=999), 404, 'not_found')
    problem(create(papi, 'admin', acct=2), 403, 'forbidden_scope')
    assert count(pw, 'payment_intents') == 0


def test_amount_limits(papi, pw):
    for bad in ('99999', '100000001', '0', '1'):
        problem(create(papi, amount=bad), 422, 'payment_amount_out_of_range')
    for bad in ('abc', '1.5', '-500000', '500000.0', '', '1e6', '1,000,000'):
        problem(create(papi, amount=bad), 422, 'validation_error')
    assert count(pw, 'payment_intents') == 0
    lo = create(papi, amount='100000')
    hi = create(papi, 'c3', amount='100000000')
    assert lo.status_code == hi.status_code == 201
    assert (D(lo.json()['amount_usd']), D(hi.json()['amount_usd'])) == (D(4), D(4000))  # 100.000/25.000 và 100.000.000/25.000


def test_max_five_pending_orders_and_expired_do_not_count(papi, pw):
    ids = [create(papi, amount='100000') for _ in range(5)]
    assert all(r.status_code == 201 for r in ids)
    r = create(papi, amount='100000')
    problem(r, 429, 'rate_limited')
    assert count(pw, 'payment_intents') == 5
    assert create(papi, 'c3', amount='100000').status_code == 201  # giới hạn theo từng user
    set_expired(pw, ids[0].json()['id'])
    assert create(papi, amount='100000').status_code == 201  # đơn hết hạn không chiếm chỗ


def test_create_rate_limit_per_user(make_client, pw):
    api = make_api(make_client, pw, rl_create=2)
    assert [create(api, amount='100000').status_code for _ in range(2)] == [201, 201]
    r = create(api, amount='100000')
    problem(r, 429, 'rate_limited')
    assert 'retry-after' in r.headers


# ---- IPN ----
def test_signed_ipn_credits_exactly_once(papi, pw):
    j, ref = make_intent(papi, amount='1000000')  # 1.000.000 / 25.000 = 40 USD
    assert cash_balance(pw, 'c2') == 0
    assert pay(papi, ref, 1_000_000) == '00'
    assert cash_balance(pw, 'c2') == D(40)
    row = intent_row(pw, j['id'])
    assert row['status'] == 'paid' and row['paid_at'] and row['response_code'] == '00' and row['provider_txn_no'] == '14000001'
    fr = q(pw, 'SELECT * FROM funding_requests')[0]
    gw = q(pw, "SELECT id FROM users WHERE email = 'payment-gateway@system.local'")[0]['id']
    assert (fr['status'], fr['kind'], D(fr['amount']), fr['idempotency_key'], fr['decided_by'], fr['id']) == ('completed', 'deposit', D(40), f"payment:{j['id']}", gw, row['funding_request_id'])
    tx = q(pw, 'SELECT * FROM ledger_transactions')
    assert len(tx) == 1 and tx[0]['kind'] == 'deposit' and tx[0]['id'] == fr['ledger_transaction_id']
    assert D(q(pw, "SELECT COALESCE(SUM(e.amount),0) AS b FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.ledger_account_id WHERE a.kind='platform_clearing'")[0]['b']) == D(-40)
    got = papi.get(f"/v1/payments/{j['id']}", headers=papi.h['c2']).json()
    check('PaymentIntent', got)
    assert got['status'] == 'paid' and got['funding_request_id'] == fr['id'] and D(got['amount_usd']) == D(40)
    assert D(papi.get('/v1/ledger/balance?account_id=2', headers=papi.h['c2']).json()['balance']) == D(40)
    ev = q(pw, 'SELECT * FROM payment_events')
    assert [(e['kind'], e['signature_valid'], e['outcome']) for e in ev] == [('ipn', 1, 'credited')] and len(ev[0]['payload_sha256']) == 64
    # IPN gửi lại (VNPay gọi lại nhiều lần) và phát lại bản cũ: 02, không cộng thêm
    for _ in range(3):
        assert pay(papi, ref, 1_000_000) == '02'
    assert cash_balance(pw, 'c2') == D(40) and count(pw, 'ledger_transactions') == 1 and count(pw, 'funding_requests') == 1
    assert [e['outcome'] for e in q(pw, 'SELECT outcome FROM payment_events ORDER BY id')] == ['credited'] + ['duplicate'] * 3


def test_parallel_ipn_single_ledger_entry(papi, pw):
    j, ref = make_intent(papi, amount='500000')  # 20 USD
    p = ipn_params(ref, 500_000)
    with ThreadPoolExecutor(8) as ex:
        codes = sorted(r.json()['RspCode'] for r in ex.map(lambda _: papi.get('/v1/payments/vnpay/ipn', params=p), range(8)))
    assert codes == ['00'] + ['02'] * 7
    assert cash_balance(pw, 'c2') == D(20) and count(pw, 'ledger_transactions') == 1 and count(pw, 'funding_requests') == 1
    assert intent_row(pw, j['id'])['status'] == 'paid'


def test_ipn_resumes_after_crash_between_funding_and_intent(papi, pw):
    """Mô phỏng sập sau khi tạo yêu cầu nạp (pending) nhưng trước khi đơn thành paid: IPN gọi lại hoàn tất, vẫn một yêu cầu một bút toán."""
    j, ref = make_intent(papi)
    crm.create_funding(papi.app.state.engine, Principal(pw['ids']['c2'], 'client', '', '', '', 0), 2, 'deposit', '20.00000000', f"payment:{j['id']}", None)
    assert count(pw, 'funding_requests', "status = 'pending'") == 1
    assert pay(papi, ref, 500_000) == '00'
    assert cash_balance(pw, 'c2') == D(20) and count(pw, 'funding_requests') == 1 and count(pw, 'ledger_transactions') == 1


@pytest.mark.parametrize('lazy_expired', [False, True])
def test_ipn_heals_order_when_ledger_done_but_intent_not_paid_even_if_expired(papi, pw, lazy_expired):
    """Sập giữa hai lần commit: sổ cái đã cộng (yêu cầu nạp completed) nhưng đơn còn created/expired. IPN gọi lại phải đóng đơn thành paid và không cộng lần hai."""
    j, ref = make_intent(papi)
    assert pay(papi, ref, 500_000) == '00'
    with pw['engine'].begin() as c:  # dựng lại trạng thái sau khi sập: đơn chưa kịp thành paid
        c.execute(text("UPDATE payment_intents SET status = :s, paid_at = NULL, funding_request_id = NULL WHERE id = :i"), {'s': 'expired' if lazy_expired else 'created', 'i': j['id']})
    set_expired(pw, j['id'])
    assert pay(papi, ref, 500_000) == '02'
    row = intent_row(pw, j['id'])
    assert row['status'] == 'paid' and row['paid_at'] is not None
    assert cash_balance(pw, 'c2') == D(20) and count(pw, 'funding_requests') == 1 and count(pw, 'ledger_transactions') == 1
    assert q(pw, "SELECT COUNT(*) AS n FROM payment_events WHERE outcome = 'healed'")[0]['n'] == 1


def test_bad_signature_changed_amount_unknown_order_and_wrong_merchant_do_not_credit(papi, pw):
    j, ref = make_intent(papi)
    good = ipn_params(ref, 500_000)
    assert ipn(papi, {**good, 'vnp_SecureHash': good['vnp_SecureHash'][:-1] + ('0' if good['vnp_SecureHash'][-1] != '0' else '1')})['RspCode'] == '97'
    assert ipn(papi, {k: v for k, v in good.items() if k != 'vnp_SecureHash'})['RspCode'] == '97'
    assert ipn(papi, {**good, 'vnp_Amount': '1'})['RspCode'] == '97'                                  # đổi số tiền sau khi ký
    assert ipn(papi, {**good, 'vnp_ResponseCode': '00', 'vnp_TxnRef': ref[::-1]})['RspCode'] == '97'  # đổi mã đơn sau khi ký
    assert ipn(papi, ipn_params(ref, 500_000, secret='another-secret-NOT-REAL'))['RspCode'] == '97'
    assert pay(papi, ref, 400_000) == '04'                                                              # ký đúng nhưng số tiền khác đơn
    assert pay(papi, ref, 5_000_000) == '04'
    assert ipn(papi, {**ipn_params(ref, 500_000), 'vnp_Amount': '50000000x'})['RspCode'] == '97'
    assert pay(papi, 'f' * 32, 500_000) == '01'
    assert ipn(papi, ipn_params(ref, 500_000, tmn='OTHERTMN'))['RspCode'] == '99'
    assert ipn(papi, {k: v for k, v in ipn_params(ref, 500_000).items() if k != 'vnp_TransactionStatus'})['RspCode'] == '97'
    assert cash_balance(pw, 'c2') == 0 and count(pw, 'ledger_transactions') == 0 and count(pw, 'funding_requests') == 0
    assert intent_row(pw, j['id'])['status'] == 'created'
    out = [e['outcome'] for e in q(pw, 'SELECT outcome FROM payment_events ORDER BY id')]
    assert out.count('bad_signature') >= 5 and 'amount_mismatch' in out and 'unknown_order' in out
    assert pay(papi, ref, 500_000) == '00' and cash_balance(pw, 'c2') == D(20)  # sau toàn bộ tấn công, IPN đúng vẫn cộng được


def test_ipn_with_duplicate_params_is_rejected(papi, pw):
    j, ref = make_intent(papi)
    p = ipn_params(ref, 500_000)
    r = papi.get('/v1/payments/vnpay/ipn?' + '&'.join(f'{k}={v}' for k, v in p.items()) + '&vnp_Amount=1')
    assert r.json()['RspCode'] == '97' and cash_balance(pw, 'c2') == 0


def test_expired_order_is_not_credited(papi, pw):
    j, ref = make_intent(papi)
    set_expired(pw, j['id'])
    assert pay(papi, ref, 500_000) == '02'
    row = intent_row(pw, j['id'])
    assert row['status'] == 'expired' and row['response_code'] == '00'
    assert cash_balance(pw, 'c2') == 0 and count(pw, 'funding_requests') == 0
    assert q(pw, 'SELECT outcome FROM payment_events')[0]['outcome'] == 'rejected_expired'


def test_failed_and_cancelled_orders_are_closed_and_never_credited_later(papi, pw):
    (j1, r1), (j2, r2), (j3, r3) = (make_intent(papi) for _ in range(3))
    assert pay(papi, r1, 500_000, code='24') == '00' and intent_row(pw, j1['id'])['status'] == 'cancelled'   # khách huỷ
    assert pay(papi, r2, 500_000, code='51') == '00' and intent_row(pw, j2['id'])['status'] == 'failed'      # không đủ số dư
    assert pay(papi, r3, 500_000, code='00', status='02') == '00' and intent_row(pw, j3['id'])['status'] == 'failed'  # mã 00 nhưng giao dịch chưa thành công
    for ref in (r1, r2, r3):  # IPN thành công đến muộn sau khi đơn đã đóng
        assert pay(papi, ref, 500_000) == '02'
    assert cash_balance(pw, 'c2') == 0 and count(pw, 'funding_requests') == 0
    assert 'rejected_cancelled' in [e['outcome'] for e in q(pw, 'SELECT outcome FROM payment_events')]


# ---- trang trả về: không bao giờ cộng tiền ----
def test_return_page_never_credits(papi, pw):
    j, ref = make_intent(papi)
    r = papi.get('/v1/payments/vnpay/return', params=ipn_params(ref, 500_000))
    assert r.status_code == 200 and r.json() == {'signature_valid': True, 'status': 'created', 'payment_id': j['id']}
    check('PaymentReturn', r.json())
    assert cash_balance(pw, 'c2') == 0 and count(pw, 'funding_requests') == 0 and intent_row(pw, j['id'])['status'] == 'created'
    bad = papi.get('/v1/payments/vnpay/return', params={**ipn_params(ref, 500_000), 'vnp_Amount': '1'}).json()
    assert bad['signature_valid'] is False and bad['payment_id'] is None
    assert papi.get('/v1/payments/vnpay/return', params=ipn_params('0' * 32, 500_000)).json()['payment_id'] is None
    assert pay(papi, ref, 500_000) == '00'
    assert papi.get('/v1/payments/vnpay/return', params=ipn_params(ref, 500_000)).json()['status'] == 'paid'
    assert cash_balance(pw, 'c2') == D(20)
    assert [e['kind'] for e in q(pw, "SELECT kind FROM payment_events WHERE kind = 'return'")] == ['return'] * 4


# ---- đọc, phạm vi ----
def test_list_and_get_scope(papi, pw):
    a, _ = make_intent(papi, 'c2')
    b, _ = make_intent(papi, 'c3')
    mine = papi.get('/v1/payments', headers=papi.h['c2']).json()
    check('PaymentPage', mine)
    assert [i['id'] for i in mine['items']] == [a['id']] and mine['total'] == 1
    assert [i['id'] for i in papi.get('/v1/payments', headers=papi.h['c3']).json()['items']] == [b['id']]
    assert papi.get('/v1/payments', headers=papi.h['c1']).json()['items'] == []
    problem(papi.get(f"/v1/payments/{a['id']}", headers=papi.h['c3']), 404, 'not_found')   # khách không xem được đơn người khác
    problem(papi.get(f"/v1/payments/{a['id']}", headers=papi.h['c1']), 404, 'not_found')
    problem(papi.get('/v1/payments/99999', headers=papi.h['c3']), 404, 'not_found')        # cùng phản hồi dù đơn có tồn tại hay không
    problem(papi.get(f"/v1/payments?user_id={pw['ids']['c3']}", headers=papi.h['c2']), 403, 'forbidden_scope')
    assert papi.get('/v1/payments').status_code == 401
    # nhân viên theo phạm vi: admin/manager thấy hết; ib3 (IB của c2) chỉ thấy c2; ib2 (IB của c1) không thấy đơn của c2/c3
    assert sorted(i['id'] for i in papi.get('/v1/payments', headers=papi.h['admin']).json()['items']) == [a['id'], b['id']]
    assert papi.get(f"/v1/payments/{b['id']}", headers=papi.h['manager']).status_code == 200
    assert [i['id'] for i in papi.get('/v1/payments', headers=papi.h['ib3']).json()['items']] == [a['id']]
    assert papi.get('/v1/payments', headers=papi.h['ib2']).json()['items'] == []
    problem(papi.get(f"/v1/payments/{a['id']}", headers=papi.h['ib2']), 404, 'not_found')
    assert papi.get(f"/v1/payments/{a['id']}", headers=papi.h['ib3']).status_code == 200
    # lọc và phân trang
    assert papi.get('/v1/payments?status=paid', headers=papi.h['admin']).json()['total'] == 0
    assert papi.get('/v1/payments?status=nope', headers=papi.h['admin']).status_code == 422
    assert len(papi.get('/v1/payments?page_size=1&page=2', headers=papi.h['admin']).json()['items']) == 1


def test_overdue_created_becomes_expired_when_read(papi, pw):
    j, _ = make_intent(papi)
    set_expired(pw, j['id'])
    assert intent_row(pw, j['id'])['status'] == 'created'
    assert papi.get(f"/v1/payments/{j['id']}", headers=papi.h['c2']).json()['status'] == 'expired'
    assert count(pw, 'ledger_transactions') == 0


def test_no_secret_in_audit_log_or_events(papi, pw):
    j, ref = make_intent(papi)
    pay(papi, ref, 500_000)
    blob = ' '.join(str(r) for r in q(pw, 'SELECT * FROM audit_log')) + ' '.join(str(r) for r in q(pw, 'SELECT * FROM payment_events'))
    assert SECRET not in blob and 'payment.create' in blob and 'payment.credited' in blob


def test_fake_gateway_refuses_non_loopback_hosts():
    with pytest.raises(SystemExit):
        fake_vnpay.send('https://example.com', '/v1/payments/vnpay/ipn', {})
    with pytest.raises(SystemExit):
        fake_vnpay.parse_pay_url('https://x.test/p?vnp_TxnRef=a&vnp_SecureHash=00', SECRET)


def test_me_returns_account_mode_so_the_web_can_tell_live_from_demo(papi, pw):
    r = papi.get('/v1/me', headers=papi.h['c2'])
    assert r.status_code == 200, r.text
    accs = r.json()['accounts']
    assert accs and all(a['mode'] in ('demo', 'live') for a in accs)
    for a in accs:
        check('TradingAccount', a)
        assert a['mode'] == q(pw, f"SELECT mode FROM trading_accounts WHERE id={int(a['id'])}")[0]['mode']
