"""Plan hoa hồng có phiên bản và sổ hoa hồng (Pha 5). Plan đã kích hoạt không sửa, đổi bằng phiên bản mới. Kích hoạt cần người thứ hai.
Chi trả theo kỳ vẫn ở services/api/payouts (đọc commissions.status = 'accrued', tức Available)."""
from datetime import datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from libs.finance.commission_plan import CALC_TYPES, Plan, Rule, can_move, validate_plan
from libs.finance.money import D

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, assert_different_person, get_db, get_principal, require_permission
from .service import load_plan

router = APIRouter(prefix='/v1/commission')


class RuleIn(BaseModel):
    level: int = Field(ge=1, le=10)
    rate: Decimal = Field(ge=0, max_digits=20, decimal_places=8)
    tier_min_lots: Decimal = Field(Decimal(0), ge=0, max_digits=20, decimal_places=8)


class PlanIn(BaseModel):
    plan_key: str = Field(pattern=r'^[A-Za-z0-9_-]{2,32}$')
    name: str = Field(min_length=2, max_length=120)
    calc_type: str = Field(pattern='^(' + '|'.join(CALC_TYPES) + ')$')
    budget_per_lot: Decimal = Field(Decimal(0), ge=0, max_digits=20, decimal_places=8)
    instrument_group: str | None = Field(None, pattern='^(metal|energy|agri|crypto|index|equity|fx)$')
    requires_review: bool = False
    rules: list[RuleIn] = Field(min_length=1, max_length=40)


class PlanEdit(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=120)
    budget_per_lot: Decimal | None = Field(None, ge=0, max_digits=20, decimal_places=8)
    instrument_group: str | None = Field(None, pattern='^(metal|energy|agri|crypto|index|equity|fx)$')
    requires_review: bool | None = None
    rules: list[RuleIn] | None = Field(None, min_length=1, max_length=40)


class ActivateIn(BaseModel):
    effective_from: datetime | None = None


class AssignIn(BaseModel):
    plan_id: int | None = Field(None, ge=1)


class ReviewIn(BaseModel):
    decision: str = Field(pattern='^(approve|reject)$')
    note: str | None = Field(None, max_length=255)


class ReverseIn(BaseModel):
    reason: str = Field(min_length=3, max_length=255)


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


def _plan_out(db: Session, row, with_rules=True) -> dict:
    d = {k: row[k] for k in ('id', 'plan_key', 'version', 'name', 'calc_type', 'status', 'instrument_group', 'created_by', 'approved_by')}
    d.update(budget_per_lot=str(row['budget_per_lot']), requires_review=bool(row['requires_review']), effective_from=_iso(row['effective_from']), effective_to=_iso(row['effective_to']),
             used=bool(db.execute(text('SELECT 1 FROM commissions WHERE plan_id = :i LIMIT 1'), {'i': row['id']}).first()),
             assigned=db.execute(text('SELECT COUNT(*) FROM commission_plan_assignments WHERE plan_id = :i AND effective_to IS NULL'), {'i': row['id']}).scalar())
    if with_rules:
        d['rules'] = [{'level': r[0], 'rate': str(r[1]), 'tier_min_lots': str(r[2])} for r in db.execute(text('SELECT level, rate, tier_min_lots FROM commission_rules WHERE plan_id = :i ORDER BY level, tier_min_lots'), {'i': row['id']})]
    return d


def _put_rules(s: Session, plan_id: int, rules: list[RuleIn]) -> None:
    s.execute(text('DELETE FROM commission_rules WHERE plan_id = :i'), {'i': plan_id})
    for r in rules:
        s.execute(text('INSERT INTO commission_rules (plan_id, level, rate, tier_min_lots) VALUES (:p, :l, :r, :t)'), {'p': plan_id, 'l': r.level, 'r': r.rate, 't': r.tier_min_lots})


def _domain(calc_type: str, budget, rules) -> Plan:
    return Plan(calc_type, D(budget), tuple(Rule(r.level, D(r.rate), D(r.tier_min_lots)) for r in rules))


