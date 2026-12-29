"""Chi trả hoa hồng IB theo kỳ. Hoa hồng được GHI NHẬN lúc khách đóng lệnh (status accrued). Manager/admin chốt kỳ (pending),
một người KHÁC duyệt thì ghi sổ kép: platform_fees giảm, ib_wallet từng IB tăng (paid). Chưa có rút tiền từ ví IB ra ngoài."""
from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance import ledger as fl
from libs.finance.money import D

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, require_access
from ..crm.ledger import fmt, iso, ledger_balance, platform_account_id, post

router = APIRouter(prefix='/v1')
MANAGERS = ('admin', 'manager')


class PeriodIn(BaseModel):
    from_: date = Field(alias='from')
    to: date


def _out(r, lines=None) -> dict:
    d = {'id': r['id'], 'from': r['period_from'].isoformat(), 'to': r['period_to'].isoformat(), 'status': r['status'], 'total_amount': fmt(r['total_amount']),
         'ib_count': r['ib_count'], 'created_by_name': r.get('created_by_name'), 'created_at': iso(r['created_at']),
         'decided_by_name': r.get('decided_by_name'), 'decided_at': iso(r['decided_at'])}
    if lines is not None:
        d['lines'] = lines
    return d


_SEL = ('SELECT p.*, uc.full_name AS created_by_name, ud.full_name AS decided_by_name FROM commission_periods p '
        'JOIN users uc ON uc.id = p.created_by LEFT JOIN users ud ON ud.id = p.decided_by')


def _lines(db: Session, period_id: int) -> list[dict]:
    rows = db.execute(text('SELECT c.ib_user_id, u.full_name, COUNT(*) n, SUM(c.lots) lots, SUM(c.amount) amount FROM commissions c JOIN users u ON u.id = c.ib_user_id '
                           'WHERE c.period_id = :p GROUP BY c.ib_user_id, u.full_name ORDER BY SUM(c.amount) DESC'), {'p': period_id}).mappings()
    return [{'ib_user_id': r['ib_user_id'], 'full_name': r['full_name'], 'trades': r['n'], 'lots': fmt(r['lots']), 'amount': fmt(r['amount'])} for r in rows]


@router.get('/commission-periods')
def list_periods(page: int = Query(1, ge=1), page_size: int = Query(30, ge=1, le=100), p: Principal = Depends(require_access(MANAGERS, ('payouts.manage', 'commissions.view'), all_scope=True)), db: Session = Depends(get_db)):
    total = db.execute(text('SELECT COUNT(*) FROM commission_periods')).scalar()
    rows = db.execute(text(f'{_SEL} ORDER BY p.id DESC LIMIT :l OFFSET :o'), {'l': page_size, 'o': (page - 1) * page_size}).mappings().all()
    unassigned = db.execute(text("SELECT COALESCE(SUM(amount), 0) a, COUNT(*) n FROM commissions WHERE status = 'accrued' AND period_id IS NULL")).mappings().one()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [_out(dict(r)) for r in rows],
            'unassigned_amount': fmt(unassigned['a']), 'unassigned_count': unassigned['n']}


@router.get('/commission-periods/{id}')
def get_period(id: int = Path(ge=1), p: Principal = Depends(require_access(MANAGERS, ('payouts.manage', 'commissions.view'), all_scope=True)), db: Session = Depends(get_db)):
    r = db.execute(text(f'{_SEL} WHERE p.id = :i'), {'i': id}).mappings().first()
    if not r:
        raise ApiError(404, 'not_found', 'Không có kỳ chi trả.')
    return _out(dict(r), _lines(db, id))


@router.post('/commission-periods', status_code=201)
def create_period(body: PeriodIn, request: Request, p: Principal = Depends(require_access(MANAGERS, ('payouts.manage',), all_scope=True))):
    if body.from_ > body.to:
        raise ApiError(422, 'validation_error', 'from phải <= to.')
    if body.to >= date.today() + timedelta(days=1):
        raise ApiError(422, 'validation_error', 'Chưa chốt được kỳ trong tương lai.')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        agg = s.execute(text("SELECT COALESCE(SUM(amount), 0) a, COUNT(DISTINCT ib_user_id) n, COUNT(*) c FROM commissions "
                             "WHERE status = 'accrued' AND period_id IS NULL AND created_at >= :f AND created_at < :t FOR UPDATE"),
                        {'f': body.from_, 't': body.to + timedelta(days=1)}).mappings().one()
        if agg['c'] == 0 or D(agg['a']) <= 0:
            raise ApiError(422, 'nothing_to_close', 'Không có hoa hồng chưa chốt trong kỳ này.')
        pid = s.execute(text('INSERT INTO commission_periods (period_from, period_to, total_amount, ib_count, created_by) VALUES (:f, :t, :a, :n, :u)'),
                        {'f': body.from_, 't': body.to, 'a': agg['a'], 'n': agg['n'], 'u': p.id}).lastrowid
        s.execute(text("UPDATE commissions SET period_id = :p WHERE status = 'accrued' AND period_id IS NULL AND created_at >= :f AND created_at < :t"),
                  {'p': pid, 'f': body.from_, 't': body.to + timedelta(days=1)})
        row = s.execute(text(f'{_SEL} WHERE p.id = :i'), {'i': pid}).mappings().one()
        out = _out(dict(row), _lines(s, pid))
    write_audit(eng, 'payout.period_create', 'commission_period', pid, actor_id=p.id, ip=ip_of(request), detail={'total': out['total_amount'], 'ibs': out['ib_count']})
    return out


