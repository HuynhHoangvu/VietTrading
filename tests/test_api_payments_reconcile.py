"""Đối soát nạp tiền (giai đoạn 3): luồng đúng thì khớp; mỗi lệch nhân tạo bị phát hiện đúng mã."""
import pytest
from sqlalchemy import text

from services.api.payments.reconcile import reconcile, render
from test_api_payments_env import (assert_ledger_balanced, count, intent_row, make_client, make_intent, papi, pay, pw, q, set_expired, tw, world, infra)  # noqa: F401


@pytest.fixture(autouse=True)
def _ledger_invariant(pw):
    yield
    assert_ledger_balanced(pw)


def codes(tw, **kw):
    return sorted((f['code'], f['intent_id']) for f in reconcile(tw['engine'], **kw))


def upd(tw, sql, **kw):
    with tw['engine'].begin() as c:
        c.execute(text(sql), kw)


def test_clean_flow_reconciles_empty(papi, pw):
    assert reconcile(pw['engine']) == [] and 'khớp' in render([])
    j, ref = make_intent(papi)
    assert pay(papi, ref, 500_000) == '00'
    j2, ref2 = make_intent(papi, 'c3')
    assert pay(papi, ref2, 500_000, code='24') == '00'  # đơn huỷ hợp lệ không phải lệch
    make_intent(papi)                                    # đơn còn hạn đang chờ cũng không phải lệch
    assert reconcile(pw['engine']) == []


def test_paid_without_funding_and_funding_without_paid_intent(papi, pw):
    j, ref = make_intent(papi)
    upd(pw, "UPDATE payment_intents SET status = 'paid', paid_at = UTC_TIMESTAMP(3) WHERE id = :i", i=j['id'])  # paid mà chưa hề ghi sổ
    assert codes(pw) == [('paid_without_funding', j['id'])]
    upd(pw, "UPDATE payment_intents SET status = 'created' WHERE id = :i", i=j['id'])
    j2, ref2 = make_intent(papi, 'c3')
    assert pay(papi, ref2, 500_000) == '00'
    upd(pw, "UPDATE payment_intents SET status = 'created', paid_at = NULL, funding_request_id = NULL WHERE id = :i", i=j2['id'])  # sổ đã ghi mà đơn chưa paid
    assert ('funding_without_paid_intent', j2['id']) in codes(pw)


def test_amount_and_ledger_mismatch_detected(papi, pw):
    j, ref = make_intent(papi)
    assert pay(papi, ref, 500_000) == '00'
    upd(pw, 'UPDATE payment_intents SET amount_usd = amount_usd + 1 WHERE id = :i', i=j['id'])
    assert codes(pw) == [('amount_usd_mismatch', j['id'])]
    fr = intent_row(pw, j['id'])['funding_request_id']
    upd(pw, 'UPDATE funding_requests SET amount = amount + 1 WHERE id = :f', f=fr)  # đơn và yêu cầu nạp khớp nhau nhưng lệch sổ cái
    assert codes(pw) == [('ledger_mismatch', j['id'])]
    upd(pw, "UPDATE funding_requests SET status = 'pending' WHERE id = :f", f=fr)
    assert codes(pw) == [('funding_not_completed', j['id'])]


def test_wrong_key_user_or_duplicate_funding_detected(papi, pw):
    j, ref = make_intent(papi)
    assert pay(papi, ref, 500_000) == '00'
    fr = intent_row(pw, j['id'])['funding_request_id']
    upd(pw, "UPDATE funding_requests SET kind = 'withdrawal' WHERE id = :f", f=fr)
    assert ('funding_mismatch', j['id']) in codes(pw)
    upd(pw, "UPDATE funding_requests SET kind = 'deposit' WHERE id = :f", f=fr)
    upd(pw, "UPDATE funding_requests SET idempotency_key = 'payment:9999' WHERE id = :f", f=fr)
    assert ('funding_count', j['id']) in codes(pw)


def test_stale_created_and_expire_job(papi, pw):
    j, _ = make_intent(papi)
    set_expired(pw, j['id'])
    assert codes(pw) == [('stale_created', j['id'])]
    assert codes(pw, expire_stale=True) == []  # job chuyển sang expired, không đụng sổ cái
    assert intent_row(pw, j['id'])['status'] == 'expired' and count(pw, 'ledger_transactions') == 0


def test_late_success_is_flagged_for_manual_handling(papi, pw):
    j, ref = make_intent(papi)
    set_expired(pw, j['id'])
    assert pay(papi, ref, 500_000) == '02'
    assert codes(pw) == [('late_success_not_credited', j['id'])]
    assert 'xử lý tay' in render(reconcile(pw['engine']))
    j2, ref2 = make_intent(papi, 'c3')
    assert pay(papi, ref2, 500_000, code='51') == '00'          # đơn failed (mã khác 00)
    assert pay(papi, ref2, 500_000) == '02'                      # rồi IPN thành công đến muộn: dấu nằm ở payment_events
    assert ('late_success_not_credited', j2['id']) in codes(pw)


def test_script_exit_code(papi, pw, monkeypatch):
    import runpy
    import sys
    monkeypatch.setenv('DATABASE_URL', str(pw['engine'].url.render_as_string(hide_password=False)))
    monkeypatch.setattr(sys, 'argv', ['reconcile_payments.py'])
    with pytest.raises(SystemExit) as e:
        runpy.run_path('scripts/reconcile_payments.py', run_name='__main__')
    assert e.value.code == 0
    j, _ = make_intent(papi)
    set_expired(pw, j['id'])
    with pytest.raises(SystemExit) as e:
        runpy.run_path('scripts/reconcile_payments.py', run_name='__main__')
    assert e.value.code == 1
