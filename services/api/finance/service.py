"""Tài chính (Pha 7): dựng bút toán điều chỉnh và các phép đối soát sổ cái. Số dư chỉ nằm ở sổ cái, ở đây không có cột số dư nào."""
from decimal import Decimal

from sqlalchemy import text

from libs.finance import ledger as fl
from libs.finance.money import D


def adjustment_tx(adj_id: int, target_account: int, counter_account: int, amount, currency: str) -> fl.LedgerTransaction:
    """amount > 0: ghi có tài khoản đích (khách nhận), amount < 0: ghi nợ. Tài khoản nền tảng đối ứng, luôn cân bằng."""
    a = D(amount)
    if a == 0:
        raise ValueError('amount_zero')
    return fl.make_transaction('adjustment', f'adjustment:{adj_id}',
                               [fl.PostingEntry(target_account, a, currency), fl.PostingEntry(counter_account, -a, currency)])


# Mỗi phép đối soát: (mã, câu SQL trả các dòng lệch gồm ref và detail). Chỉ đọc. Mã dịch ở web theo bảng khoá cố định.
CHECKS: dict[str, str] = {
    'unbalanced_transaction':
        "SELECT transaction_id AS ref, CONCAT(currency, ' lệch ', diff) AS detail FROM v_unbalanced_transactions ORDER BY transaction_id LIMIT 50",
    'funding_without_ledger':
        "SELECT id AS ref, CONCAT('Yêu cầu ', kind, ' ', amount, ' ', currency, ' đã completed nhưng chưa có bút toán') AS detail "
        "FROM funding_requests WHERE status = 'completed' AND ledger_transaction_id IS NULL ORDER BY id LIMIT 50",
    'funding_amount_mismatch':
        "SELECT f.id AS ref, CONCAT('Yêu cầu ', f.kind, ' ', f.amount, ' ', f.currency, ' nhưng ví khách trong sổ cái đổi ', COALESCE(x.s, 0)) AS detail FROM funding_requests f "
        "LEFT JOIN (SELECT e.transaction_id, a.owner_user_id, e.currency, SUM(e.amount) AS s FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.ledger_account_id AND a.kind = 'client_cash' "
        "GROUP BY e.transaction_id, a.owner_user_id, e.currency) x ON x.transaction_id = f.ledger_transaction_id AND x.owner_user_id = f.user_id AND x.currency = f.currency "
        "WHERE f.status = 'completed' AND f.ledger_transaction_id IS NOT NULL AND COALESCE(x.s, 0) <> IF(f.kind = 'deposit', f.amount, -f.amount) ORDER BY f.id LIMIT 50",
    'period_without_ledger':
        "SELECT id AS ref, CONCAT('Kỳ chi trả ', total_amount, ' USD đã paid nhưng chưa có bút toán') AS detail FROM commission_periods "
        "WHERE status = 'paid' AND ledger_transaction_id IS NULL ORDER BY id LIMIT 50",
    'period_amount_mismatch':
        "SELECT p.id AS ref, CONCAT('Kỳ chi trả ', p.total_amount, ' USD nhưng ví IB trong sổ cái nhận ', COALESCE(x.s, 0)) AS detail FROM commission_periods p "
        "LEFT JOIN (SELECT e.transaction_id, SUM(e.amount) AS s FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.ledger_account_id AND a.kind = 'ib_wallet' "
        "GROUP BY e.transaction_id) x ON x.transaction_id = p.ledger_transaction_id "
        "WHERE p.status = 'paid' AND p.ledger_transaction_id IS NOT NULL AND COALESCE(x.s, 0) <> p.total_amount ORDER BY p.id LIMIT 50",
    'negative_balance':
        "SELECT b.ledger_account_id AS ref, CONCAT(a.kind, ' của người dùng ', a.owner_user_id, ' có số dư ', b.balance, ' ', b.currency) AS detail FROM v_ledger_balances b "
        "JOIN ledger_accounts a ON a.id = b.ledger_account_id WHERE a.kind IN ('client_cash', 'ib_wallet') AND b.balance < 0 ORDER BY b.ledger_account_id LIMIT 50",
}


def run_checks(db) -> list[dict]:
    out = []
    for code, sql in CHECKS.items():
        for r in db.execute(text(sql)).mappings():
            out.append({'check': code, 'ref': r['ref'], 'detail': r['detail']})
    return out


def trial_balance(db) -> list[dict]:
    """Tổng số dư theo loại tài khoản và tiền tệ. Tổng mọi loại của một tiền tệ phải bằng 0 (bút toán kép)."""
    rows = db.execute(text('SELECT a.kind, b.currency, COUNT(*) AS accounts, SUM(b.balance) AS balance FROM v_ledger_balances b '
                           'JOIN ledger_accounts a ON a.id = b.ledger_account_id GROUP BY a.kind, b.currency ORDER BY b.currency, a.kind')).mappings().all()
    return [{'kind': r['kind'], 'currency': r['currency'], 'accounts': int(r['accounts']), 'balance': str(D(r['balance']))} for r in rows]


def zero_sum(rows: list[dict]) -> dict[str, Decimal]:
    """Tiền tệ nào có tổng khác 0 thì sổ cái lệch (kể cả tài khoản demo, vì demo cũng ghi kép)."""
    tot: dict[str, Decimal] = {}
    for r in rows:
        tot[r['currency']] = tot.get(r['currency'], Decimal(0)) + D(r['balance'])
    return {c: v for c, v in tot.items() if v != 0}
