"""Đối soát đơn nạp với yêu cầu nạp và sổ cái. Chỉ đọc (trừ expire_stale=True: chuyển 'created' quá hạn sang 'expired').
Mỗi lệch là {'code', 'intent_id', 'detail'}. Danh sách rỗng nghĩa là khớp. Chưa gọi API tra cứu của VNPay (cần khoá sandbox thật)."""
from decimal import Decimal

from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance.money import D

from .service import expire_overdue

PAID_SQL = """
SELECT pi.id, pi.user_id, pi.amount_usd, pi.funding_request_id,
  (SELECT COUNT(*) FROM funding_requests f WHERE f.idempotency_key = CONCAT('payment:', pi.id)) AS n_fr,
  fr.kind, fr.status AS fr_status, fr.user_id AS fr_user, fr.amount AS fr_amount, fr.idempotency_key AS fr_key, fr.ledger_transaction_id,
  (SELECT COALESCE(SUM(e.amount), 0) FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.ledger_account_id
     AND a.kind = 'client_cash' AND a.owner_user_id = pi.user_id WHERE e.transaction_id = fr.ledger_transaction_id) AS ledger_cash
FROM payment_intents pi LEFT JOIN funding_requests fr ON fr.id = pi.funding_request_id WHERE pi.status = 'paid' ORDER BY pi.id"""


def reconcile(engine, expire_stale: bool = False) -> list[dict]:
    out: list[dict] = []

    def add(code, iid, detail):
        out.append({'code': code, 'intent_id': iid, 'detail': detail})
    with Session(engine) as s:
        if expire_stale:
            expire_overdue(s)
            s.commit()
        for r in s.execute(text(PAID_SQL)).mappings():
            i, usd = r['id'], D(r['amount_usd'])
            if r['funding_request_id'] is None:
                add('paid_without_funding', i, 'Đơn paid nhưng không có funding_request_id.')
            elif r['n_fr'] != 1:
                add('funding_count', i, f"Có {r['n_fr']} yêu cầu nạp với khoá payment:{i} (phải đúng 1).")
            elif r['fr_key'] != f'payment:{i}' or r['kind'] != 'deposit' or r['fr_user'] != r['user_id']:
                add('funding_mismatch', i, 'Yêu cầu nạp không phải deposit của đúng khách với khoá payment:{id}.')
            elif r['fr_status'] != 'completed' or r['ledger_transaction_id'] is None:
                add('funding_not_completed', i, f"Yêu cầu nạp ở trạng thái {r['fr_status']}, chưa ghi sổ.")
            elif D(r['fr_amount']) != usd:
                add('amount_usd_mismatch', i, f"Đơn {usd} USD nhưng yêu cầu nạp {D(r['fr_amount'])} USD.")
            elif D(r['ledger_cash']) != usd:
                add('ledger_mismatch', i, f"Sổ cái cộng ví khách {D(r['ledger_cash'])} USD, đơn {usd} USD.")
        # yêu cầu nạp do cổng sinh ra nhưng đơn chưa paid (sập giữa hai commit) hoặc không có đơn
        for r in s.execute(text("SELECT f.id, f.status, f.idempotency_key, pi.id AS iid, pi.status AS pst FROM funding_requests f "
                                "LEFT JOIN payment_intents pi ON CONCAT('payment:', pi.id) = f.idempotency_key AND pi.user_id = f.user_id "
                                "WHERE f.idempotency_key LIKE 'payment:%' AND (pi.id IS NULL OR pi.status <> 'paid') ORDER BY f.id")).mappings():
            add('funding_without_paid_intent', r['iid'], f"Yêu cầu nạp #{r['id']} ({r['status']}) khoá {r['idempotency_key']} nhưng đơn {'không tồn tại' if r['iid'] is None else r['pst']}.")
        for r in s.execute(text("SELECT id, expires_at FROM payment_intents WHERE status = 'created' AND expires_at <= UTC_TIMESTAMP(3) ORDER BY id")).mappings():
            add('stale_created', r['id'], f"Đơn quá hạn từ {r['expires_at']} vẫn 'created' (chạy với --expire hoặc mở danh sách đơn để chuyển expired).")
        for r in s.execute(text("SELECT id, status FROM payment_intents WHERE status IN ('expired','cancelled','failed') AND response_code = '00' ORDER BY id")).mappings():
            add('late_success_not_credited', r['id'], f"Cổng báo thành công nhưng đơn {r['status']}: khách có thể đã bị trừ tiền, cần xử lý tay.")
        for r in s.execute(text("SELECT DISTINCT intent_id FROM payment_events WHERE outcome LIKE 'rejected\\_%' AND intent_id IS NOT NULL ORDER BY intent_id")).mappings():
            if not any(o['code'] == 'late_success_not_credited' and o['intent_id'] == r['intent_id'] for o in out):
                add('late_success_not_credited', r['intent_id'], 'IPN thành công đến sau khi đơn đã đóng (payment_events).')
        n = s.execute(text('SELECT COUNT(*) FROM v_unbalanced_transactions')).scalar()
        if n:
            add('ledger_unbalanced', None, f'{n} giao dịch sổ cái lệch (v_unbalanced_transactions).')
    return out


def render(findings: list[dict]) -> str:
    if not findings:
        return 'Đối soát: khớp, không có lệch.'
    lines = [f'Đối soát: {len(findings)} lệch.']
    lines += [f"- [{f['code']}] đơn {f['intent_id'] if f['intent_id'] is not None else '-'}: {f['detail']}" for f in findings]
    return '\n'.join(lines)
