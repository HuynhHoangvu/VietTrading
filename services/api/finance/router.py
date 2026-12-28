"""Tài chính (Pha 7): xem sổ cái, đối soát và điều chỉnh số dư bằng bút toán có người duyệt thứ hai."""
from decimal import Decimal

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance.money import D

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, assert_different_person, get_db, require_permission
from ..crm.ledger import ledger_balance, platform_account_id, post
from ..payments.reconcile import reconcile as payment_reconcile
from .service import adjustment_tx, run_checks, trial_balance, zero_sum

router = APIRouter(prefix='/v1/finance')


class AdjustIn(BaseModel):
    user_id: int = Field(ge=1)
    target_kind: str = Field('client_cash', pattern='^(client_cash|ib_wallet)$')
    counter_kind: str = Field('platform_clearing', pattern='^(platform_pnl|platform_fees|platform_clearing)$')
    currency: str = Field('USD', pattern='^[A-Z]{3}$')
    amount: Decimal = Field(max_digits=20, decimal_places=8)
    reason: str = Field(min_length=3, max_length=255)


class DecisionIn(BaseModel):
    decision: str = Field(pattern='^(approve|reject)$')
    reject_reason: str | None = Field(None, max_length=255)


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


@router.get('/overview')
def overview(p: Principal = Depends(require_permission('ledger.view')), db: Session = Depends(get_db)):
    tb = trial_balance(db)
    return {
        'trial_balance': tb,
        'zero_sum_broken': {c: str(v) for c, v in zero_sum(tb).items()},
        'transactions': db.execute(text('SELECT COUNT(*) FROM ledger_transactions')).scalar(),
        'unbalanced': db.execute(text('SELECT COUNT(*) FROM v_unbalanced_transactions')).scalar(),
        'pending_adjustments': db.execute(text("SELECT COUNT(*) FROM ledger_adjustments WHERE status = 'pending'")).scalar(),
    }


@router.get('/transactions')
def transactions(kind: str | None = Query(None, pattern='^(deposit|withdrawal|pnl_settle|fee|commission_payout|adjustment)$'),
                 before_id: int | None = Query(None, ge=1), limit: int = Query(50, ge=1, le=200),
                 p: Principal = Depends(require_permission('ledger.view')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT t.id, t.kind, t.ref_type, t.ref_id, t.description, t.created_by, t.created_at, '
                           '(SELECT COUNT(*) FROM ledger_entries e WHERE e.transaction_id = t.id) AS entries, '
                           '(SELECT COALESCE(SUM(GREATEST(e.amount, 0)), 0) FROM ledger_entries e WHERE e.transaction_id = t.id) AS volume, '
                           '(SELECT MIN(e.currency) FROM ledger_entries e WHERE e.transaction_id = t.id) AS currency '
                           'FROM ledger_transactions t WHERE (:k IS NULL OR t.kind = :k) AND (:b IS NULL OR t.id < :b) ORDER BY t.id DESC LIMIT :l'),
                      {'k': kind, 'b': before_id, 'l': limit}).mappings().all()
    return [{**r, 'volume': str(D(r['volume'])), 'created_at': _iso(r['created_at'])} for r in rows]


@router.get('/transactions/{id}')
def transaction(id: int = Path(ge=1), p: Principal = Depends(require_permission('ledger.view')), db: Session = Depends(get_db)):
    t = db.execute(text('SELECT id, idempotency_key, kind, ref_type, ref_id, description, created_by, created_at FROM ledger_transactions WHERE id = :i'), {'i': id}).mappings().first()
    if not t:
        raise ApiError(404, 'not_found', 'Không có bút toán.')
    ents = db.execute(text('SELECT e.id, e.ledger_account_id AS account_id, a.kind AS account_kind, a.owner_user_id, u.email AS owner_email, e.amount, e.currency '
                           'FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.ledger_account_id LEFT JOIN users u ON u.id = a.owner_user_id WHERE e.transaction_id = :i ORDER BY e.id'), {'i': id}).mappings().all()
    return {**t, 'created_at': _iso(t['created_at']), 'entries': [{**e, 'amount': str(D(e['amount']))} for e in ents]}


@router.get('/accounts')
def accounts(kind: str | None = Query(None, pattern='^(client_cash|ib_wallet|platform_clearing|platform_fees|platform_pnl)$'), limit: int = Query(100, ge=1, le=200),
             p: Principal = Depends(require_permission('ledger.view')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT a.id, a.kind, a.owner_user_id, u.email AS owner_email, a.currency, COALESCE(b.balance, 0) AS balance FROM ledger_accounts a '
                           'LEFT JOIN v_ledger_balances b ON b.ledger_account_id = a.id AND b.currency = a.currency LEFT JOIN users u ON u.id = a.owner_user_id '
                           'WHERE (:k IS NULL OR a.kind = :k) ORDER BY ABS(COALESCE(b.balance, 0)) DESC, a.id LIMIT :l'), {'k': kind, 'l': limit}).mappings().all()
    return [{**r, 'balance': str(D(r['balance']))} for r in rows]


