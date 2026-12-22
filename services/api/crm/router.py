"""Các đường CRM, cây IB, sổ cái, nạp/rút (contracts/openapi.yaml). app.py tự nạp biến `router`."""
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Header, Path, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from ..core.app import EMAIL, ip_of
from ..core.errors import ApiError
from ..core.idempotency import IdempotentRoute
from ..core.rbac import SEE_ALL, Principal, assert_user_in_scope, get_db, get_principal, require_roles, visible_user_ids
from . import customers, ib, ledger, reports
from .ledger import fmt, iso

router = APIRouter(prefix='/v1')
plain = APIRouter()
idem = APIRouter(route_class=IdempotentRoute)  # chỉ các lệnh ghi tiền: Idempotency-Key bắt buộc

PageQ = Query(1, ge=1)
SizeQ = Query(50, ge=1, le=200)


class CustomerCreate(BaseModel):
    email: str = Field(max_length=255, pattern=EMAIL)
    full_name: str = Field(min_length=1, max_length=255)
    phone: str | None = Field(None, max_length=32)
    password: str = Field(min_length=8, max_length=256)
    ib_user_id: int | None = Field(None, ge=1)


class FundingCreate(BaseModel):
    account_id: int = Field(ge=1)
    kind: str = Field(pattern='^(deposit|withdrawal)$')
    amount: str = Field(max_length=32)


class FundingDecision(BaseModel):
    decision: str = Field(pattern='^(approve|reject)$')
    reason: str | None = Field(None, max_length=255)


