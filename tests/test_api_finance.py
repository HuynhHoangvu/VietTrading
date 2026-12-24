"""Pha 7: điều chỉnh số dư qua bút toán, tách người yêu cầu và người duyệt, không cho âm, đối soát phát hiện lệch."""
from decimal import Decimal

import pytest
from sqlalchemy import text

from services.api.finance.service import adjustment_tx, zero_sum
from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401


def test_adjustment_tx_is_balanced_and_signed():
    t = adjustment_tx(7, 10, 20, '12.5', 'USD')
    assert [(e.account_id, e.amount) for e in t.entries] == [(10, Decimal('12.5')), (20, Decimal('-12.5'))] and t.idempotency_key == 'adjustment:7'
    assert [e.amount for e in adjustment_tx(8, 10, 20, '-3', 'USD').entries] == [Decimal('-3'), Decimal('3')]
    with pytest.raises(ValueError):
        adjustment_tx(9, 10, 20, '0', 'USD')


def test_zero_sum_reports_only_unbalanced_currencies():
    assert zero_sum([{'currency': 'USD', 'balance': '3'}, {'currency': 'USD', 'balance': '-3'}, {'currency': 'EUR', 'balance': '1'}]) == {'EUR': Decimal(1)}


@pytest.fixture
def tc(make_client, world):
    add_user(world, 'boss', 'super_admin', 30)
    add_user(world, 'aud', 'auditor', 31)
    return make_client()


def ask(tc, who, amount, uid=6, **kw):
    r = tc.post('/v1/finance/adjustments', json={'user_id': uid, 'amount': amount, 'reason': 'sửa sai nạp', **kw}, headers=bearer(tc, who))
    assert r.status_code == 201, r.text
    return r.json()['id']


def test_requester_cannot_approve_but_another_person_posts_a_balanced_entry(tc):
    aid = ask(tc, 'admin', '100')
    assert tc.post(f'/v1/finance/adjustments/{aid}/decision', json={'decision': 'approve'}, headers=bearer(tc, 'admin')).status_code == 403
    r = tc.post(f'/v1/finance/adjustments/{aid}/decision', json={'decision': 'approve'}, headers=bearer(tc, 'boss'))
    assert r.status_code == 200 and r.json()['status'] == 'posted'
    h = bearer(tc, 'manager')
    acc = [a for a in tc.get('/v1/finance/accounts?kind=client_cash', headers=h).json() if a['owner_user_id'] == 6]
    assert acc and Decimal(acc[0]['balance']) == 100
    ov = tc.get('/v1/finance/overview', headers=h).json()
    assert ov['unbalanced'] == 0 and ov['zero_sum_broken'] == {}
    tx = tc.get(f"/v1/finance/transactions/{r.json()['ledger_transaction_id']}", headers=h).json()
    assert tx['kind'] == 'adjustment' and sorted(Decimal(e['amount']) for e in tx['entries']) == [-100, 100]
    assert tc.post(f'/v1/finance/adjustments/{aid}/decision', json={'decision': 'approve'}, headers=bearer(tc, 'boss')).status_code == 409  # không ghi sổ hai lần


def test_debit_below_zero_is_refused_and_stays_pending(tc):
    aid = ask(tc, 'admin', '-50')
    r = tc.post(f'/v1/finance/adjustments/{aid}/decision', json={'decision': 'approve'}, headers=bearer(tc, 'boss'))
    assert r.status_code == 422 and r.json()['code'] == 'insufficient_balance'
    assert tc.get('/v1/finance/adjustments?status=pending', headers=bearer(tc, 'boss')).json()[0]['id'] == aid


def test_reject_needs_reason_and_writes_nothing(tc):
    aid = ask(tc, 'admin', '10')
    assert tc.post(f'/v1/finance/adjustments/{aid}/decision', json={'decision': 'reject'}, headers=bearer(tc, 'boss')).status_code == 422
    assert tc.post(f'/v1/finance/adjustments/{aid}/decision', json={'decision': 'reject', 'reject_reason': 'không đủ chứng từ'}, headers=bearer(tc, 'boss')).json()['status'] == 'rejected'
    assert tc.get('/v1/finance/transactions', headers=bearer(tc, 'boss')).json() == []


def test_reconciliation_flags_completed_funding_without_ledger_entry(tc, world):
    assert tc.get('/v1/finance/reconciliation', headers=bearer(tc, 'manager')).json()['ok'] is True
    with world['engine'].begin() as c:
        c.execute(text("INSERT INTO funding_requests (id, user_id, kind, amount, currency, status, idempotency_key, decided_by, decided_at) "
                       "VALUES (900, 6, 'deposit', 25, 'USD', 'completed', 'k900', 1, NOW(3))"))
    body = tc.get('/v1/finance/reconciliation', headers=bearer(tc, 'manager')).json()
    assert body['ok'] is False and {'check': 'funding_without_ledger', 'ref': 900} .items() <= body['findings'][0].items()


def test_who_may_see_and_who_may_adjust(tc):
    assert tc.get('/v1/finance/overview', headers=bearer(tc, 'aud')).status_code == 200  # kiểm toán chỉ đọc
    assert tc.post('/v1/finance/adjustments', json={'user_id': 6, 'amount': '5', 'reason': 'thử'}, headers=bearer(tc, 'aud')).status_code == 403
    for who in ('c1', 'ib1'):
        assert tc.get('/v1/finance/overview', headers=bearer(tc, who)).status_code == 403
