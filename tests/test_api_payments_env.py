"""Hạ tầng test nạp tiền VNPay: tái dùng MySQL+Redis của gói trading (test_api_trading_env), thêm người dùng payment-gateway,
tài khoản live (c2, c3 là live; c1, c4 là demo) và cấu hình thanh toán với hash secret GIẢ chỉ dùng trong test."""
import urllib.parse
from decimal import Decimal

import pytest
from sqlalchemy import text

from scripts import fake_vnpay
from services.api.payments.config import PaymentsConfig
from test_api_trading_env import assert_ledger_balanced, bearer, cash_balance, check, infra, make_client, q, tw, world  # noqa: F401

TMN = 'TESTTMN1'
SECRET = 'payments-test-secret-NOT-REAL'
ACCT = {'c1': 1, 'c2': 2, 'c3': 3, 'c4': 4}


def cfg(**kw) -> PaymentsConfig:
    base = dict(env='sandbox', tmn_code=TMN, hash_secret=SECRET, return_url='http://localhost:3000/wallet/payment-result',
                pay_url='https://sandbox.example.test/vpcpay.html', vnd_per_usd=Decimal('25000'), min_vnd=100_000, max_vnd=100_000_000,
                rl_create=1000, rl_public=1000)
    return PaymentsConfig(**{**base, **kw})


@pytest.fixture
def pw(tw):
    eng = tw['engine']
    with eng.begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
        for t in ('payment_events', 'payment_intents', 'funding_requests', 'audit_log'):
            c.execute(text(f'TRUNCATE TABLE {t}'))
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))
        c.execute(text("INSERT INTO users (email, password_hash, full_name, role, status) VALUES ('payment-gateway@system.local', '!', 'Cổng thanh toán (hệ thống)', 'admin', 'locked')"))
        c.execute(text("UPDATE trading_accounts SET mode = IF(id IN (2, 3), 'live', 'demo')"))
    return tw


def make_api(make_client, pw, **cfg_kw):
    tc = make_client(rl_login_ip=10000, rl_login_email=10000)
    tc.app.state.payments_cfg = cfg(**cfg_kw)
    tc.tw = pw
    tc.h = {n: bearer(tc, n) for n in ('admin', 'manager', 'c1', 'c2', 'c3', 'ib1', 'ib2', 'ib3')}
    return tc


@pytest.fixture
def papi(make_client, pw):
    return make_api(make_client, pw)


_n = [0]


def create(api, who='c2', amount='500000', acct=None, key=None):
    _n[0] += 1
    return api.post('/v1/payments/vnpay/create', json={'account_id': acct or ACCT[who], 'amount_vnd': amount},
                    headers={**api.h[who], 'Idempotency-Key': key or f'pay-key-{_n[0]:08d}'})


def make_intent(api, who='c2', amount='500000'):
    r = create(api, who, amount)
    assert r.status_code == 201, r.text
    return r.json(), fake_vnpay.parse_pay_url(r.json()['payment_url'], SECRET)['vnp_TxnRef']


def ipn_params(ref, vnd, code='00', status=None, tmn=TMN, secret=SECRET):
    return fake_vnpay.ipn_params(secret, tmn, ref, vnd, code, status or code)


def ipn(api, params):
    r = api.get('/v1/payments/vnpay/ipn', params=params)
    assert r.status_code == 200, r.text
    check('VnpayIpnResult', r.json())
    return r.json()


def pay(api, ref, vnd, **kw):
    return ipn(api, ipn_params(ref, vnd, **kw))['RspCode']


def problem(r, status, code):
    assert r.status_code == status, r.text
    check('Problem', r.json())
    assert r.json()['code'] == code, r.json()


def intent_row(tw, iid):
    return q(tw, 'SELECT * FROM payment_intents WHERE id = :i', i=iid)[0]


def count(tw, table, where='1=1'):
    return q(tw, f'SELECT COUNT(*) AS n FROM {table} WHERE {where}')[0]['n']


def set_expired(tw, iid):
    with tw['engine'].begin() as c:
        c.execute(text('UPDATE payment_intents SET expires_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 MINUTE) WHERE id = :i'), {'i': iid})


def qs(url):
    return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query, keep_blank_values=True))