# ---- CRM ----
@plain.get('/customers')
def list_customers(q: str | None = Query(None, max_length=100), ib_user_id: int | None = Query(None, ge=1), page: int = PageQ, page_size: int = SizeQ,
                   p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return customers.list_customers(db, p, q, page, page_size, ib_user_id)


@plain.post('/customers', status_code=201)
def create_customer(body: CustomerCreate, request: Request, p: Principal = Depends(require_roles('admin', 'manager', 'ib', 'support'))):
    return customers.create_customer(request.app.state.engine, p, body, ip_of(request))


@plain.get('/customers/{id}')
def get_customer(id: int = Path(ge=1), p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return customers.get_customer(db, p, id)


# ---- cây IB và hoa hồng ----
@plain.get('/ib/tree')
def ib_tree(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return [{**r, 'rebate_per_lot': fmt(r['rebate_per_lot'])} for r in ib.tree_for(db, p.role, p.id)]


@plain.get('/ib/commissions')
def ib_commissions(from_: date | None = Query(None, alias='from'), to: date | None = None, page: int = PageQ,
                   page_size: int = SizeQ, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    where, args = ['ib_user_id = :me'], {'me': p.id}  # chỉ của chính mình, kể cả admin
    if from_:
        where.append('created_at >= :f')
        args['f'] = from_
    if to:
        where.append('created_at < :t')
        args['t'] = to + timedelta(days=1)
    w = ' WHERE ' + ' AND '.join(where)
    total = db.execute(text(f'SELECT COUNT(*) FROM commissions{w}'), args).scalar()
    rows = db.execute(text(f'SELECT id, trade_id, lots, rate, amount, status, created_at FROM commissions{w} '
                           'ORDER BY id DESC LIMIT :lim OFFSET :off'), {**args, 'lim': page_size, 'off': (page - 1) * page_size}).mappings()
    return {'page': page, 'page_size': page_size, 'total': total,
            'items': [{**r, 'lots': fmt(r['lots']), 'rate': fmt(r['rate']), 'amount': fmt(r['amount']), 'created_at': iso(r['created_at'])}
                      for r in rows]}


# ---- sổ cái ----
def _prov(request):
    from ..trading.router import provider_of  # nguồn giá dùng chung với gói giao dịch
    return provider_of(request)


def _scoped_account(db, p, account_id):
    try:
        acct = ledger.get_account(db, account_id)
    except ApiError:
        if p.role in SEE_ALL:
            raise
        raise ApiError(403, 'forbidden_scope') from None  # ID không tồn tại cũng 403: không cho dò ID tài khoản
    assert_user_in_scope(db, p, acct['user_id'])
    return acct


@plain.get('/ledger/balance')
def ledger_balance(request: Request, account_id: int = Query(ge=1), p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    return ledger.account_summary(db, _scoped_account(db, p, account_id), _prov(request))


@plain.get('/ledger/entries')
def ledger_entries(account_id: int = Query(ge=1), page: int = PageQ, page_size: int = SizeQ,
                   p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    acct = _scoped_account(db, p, account_id)
    a = {'u': acct['user_id'], 'c': acct['currency'], 'k': ledger.cash_kind(acct['mode'])}
    base = ("FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id JOIN ledger_accounts la ON la.id = e.ledger_account_id "
            "WHERE la.owner_user_id = :u AND la.kind = :k AND la.currency = :c")
    total = db.execute(text(f'SELECT COUNT(*) {base}'), a).scalar()
    # truy ngược: funding_request_id từ yêu cầu đã ghi sổ; trade_id từ phí (ref trade) hoặc từ lãi lỗ chốt (ref position -> lệnh đóng)
    rows = db.execute(text('SELECT e.id, e.transaction_id, t.kind, e.amount, t.description, e.created_at, '
                           '(SELECT fr.id FROM funding_requests fr WHERE fr.ledger_transaction_id = t.id) AS funding_request_id, '
                           "CASE t.ref_type WHEN 'trade' THEN t.ref_id WHEN 'position' THEN "
                           "(SELECT tr.id FROM trades tr WHERE tr.position_id = t.ref_id AND tr.kind = 'close' ORDER BY tr.id LIMIT 1) END AS trade_id "
                           f'{base} ORDER BY e.id DESC LIMIT :lim OFFSET :off'),
                      {**a, 'lim': page_size, 'off': (page - 1) * page_size}).mappings()
    return {'page': page, 'page_size': page_size, 'total': total,
            'items': [{**r, 'amount': fmt(r['amount']), 'created_at': iso(r['created_at'])} for r in rows]}


# ---- nạp / rút ----
@plain.get('/funding-requests')
def list_funding(status: str | None = Query(None, pattern='^(pending|approved|completed|rejected|cancelled)$'),
                 kind: str | None = Query(None, pattern='^(deposit|withdrawal)$'), user_id: int | None = Query(None, ge=1),
                 ib_user_id: int | None = Query(None, ge=1), from_: date | None = Query(None, alias='from'), to: date | None = None,
                 page: int = PageQ, page_size: int = SizeQ, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    where, args = [], {}
    ids = visible_user_ids(db, p)
    if ids is not None:
        where.append('fr.user_id IN :ids')
        args['ids'] = sorted(ids)
        for v in (user_id, ib_user_id):  # lọc ngoài phạm vi: 403, cùng phản hồi dù ID có tồn tại hay không
            if v is not None and v not in ids:
                raise ApiError(403, 'forbidden_scope', 'Bộ lọc nằm ngoài phạm vi của bạn.')
    for col, v in (('fr.status', status), ('fr.kind', kind), ('fr.user_id', user_id)):
        if v is not None:
            where.append(f'{col} = :{col[3:]}')
            args[col[3:]] = v
    if ib_user_id is not None:
        where.append(f'fr.user_id IN {ledger.BRANCH_CLIENTS}')
        args['ibf'] = ib_user_id
    if from_:
        where.append('fr.requested_at >= :f')
        args['f'] = from_
    if to:
        where.append('fr.requested_at < :t')
        args['t'] = to + timedelta(days=1)
    w = (' WHERE ' + ' AND '.join(where)) if where else ''

    def run(sql):
        t = text(sql)
        return t.bindparams(bindparam('ids', expanding=True)) if 'ids' in args else t
    total = db.execute(run(f'SELECT COUNT(*) FROM funding_requests fr{w}'), args).scalar()
    rows = db.execute(run(f'{ledger.FR_SEL}{w} ORDER BY fr.id DESC LIMIT :lim OFFSET :off'),
                      {**args, 'lim': page_size, 'off': (page - 1) * page_size}).mappings().all()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [ledger.fr_out(r) for r in rows]}


@plain.get('/reports/funding-summary')
def funding_summary(from_: date = Query(alias='from'), to: date = Query(), group_by: str = Query('ib', pattern='^(day|ib)$'),
                    ib_user_id: int | None = Query(None, ge=1), p: Principal = Depends(require_roles('admin', 'manager', 'ib')),
                    db: Session = Depends(get_db)):
    return reports.funding_summary(db, p, from_, to, group_by, ib_user_id)


@idem.post('/funding-requests', status_code=201)
def create_funding(body: FundingCreate, request: Request, response: Response, idempotency_key: str = Header(alias='Idempotency-Key'),
                   p: Principal = Depends(get_principal)):
    out, created = ledger.create_funding(request.app.state.engine, p, body.account_id, body.kind, body.amount, idempotency_key, ip_of(request), _prov(request))
    if not created:
        response.status_code = 200
    return out


@idem.post('/funding-requests/{id}/decision')
def decide(body: FundingDecision, request: Request, id: int = Path(ge=1),
           p: Principal = Depends(require_roles('admin', 'manager', 'risk'))):
    return ledger.decide_funding(request.app.state.engine, p, id, body.decision, body.reason, ip_of(request), _prov(request))


router.include_router(plain)
router.include_router(idem)