@router.get('/reconciliation')
def reconciliation(request: Request, p: Principal = Depends(require_permission('ledger.view')), db: Session = Depends(get_db)):
    findings = run_checks(db)
    findings += [{'check': 'payment', 'ref': f['intent_id'], 'detail': f"[{f['code']}] {f['detail']}"} for f in payment_reconcile(request.app.state.engine)]
    return {'ok': not findings, 'findings': findings}


@router.get('/adjustments')
def adjustments(status: str | None = Query(None, pattern='^(pending|posted|rejected)$'), p: Principal = Depends(require_permission('ledger.view')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT a.id, a.user_id, u.email, a.target_kind, a.counter_kind, a.currency, a.amount, a.reason, a.status, a.requested_by, a.requested_at, a.decided_by, a.decided_at, a.reject_reason, a.ledger_transaction_id '
                           'FROM ledger_adjustments a JOIN users u ON u.id = a.user_id WHERE (:s IS NULL OR a.status = :s) ORDER BY a.id DESC LIMIT 200'), {'s': status}).mappings().all()
    return [{**r, 'amount': str(D(r['amount'])), 'requested_at': _iso(r['requested_at']), 'decided_at': _iso(r['decided_at'])} for r in rows]


@router.post('/adjustments', status_code=201)
def request_adjustment(body: AdjustIn, request: Request, p: Principal = Depends(require_permission('ledger.adjust.request'))):
    if body.amount == 0:
        raise ApiError(422, 'validation_error', 'Số tiền điều chỉnh phải khác 0.')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        if not s.execute(text('SELECT 1 FROM users WHERE id = :i'), {'i': body.user_id}).first():
            raise ApiError(404, 'not_found', 'Không có người dùng.')
        new = s.execute(text('INSERT INTO ledger_adjustments (user_id, target_kind, counter_kind, currency, amount, reason, requested_by) VALUES (:u, :tk, :ck, :c, :a, :r, :b)'),
                        {'u': body.user_id, 'tk': body.target_kind, 'ck': body.counter_kind, 'c': body.currency, 'a': body.amount, 'r': body.reason, 'b': p.id}).lastrowid
    write_audit(eng, 'ledger.adjust_request', 'ledger_adjustment', new, actor_id=p.id, ip=ip_of(request), detail={'user_id': body.user_id, 'amount': str(body.amount), 'currency': body.currency})
    return {'id': new, 'status': 'pending'}


@router.post('/adjustments/{id}/decision')
def decide_adjustment(body: DecisionIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('ledger.adjust.decide'))):
    if body.decision == 'reject' and not body.reject_reason:
        raise ApiError(422, 'validation_error', 'Từ chối cần nêu lý do.')
    eng = request.app.state.engine
    # tài khoản nền tảng tạo ngoài giao dịch chính (platform_account_id tự commit dưới khoá), nên lấy trước khi mở giao dịch
    with Session(eng) as s:
        head = s.execute(text('SELECT counter_kind, currency FROM ledger_adjustments WHERE id = :i'), {'i': id}).mappings().first()
    if not head:
        raise ApiError(404, 'not_found', 'Không có yêu cầu.')
    counter = platform_account_id(eng, head['counter_kind'], head['currency'])
    with Session(eng) as s, s.begin():
        adj = s.execute(text('SELECT * FROM ledger_adjustments WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if adj['status'] != 'pending':
            raise ApiError(409, 'adjustment_not_pending', 'Yêu cầu đã được xử lý.')
        assert_different_person(p, adj['requested_by'])
        tid = None
        if body.decision == 'approve':
            s.execute(text('INSERT IGNORE INTO ledger_accounts (owner_user_id, kind, currency) VALUES (:u, :k, :c)'), {'u': adj['user_id'], 'k': adj['target_kind'], 'c': adj['currency']})
            target = s.execute(text('SELECT id FROM ledger_accounts WHERE owner_user_id = :u AND kind = :k AND currency = :c FOR UPDATE'), {'u': adj['user_id'], 'k': adj['target_kind'], 'c': adj['currency']}).scalar_one()
            tx = adjustment_tx(id, target, counter, adj['amount'], adj['currency'])
            if D(adj['amount']) < 0 and ledger_balance(s, target, adj['currency']) + D(adj['amount']) < 0:
                raise ApiError(422, 'insufficient_balance', 'Điều chỉnh làm số dư âm.')
            tid = post(s, tx, ref_type='ledger_adjustment', ref_id=id, created_by=p.id, description=adj['reason'][:255])
        to = 'posted' if body.decision == 'approve' else 'rejected'
        s.execute(text('UPDATE ledger_adjustments SET status = :t, decided_by = :b, decided_at = NOW(3), reject_reason = :r, ledger_transaction_id = :x WHERE id = :i'),
                  {'t': to, 'b': p.id, 'r': body.reject_reason if to == 'rejected' else None, 'x': tid, 'i': id})
    write_audit(eng, f'ledger.adjust_{body.decision}', 'ledger_adjustment', id, actor_id=p.id, ip=ip_of(request), detail={'ledger_transaction_id': tid})
    return {'id': id, 'status': to, 'ledger_transaction_id': tid}