@router.post('/commission-periods/{id}/approve')
def approve_period(request: Request, id: int = Path(ge=1), p: Principal = Depends(require_access(MANAGERS, ('payouts.manage',), all_scope=True))):
    eng = request.app.state.engine
    fees_id = platform_account_id(eng, 'platform_fees', 'USD')  # tạo trước, giao dịch riêng
    with Session(eng) as s, s.begin():
        r = s.execute(text('SELECT * FROM commission_periods WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not r:
            raise ApiError(404, 'not_found', 'Không có kỳ chi trả.')
        if r['status'] != 'pending':
            raise ApiError(409, 'invalid_transition', f"Kỳ đang ở trạng thái {r['status']}.")
        if r['created_by'] == p.id:
            raise ApiError(403, 'self_approval_forbidden', 'Người chốt kỳ không được tự duyệt kỳ của mình.')
        per_ib = s.execute(text('SELECT ib_user_id, SUM(amount) a FROM commissions WHERE period_id = :p GROUP BY ib_user_id'), {'p': id}).all()
        total = sum((D(a) for _, a in per_ib), Decimal(0))
        if ledger_balance(s, fees_id, 'USD') < total:
            raise ApiError(422, 'insufficient_fees', f'Tài khoản phí của sàn không đủ {fmt(total)} USD để chi trả.')
        payouts = []
        for ib_id, a in per_ib:
            s.execute(text("INSERT IGNORE INTO ledger_accounts (owner_user_id, kind, currency) VALUES (:u, 'ib_wallet', 'USD')"), {'u': ib_id})
            w = s.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id = :u AND kind = 'ib_wallet' AND currency = 'USD'"), {'u': ib_id}).scalar_one()
            payouts.append((w, D(a)))
        tid = post(s, fl.commission_payout(f'commission-period:{id}', fees_id, payouts), ref_type='commission_period', ref_id=id, created_by=p.id, description=f'Chi trả hoa hồng kỳ #{id}')
        s.execute(text("UPDATE commissions SET status = 'paid', ledger_transaction_id = :t WHERE period_id = :p"), {'t': tid, 'p': id})
        s.execute(text("UPDATE commission_periods SET status = 'paid', decided_by = :u, decided_at = UTC_TIMESTAMP(3), ledger_transaction_id = :t WHERE id = :i"), {'u': p.id, 't': tid, 'i': id})
        row = s.execute(text(f'{_SEL} WHERE p.id = :i'), {'i': id}).mappings().one()
        out = _out(dict(row), _lines(s, id))
    write_audit(eng, 'payout.period_approve', 'commission_period', id, actor_id=p.id, ip=ip_of(request), detail={'total': out['total_amount'], 'ledger_transaction_id': tid})
    return out


@router.post('/commission-periods/{id}/cancel')
def cancel_period(request: Request, id: int = Path(ge=1), p: Principal = Depends(require_access(MANAGERS, ('payouts.manage',), all_scope=True))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        r = s.execute(text('SELECT status FROM commission_periods WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not r:
            raise ApiError(404, 'not_found', 'Không có kỳ chi trả.')
        if r['status'] != 'pending':
            raise ApiError(409, 'invalid_transition', f"Kỳ đang ở trạng thái {r['status']}.")
        s.execute(text('UPDATE commissions SET period_id = NULL WHERE period_id = :p'), {'p': id})  # hoa hồng quay về chưa chốt
        s.execute(text("UPDATE commission_periods SET status = 'cancelled', decided_by = :u, decided_at = UTC_TIMESTAMP(3) WHERE id = :i"), {'u': p.id, 'i': id})
    write_audit(eng, 'payout.period_cancel', 'commission_period', id, actor_id=p.id, ip=ip_of(request))
    return {'id': id, 'status': 'cancelled'}


@router.get('/ib/wallet')
def ib_wallet(p: Principal = Depends(require_access(('ib', 'admin', 'manager'), ('commissions.view',))), db: Session = Depends(get_db)):
    """Ví hoa hồng của chính người gọi: số dư (từ sổ cái), đã ghi nhận chưa chốt, đã chốt chờ duyệt."""
    w = db.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id = :u AND kind = 'ib_wallet' AND currency = 'USD'"), {'u': p.id}).scalar()
    bal = ledger_balance(db, w, 'USD') if w else Decimal(0)
    agg = db.execute(text("SELECT COALESCE(SUM(CASE WHEN status = 'accrued' AND period_id IS NULL THEN amount END), 0) open_amt, "
                          "COALESCE(SUM(CASE WHEN status = 'accrued' AND period_id IS NOT NULL THEN amount END), 0) pending_amt, "
                          "COALESCE(SUM(CASE WHEN status = 'paid' THEN amount END), 0) paid_amt FROM commissions WHERE ib_user_id = :u"), {'u': p.id}).mappings().one()
    return {'balance': fmt(bal), 'accrued_open': fmt(agg['open_amt']), 'in_pending_period': fmt(agg['pending_amt']), 'paid_total': fmt(agg['paid_amt']), 'currency': 'USD'}
