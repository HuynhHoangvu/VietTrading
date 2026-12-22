"""Tiền ảo cho tài khoản DEMO: nhận tiền (fund) và đặt lại (reset). Mọi biến động tiền là bút toán kép qua libs.finance.ledger,
nguồn là tài khoản hệ thống 'quỹ demo' (ledger_accounts.kind='demo_fund', owner NULL). KHÔNG bao giờ chèn số dư tay.
Chỉ tài khoản trading_accounts.mode='demo'. Không gọi gì ra ngoài.
"""
from __future__ import annotations

import hashlib
from decimal import Decimal

from sqlalchemy import text

from libs.finance import ledger as fled
from libs.finance.money import D
from services.api.core.audit import write_audit
from services.api.core.errors import ApiError

from . import service as svc

FUND_PREFIX = 'demo-fund:'


def _fund_account(engine, cur: str) -> int:
    """Tài khoản quỹ demo; chưa có thì tạo, tuần tự bằng GET_LOCK (UNIQUE của MySQL không chặn trùng khi owner NULL)."""
    sel = text("SELECT MIN(id) FROM ledger_accounts WHERE owner_user_id IS NULL AND kind='demo_fund' AND currency=:c")
    with engine.connect() as c:
        got = c.execute(sel, {'c': cur}).scalar()
    if got:
        return got
    with engine.connect() as c:
        if not c.execute(text("SELECT GET_LOCK('trading_demo_fund_account', 10)")).scalar():
            raise ApiError(503, 'dependency_unavailable')
        try:
            if not c.execute(sel, {'c': cur}).scalar():
                c.execute(text("INSERT INTO ledger_accounts (owner_user_id, kind, currency) VALUES (NULL, 'demo_fund', :c)"), {'c': cur})
                c.commit()
            return c.execute(sel, {'c': cur}).scalar()
        finally:
            c.execute(text("SELECT RELEASE_LOCK('trading_demo_fund_account')"))


def _demo_account(db, engine, role: str, uid: int, account_id: int):
    acct = svc._lock_account(db, account_id)
    svc.authorize(role, uid, acct['user_id'])
    if acct['mode'] != 'demo':
        db.rollback()
        raise ApiError(403, 'forbidden_scope', 'Chỉ tài khoản demo mới nhận hoặc đặt lại tiền ảo.')
    if acct['status'] == 'closed':
        db.rollback()
        raise ApiError(422, 'account_not_tradable', 'Tài khoản đã đóng.')
    return acct


def open_demo_account(engine, uid: int) -> dict:
    """Mở tài khoản demo cho khách (mỗi khách một cái USD). Đã có thì trả lại cái đó (gọi lặp an toàn). Tiền ảo vẫn phải bấm Nhận tiền ảo."""
    with svc.session(engine) as db:
        db.execute(text("INSERT IGNORE INTO trading_accounts (user_id, currency, mode) VALUES (:u, 'USD', 'demo')"), {'u': uid})
        svc._cash_account(db, uid, 'USD', 'demo')
        row = db.execute(text("SELECT id, currency, leverage, status, mode FROM trading_accounts WHERE user_id=:u AND currency='USD' AND mode='demo'"), {'u': uid}).mappings().one()
        db.commit()
    write_audit(engine, 'demo.open_account', 'trading_account', row['id'], actor_id=uid)
    return dict(row)


def _tx_key(kind: str, account_id: int, idem_key: str, part: str = '') -> str:
    return f'{kind}:{account_id}:{hashlib.sha256(idem_key.encode()).hexdigest()[:32]}{part}'  # <= 100 ký tự


def _post_adjustment(db, key: str, cash: int, fund: int, amount: Decimal, ref_id: int, actor: int, desc: str, cur: str) -> int:
    """amount > 0: quỹ demo -> khách (cash +A, fund -A); amount < 0: khách -> quỹ demo."""
    tx = fled.make_transaction('adjustment', key, [fled.PostingEntry(cash, amount, cur), fled.PostingEntry(fund, -amount, cur)])
    tid = db.execute(text('INSERT INTO ledger_transactions (idempotency_key, kind, ref_type, ref_id, description, created_by) '
                          "VALUES (:k,'adjustment','trading_account',:r,:d,:b)"), {'k': key, 'r': ref_id, 'd': desc, 'b': actor}).lastrowid
    for e in tx.entries:
        db.execute(text('INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount, currency) VALUES (:t,:a,:m,:c)'),
                   {'t': tid, 'a': e.account_id, 'm': e.amount, 'c': e.currency})
    return tid