@router.get('/plans')
def plans(p: Principal = Depends(require_permission('commission.plans.view')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT * FROM commission_plans ORDER BY plan_key, version DESC')).mappings().all()
    return [_plan_out(db, r) for r in rows]


@router.post('/plans', status_code=201)
def create_plan(body: PlanIn, request: Request, p: Principal = Depends(require_permission('commission.plans.edit'))):
    eng = request.app.state.engine
    try:
        with Session(eng) as s, s.begin():
            ver = (s.execute(text('SELECT MAX(version) FROM commission_plans WHERE plan_key = :k FOR UPDATE'), {'k': body.plan_key.upper()}).scalar() or 0) + 1
            new = s.execute(text('INSERT INTO commission_plans (plan_key, version, name, calc_type, budget_per_lot, instrument_group, requires_review, created_by) VALUES (:k, :v, :n, :c, :b, :g, :r, :u)'),
                            {'k': body.plan_key.upper(), 'v': ver, 'n': body.name.strip(), 'c': body.calc_type, 'b': body.budget_per_lot, 'g': body.instrument_group, 'r': int(body.requires_review), 'u': p.id}).lastrowid
            _put_rules(s, new, body.rules)
    except IntegrityError:
        raise ApiError(422, 'validation_error', 'Cấp và mức khối lượng bị trùng trong các rule.') from None
    write_audit(eng, 'commission.plan_create', 'commission_plan', new, actor_id=p.id, ip=ip_of(request), detail={'key': body.plan_key.upper(), 'version': ver})
    return {'id': new, 'version': ver, 'status': 'draft'}


@router.put('/plans/{id}')
def edit_plan(body: PlanEdit, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('commission.plans.edit'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT status FROM commission_plans WHERE id = :i FOR UPDATE'), {'i': id}).scalar()
        if cur is None:
            raise ApiError(404, 'not_found', 'Không có plan.')
        if cur != 'draft':
            raise ApiError(409, 'plan_locked', 'Plan đã kích hoạt, không sửa. Tạo phiên bản mới.')
        for col, val in (('name', body.name), ('budget_per_lot', body.budget_per_lot), ('instrument_group', body.instrument_group), ('requires_review', None if body.requires_review is None else int(body.requires_review))):
            if val is not None:
                s.execute(text(f'UPDATE commission_plans SET {col} = :v WHERE id = :i'), {'v': val, 'i': id})  # tên cột lấy từ danh sách cố định ở trên
        if body.rules is not None:
            _put_rules(s, id, body.rules)
    write_audit(eng, 'commission.plan_edit', 'commission_plan', id, actor_id=p.id, ip=ip_of(request), detail={})
    return {'id': id}


@router.post('/plans/{id}/new-version', status_code=201)
def new_version(request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('commission.plans.edit'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        src = s.execute(text('SELECT * FROM commission_plans WHERE id = :i'), {'i': id}).mappings().first()
        if not src:
            raise ApiError(404, 'not_found', 'Không có plan.')
        ver = s.execute(text('SELECT MAX(version) FROM commission_plans WHERE plan_key = :k FOR UPDATE'), {'k': src['plan_key']}).scalar() + 1
        new = s.execute(text('INSERT INTO commission_plans (plan_key, version, name, calc_type, budget_per_lot, instrument_group, requires_review, created_by) VALUES (:k, :v, :n, :c, :b, :g, :r, :u)'),
                        {'k': src['plan_key'], 'v': ver, 'n': src['name'], 'c': src['calc_type'], 'b': src['budget_per_lot'], 'g': src['instrument_group'], 'r': src['requires_review'], 'u': p.id}).lastrowid
        s.execute(text('INSERT INTO commission_rules (plan_id, level, rate, tier_min_lots) SELECT :n, level, rate, tier_min_lots FROM commission_rules WHERE plan_id = :i'), {'n': new, 'i': id})
    write_audit(eng, 'commission.plan_version', 'commission_plan', new, actor_id=p.id, ip=ip_of(request), detail={'from': id, 'version': ver})
    return {'id': new, 'version': ver, 'status': 'draft'}


@router.post('/plans/{id}/activate')
def activate(body: ActivateIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('commission.plans.activate'))):
    """Bốn mắt theo NGƯỜI: người tạo plan không tự kích hoạt. Kích hoạt lưu trữ phiên bản active trước và chuyển các IB đang dùng bản cũ sang bản mới."""
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        loaded = load_plan(s, id)
        if not loaded:
            raise ApiError(404, 'not_found', 'Không có plan.')
        info, plan = loaded
        if info['status'] != 'draft':
            raise ApiError(409, 'plan_locked', 'Chỉ plan nháp mới kích hoạt.')
        assert_different_person(p, info['created_by'])
        errs = validate_plan(plan)
        if errs:
            raise ApiError(422, 'plan_invalid', 'Plan chưa hợp lệ: ' + ', '.join(errs), errors=[{'field': 'rules', 'message': e} for e in errs])
        old = [r[0] for r in s.execute(text("SELECT id FROM commission_plans WHERE plan_key = :k AND status = 'active' FOR UPDATE"), {'k': info['plan_key']})]
        s.execute(text("UPDATE commission_plans SET status = 'active', approved_by = :a, activated_at = NOW(3), effective_from = COALESCE(:f, NOW(3)) WHERE id = :i"), {'a': p.id, 'f': body.effective_from, 'i': id})
        for oid in old:
            s.execute(text("UPDATE commission_plans SET status = 'archived', effective_to = NOW(3) WHERE id = :i"), {'i': oid})
            moved = [r[0] for r in s.execute(text('SELECT ib_user_id FROM commission_plan_assignments WHERE plan_id = :i AND effective_to IS NULL'), {'i': oid})]
            s.execute(text('UPDATE commission_plan_assignments SET effective_to = NOW(3) WHERE plan_id = :i AND effective_to IS NULL'), {'i': oid})
            for ib in moved:
                s.execute(text('INSERT INTO commission_plan_assignments (ib_user_id, plan_id, assigned_by) VALUES (:u, :p, :a)'), {'u': ib, 'p': id, 'a': p.id})
    write_audit(eng, 'commission.plan_activate', 'commission_plan', id, actor_id=p.id, ip=ip_of(request), detail={'replaced': old})
    return {'id': id, 'status': 'active'}


@router.post('/plans/{id}/archive')
def archive(request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('commission.plans.activate'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT status FROM commission_plans WHERE id = :i FOR UPDATE'), {'i': id}).scalar()
        if cur != 'active':
            raise ApiError(409, 'plan_locked', 'Chỉ plan đang hoạt động mới lưu trữ.')
        s.execute(text("UPDATE commission_plans SET status = 'archived', effective_to = NOW(3) WHERE id = :i"), {'i': id})
    write_audit(eng, 'commission.plan_archive', 'commission_plan', id, actor_id=p.id, ip=ip_of(request), detail={})
    return {'id': id, 'status': 'archived'}


@router.put('/ib/{user_id}/plan')
def assign_plan(body: AssignIn, request: Request, user_id: int = Path(ge=1), p: Principal = Depends(require_permission('commission.plans.edit'))):
    """Gán plan cho IB (có hiệu lực từ lúc gán). plan_id null: về mô hình chênh lệch cũ. Hoa hồng đã phát sinh giữ nguyên."""
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        if not s.execute(text('SELECT 1 FROM ib_nodes WHERE user_id = :u'), {'u': user_id}).first():
            raise ApiError(404, 'not_found', 'Người này không có trong cây IB.')
        if body.plan_id is not None and s.execute(text('SELECT status FROM commission_plans WHERE id = :i'), {'i': body.plan_id}).scalar() != 'active':
            raise ApiError(422, 'plan_invalid', 'Chỉ gán plan đang hoạt động.')
        s.execute(text('UPDATE commission_plan_assignments SET effective_to = NOW(3) WHERE ib_user_id = :u AND effective_to IS NULL'), {'u': user_id})
        if body.plan_id is not None:
            s.execute(text('INSERT INTO commission_plan_assignments (ib_user_id, plan_id, assigned_by) VALUES (:u, :p, :a)'), {'u': user_id, 'p': body.plan_id, 'a': p.id})
    write_audit(eng, 'commission.plan_assign', 'user', user_id, actor_id=p.id, ip=ip_of(request), detail={'plan_id': body.plan_id})
    return {'user_id': user_id, 'plan_id': body.plan_id}


_ENTRY = ('SELECT c.id, c.trade_id, c.ib_user_id, u.full_name AS ib_name, c.lots, c.rate, c.amount, c.currency, c.status, c.plan_id, c.plan_version, c.rule_level, c.account_id, '
          'c.period_id, c.reversal_of, c.review_note, c.created_at FROM commissions c JOIN users u ON u.id = c.ib_user_id ')


def _entry_out(r) -> dict:
    return {**r, 'lots': str(r['lots']), 'rate': str(r['rate']), 'amount': str(r['amount']), 'created_at': _iso(r['created_at'])}


@router.get('/entries')
def entries(status: str | None = Query(None, pattern='^(pending|under_review|approved|accrued|paid|rejected|reversed)$'), page: int = Query(1, ge=1),
            p: Principal = Depends(require_permission('commission.plans.view')), db: Session = Depends(get_db)):
    rows = db.execute(text(_ENTRY + 'WHERE (:s IS NULL OR c.status = :s) ORDER BY c.id DESC LIMIT 50 OFFSET :o'), {'s': status, 'o': (page - 1) * 50}).mappings().all()
    total = db.execute(text('SELECT COUNT(*) FROM commissions WHERE (:s IS NULL OR status = :s)'), {'s': status}).scalar()
    return {'page': page, 'page_size': 50, 'total': total, 'items': [_entry_out(r) for r in rows]}


@router.get('/entries/mine')
def my_entries(page: int = Query(1, ge=1), p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    rows = db.execute(text(_ENTRY + 'WHERE c.ib_user_id = :u ORDER BY c.id DESC LIMIT 50 OFFSET :o'), {'u': p.id, 'o': (page - 1) * 50}).mappings().all()
    total = db.execute(text('SELECT COUNT(*) FROM commissions WHERE ib_user_id = :u'), {'u': p.id}).scalar()
    return {'page': page, 'page_size': 50, 'total': total, 'items': [_entry_out(r) for r in rows]}


@router.post('/entries/{id}/review')
def review(body: ReviewIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('commission.entries.review'))):
    eng = request.app.state.engine
    to = 'accrued' if body.decision == 'approve' else 'rejected'
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT status, ib_user_id FROM commissions WHERE id = :i FOR UPDATE'), {'i': id}).first()
        if not cur:
            raise ApiError(404, 'not_found', 'Không có dòng hoa hồng.')
        if not can_move(cur[0], to):
            raise ApiError(409, 'entry_transition_invalid', f'Không đổi được từ {cur[0]} sang {to}.')
        assert_different_person(p, cur[1])  # không tự duyệt hoa hồng của chính mình
        s.execute(text('UPDATE commissions SET status = :t, review_note = :n WHERE id = :i'), {'t': to, 'n': body.note, 'i': id})
    write_audit(eng, f'commission.entry_{body.decision}', 'commission', id, actor_id=p.id, ip=ip_of(request), detail={'note': body.note})
    return {'id': id, 'status': to}


@router.post('/entries/{id}/reverse')
def reverse(body: ReverseIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('commission.entries.review'))):
    """Đảo dòng hoa hồng chưa vào kỳ chi trả. Dòng đã chi trả đi qua điều chỉnh sổ cái (Pha 7), không đảo trực tiếp."""
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT status, period_id FROM commissions WHERE id = :i FOR UPDATE'), {'i': id}).first()
        if not cur:
            raise ApiError(404, 'not_found', 'Không có dòng hoa hồng.')
        if cur[0] == 'paid' or cur[1] is not None:
            raise ApiError(409, 'entry_in_period', 'Dòng đã vào kỳ chi trả hoặc đã chi, cần điều chỉnh qua sổ cái.')
        if not can_move(cur[0], 'reversed'):
            raise ApiError(409, 'entry_transition_invalid', f'Không đảo được dòng ở trạng thái {cur[0]}.')
        s.execute(text("UPDATE commissions SET status = 'reversed', review_note = :n WHERE id = :i"), {'n': body.reason, 'i': id})
    write_audit(eng, 'commission.entry_reverse', 'commission', id, actor_id=p.id, ip=ip_of(request), detail={'reason': body.reason})
    return {'id': id, 'status': 'reversed'}