def _received(db, account_id: int) -> tuple[Decimal, object]:
    """(tổng tiền đã NHẬN từ quỹ demo trong kỳ hiện tại, thời điểm nhận gần nhất), tính hoàn toàn từ sổ cái (không có bộ đếm riêng).
    Kỳ hiện tại bắt đầu từ bút toán cấp của lần đặt lại gần nhất (demo-reset:<acc>:*:grant), kể cả chính nó; chưa đặt lại thì từ đầu.
    Tính các bút toán demo-fund:<acc>:* và demo-reset:<acc>:*:grant vào ví khách; lãi lỗ giao dịch không nằm trong tổng này."""
    r = db.execute(text(
        "SELECT COALESCE(SUM(e.amount),0), MAX(t.created_at) FROM ledger_transactions t JOIN ledger_entries e ON e.transaction_id=t.id "
        "JOIN ledger_accounts a ON a.id=e.ledger_account_id AND a.kind='client_cash_demo' "
        "WHERE (t.idempotency_key LIKE :f OR t.idempotency_key LIKE :g) "
        "AND t.id >= COALESCE((SELECT MAX(id) FROM ledger_transactions WHERE idempotency_key LIKE :g), 0)"),
        {'f': f'{FUND_PREFIX}{account_id}:%', 'g': f'demo-reset:{account_id}:%:grant'}).one()
    return D(r[0]), r[1]


def _tx_amount(db, tid: int) -> Decimal:
    return D(db.execute(text("SELECT e.amount FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.ledger_account_id AND a.kind='client_cash_demo' WHERE e.transaction_id=:t"),
                        {'t': tid}).scalar_one())


def _quota(received: Decimal, cap: int) -> dict:
    return {'received_total': svc.fmt(received), 'limit': svc.fmt(Decimal(cap)), 'remaining': svc.fmt(max(Decimal(cap) - received, Decimal(0)))}


def _result(db, acct, cash: int, tid: int, amount: Decimal, received: Decimal, cap: int) -> dict:
    return {'account_id': acct['id'], 'amount': svc.fmt(amount), 'balance': svc.fmt(svc._balance(db, cash, acct['currency'])),
            **_quota(received, cap), 'ledger_transaction_id': tid}


def fund_status(db, cfg, acct) -> dict:
    received, _ = _received(db, acct['id'])
    return {'account_id': acct['id'], **_quota(received, cfg.demo_fund_max_total)}


def _reset_result(db, cfg, acct, cash: int, tid: int, nord: int, npos: int) -> dict:
    received, _ = _received(db, acct['id'])
    return {'account_id': acct['id'], 'balance': svc.fmt(svc._balance(db, cash, acct['currency'])), **_quota(received, cfg.demo_fund_max_total),
            'orders_deleted': nord, 'positions_deleted': npos, 'ledger_transaction_id': tid}


def fund_account(engine, cfg, role: str, uid: int, account_id: int, idem_key: str) -> dict:
    """Nhận tiền ảo: min(demo_fund_amount, phần còn lại của hạn mức). Hết hạn mức: 422 demo_fund_limit_reached.
    Khoá hàng tài khoản (svc._lock_account) tuần tự hoá mọi lần nhận của cùng tài khoản nên gọi song song không vượt trần."""
    cap, gap = cfg.demo_fund_max_total, cfg.demo_fund_min_interval
    with svc.session(engine) as db:
        acct = _demo_account(db, engine, role, uid, account_id)
        cur = acct['currency']
        fund = _fund_account(engine, cur)
        cash = svc._cash_account(db, acct['user_id'], cur, 'demo')
        key = _tx_key('demo-fund', acct['id'], idem_key)
        received, last = _received(db, acct['id'])
        old = db.execute(text('SELECT id FROM ledger_transactions WHERE idempotency_key=:k'), {'k': key}).scalar()
        if old:  # cùng khoá đã xử lý (phản hồi Redis hết hạn): trả kết quả, không cấp thêm
            amount = _tx_amount(db, old)
            db.rollback()
            return _result(db, acct, cash, old, amount, received, cap)
        remaining = max(Decimal(cap) - received, Decimal(0))
        if remaining <= 0:
            db.rollback()
            raise ApiError(422, 'demo_fund_limit_reached', f'Đã nhận {svc.hum(received)} / {svc.hum(cap)} {cur} tiền ảo. Dùng đặt lại tài khoản demo để nhận lại từ đầu.')
        if last is not None:
            wait = gap - int((db.execute(text('SELECT CURRENT_TIMESTAMP(3)')).scalar() - last).total_seconds())
            if wait > 0:
                db.rollback()
                raise ApiError(429, 'rate_limited', f'Chờ {wait} giây rồi nhận tiếp.', {'Retry-After': str(wait)})
        amount = min(Decimal(cfg.demo_fund_amount), remaining)
        tid = _post_adjustment(db, key, cash, fund, amount, acct['id'], uid, 'Tiền ảo demo (quỹ demo)', cur)
        db.commit()
        out = _result(db, acct, cash, tid, amount, received + amount, cap)
    write_audit(engine, 'demo.fund_account', 'trading_account', account_id, actor_id=uid, detail={'amount': str(amount)})
    return out


def reset_account(engine, cfg, role: str, uid: int, account_id: int, idem_key: str) -> dict:
    """Xoá lệnh, giao dịch khớp, vị thế (và hoa hồng IB đã tính từ chúng) của tài khoản; đưa số dư về demo_fund_amount bằng bút toán kép:
    (1) hoàn số dư hiện có về quỹ demo (cash -B, fund +B, bỏ qua nếu B = 0), (2) cấp lại số tiền ban đầu (khoá demo-reset:<acc>:<băm>:grant).
    Sổ cái chỉ thêm, không xoá. Bút toán (2) chính là MỐC của kỳ nhận tiền mới: tổng đã nhận (_received) chỉ cộng từ bút toán này trở đi,
    nên sau đặt lại received_total = số vừa cấp và có thể nhận tiếp đến hạn mức. Cấp lại bị cắt tối đa bằng hạn mức."""
    amount = min(Decimal(cfg.demo_fund_amount), Decimal(cfg.demo_fund_max_total))
    with svc.session(engine) as db:
        acct = _demo_account(db, engine, role, uid, account_id)
        cur = acct['currency']
        fund = _fund_account(engine, cur)
        cash = svc._cash_account(db, acct['user_id'], cur, 'demo')
        grant_key = _tx_key('demo-reset', acct['id'], idem_key, ':grant')
        old = db.execute(text('SELECT id FROM ledger_transactions WHERE idempotency_key=:k'), {'k': grant_key}).scalar()
        if old:
            db.rollback()
            return _reset_result(db, cfg, acct, cash, old, 0, 0)
        a = {'a': acct['id']}
        db.execute(text('DELETE c FROM commissions c JOIN trades t ON t.id=c.trade_id JOIN positions p ON p.id=t.position_id WHERE p.account_id=:a'), a)
        db.execute(text('DELETE t FROM trades t JOIN positions p ON p.id=t.position_id WHERE p.account_id=:a'), a)
        npos = db.execute(text('DELETE FROM positions WHERE account_id=:a'), a).rowcount
        nord = db.execute(text('DELETE FROM orders WHERE account_id=:a'), a).rowcount
        bal = svc._balance(db, cash, cur)
        if bal != 0:
            _post_adjustment(db, _tx_key('demo-reset', acct['id'], idem_key, ':sweep'), cash, fund, -bal, acct['id'], uid, 'Đặt lại tài khoản demo: hoàn số dư về quỹ demo', cur)
        tid = _post_adjustment(db, grant_key, cash, fund, amount, acct['id'], uid, 'Đặt lại tài khoản demo: cấp lại số dư ban đầu', cur)
        db.execute(text("UPDATE trading_accounts SET status='active' WHERE id=:a AND status='margin_call'"), a)
        db.commit()
        out = _reset_result(db, cfg, acct, cash, tid, nord, npos)
    write_audit(engine, 'demo.reset_account', 'trading_account', account_id, actor_id=uid, detail={'orders': nord, 'positions': npos})
    return out
