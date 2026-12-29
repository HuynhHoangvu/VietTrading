"""Mức quy định có lịch sử: trần rebate IB, ngưỡng bốn mắt, phí theo sản phẩm, rebate từng IB. Admin sửa; manager, risk chỉ đọc (docs/MA_TRAN_QUYEN.md).
Mọi thay đổi ghi policy_changes (lý do bắt buộc) và audit_log."""
from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance.money import D

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, require_access, require_permission
from ..crm import ib as ibmod
from ..crm.ledger import fmt, iso
from .store import DEFAULTS

router = APIRouter(prefix='/v1')
READERS = ('admin', 'manager', 'risk')
SETTINGS = {  # key -> (nhãn, đơn vị, giới hạn dưới, giới hạn trên)
    'ib_max_rebate_per_lot': ('Trần rebate gốc của IB', 'USD/lot', Decimal(0), Decimal(1000)),
    'four_eyes_usd': ('Ngưỡng bốn mắt: risk không được duyệt nạp/rút lớn hơn mức này', 'USD', Decimal(1), Decimal(10_000_000)),
}
MAX_FEE = Decimal(1000)


class SettingIn(BaseModel):
    value: str = Field(max_length=32)
    reason: str = Field(min_length=3, max_length=255)


class FeeIn(BaseModel):
    commission_per_lot: str = Field(max_length=32)
    reason: str = Field(min_length=3, max_length=255)


class GroupFeeIn(FeeIn):
    grp: str = Field(pattern='^(crypto|metal|energy|index|equity|fx|agri)$')


class RebateIn(BaseModel):
    rebate_per_lot: str = Field(max_length=32)
    reason: str = Field(min_length=3, max_length=255)


def _num(v: str, lo: Decimal, hi: Decimal, field: str) -> Decimal:
    try:
        d = D(v.strip())
    except (InvalidOperation, ValueError):
        d = None
    if d is None or not d.is_finite() or d < lo or d > hi:
        raise ApiError(422, 'validation_error', f'Giá trị phải là số trong [{lo:f}, {hi:f}].', errors=[{'field': field, 'message': f'Số trong [{lo:f}, {hi:f}]'}])
    return d


def _log(s: Session, subject: str, old, new, reason: str, uid: int) -> None:
    s.execute(text('INSERT INTO policy_changes (subject, old_value, new_value, reason, changed_by) VALUES (:s, :o, :n, :r, :u)'),
              {'s': subject, 'o': None if old is None else fmt(D(old)), 'n': fmt(D(new)), 'r': reason.strip(), 'u': uid})


@router.get('/policy/settings')
def list_settings(p: Principal = Depends(require_access(READERS, ('policy.view',), all_scope=True)), db: Session = Depends(get_db)):
    rows = {r['key']: r for r in db.execute(text('SELECT s.`key`, s.value, s.updated_at, u.full_name AS by_name FROM platform_settings s LEFT JOIN users u ON u.id = s.updated_by')).mappings()}
    out = []
    for k, (label, unit, lo, hi) in SETTINGS.items():
        r = rows.get(k)
        out.append({'key': k, 'label': label, 'unit': unit, 'value': fmt(D(r['value'] if r else DEFAULTS[k])), 'min': fmt(lo), 'max': fmt(hi),
                    'updated_at': iso(r['updated_at']) if r else None, 'updated_by_name': r['by_name'] if r else None})
    return {'items': out}


@router.put('/policy/settings/{key}')
def put_setting(body: SettingIn, request: Request, key: str = Path(max_length=64), p: Principal = Depends(require_permission('policy.edit'))):
    if key not in SETTINGS:
        raise ApiError(404, 'not_found', 'Không có mức quy định này.')
    _, _, lo, hi = SETTINGS[key]
    new, eng = _num(body.value, lo, hi, 'value'), request.app.state.engine
    with Session(eng) as s, s.begin():
        old = s.execute(text('SELECT value FROM platform_settings WHERE `key` = :k FOR UPDATE'), {'k': key}).scalar()
        if key == 'ib_max_rebate_per_lot':
            top = s.execute(text('SELECT MAX(rebate_per_lot) FROM ib_nodes')).scalar()
            if top is not None and D(top) > new:
                raise ApiError(409, 'cap_below_existing', f'Có IB đang hưởng rebate {D(top):f} USD/lot, cao hơn trần mới. Hạ rebate của IB đó trước.')
        s.execute(text('INSERT INTO platform_settings (`key`, value, updated_by) VALUES (:k, :v, :u) ON DUPLICATE KEY UPDATE value = :v, updated_by = :u'),
                  {'k': key, 'v': f'{new:f}', 'u': p.id})
        _log(s, f'setting:{key}', old, new, body.reason, p.id)
    write_audit(eng, 'policy.setting', 'setting', key, actor_id=p.id, ip=ip_of(request), detail={'from': old, 'to': f'{new:f}', 'reason': body.reason})
    return {'key': key, 'value': fmt(new)}


@router.get('/policy/fees')
def list_fees(grp: str | None = Query(None, max_length=16), q: str | None = Query(None, max_length=60), page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
              p: Principal = Depends(require_access(READERS, ('policy.view',), all_scope=True)), db: Session = Depends(get_db)):
    where, args = ["status <> 'delisted'"], {}
    if grp:
        where.append('grp = :g')
        args['g'] = grp
    if q and q.strip():
        where.append('(symbol LIKE :q OR name LIKE :q)')
        args['q'] = '%' + q.strip().replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
    w = ' WHERE ' + ' AND '.join(where)
    total = db.execute(text(f'SELECT COUNT(*) FROM instruments{w}'), args).scalar()
    rows = db.execute(text(f'SELECT id, symbol, name, grp, commission_per_lot, status FROM instruments{w} ORDER BY grp, symbol LIMIT :l OFFSET :o'),
                      {**args, 'l': page_size, 'o': (page - 1) * page_size}).mappings()
    groups = db.execute(text("SELECT grp, COUNT(*) n, MIN(commission_per_lot) lo, MAX(commission_per_lot) hi FROM instruments WHERE status <> 'delisted' GROUP BY grp ORDER BY grp")).mappings()
    return {'page': page, 'page_size': page_size, 'total': total,
            'items': [{**r, 'commission_per_lot': fmt(r['commission_per_lot'])} for r in rows],
            'groups': [{'grp': g['grp'], 'count': g['n'], 'min': fmt(g['lo']), 'max': fmt(g['hi'])} for g in groups]}


@router.put('/policy/fees/{id}')
def put_fee(body: FeeIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('policy.edit'))):
    new, eng = _num(body.commission_per_lot, Decimal(0), MAX_FEE, 'commission_per_lot'), request.app.state.engine
    with Session(eng) as s, s.begin():
        r = s.execute(text('SELECT symbol, commission_per_lot FROM instruments WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not r:
            raise ApiError(404, 'not_found', 'Không có sản phẩm.')
        if D(r['commission_per_lot']) != new:
            s.execute(text('UPDATE instruments SET commission_per_lot = :f WHERE id = :i'), {'f': f'{new:f}', 'i': id})
            _log(s, f"fee:{r['symbol']}", r['commission_per_lot'], new, body.reason, p.id)
    request.app.state.catalog_rows = None  # bảng instruments đã đổi: bỏ cache danh mục của GET /v1/instruments
    write_audit(eng, 'policy.fee', 'instrument', id, actor_id=p.id, ip=ip_of(request), detail={'symbol': r['symbol'], 'from': fmt(r['commission_per_lot']), 'to': f'{new:f}', 'reason': body.reason})
    return {'id': id, 'symbol': r['symbol'], 'commission_per_lot': fmt(new)}


@router.put('/policy/fees')
def put_group_fee(body: GroupFeeIn, request: Request, p: Principal = Depends(require_permission('policy.edit'))):
    new, eng = _num(body.commission_per_lot, Decimal(0), MAX_FEE, 'commission_per_lot'), request.app.state.engine
    changed = 0
    with Session(eng) as s, s.begin():
        rows = s.execute(text("SELECT id, symbol, commission_per_lot FROM instruments WHERE grp = :g AND status <> 'delisted' FOR UPDATE"), {'g': body.grp}).mappings().all()
        for r in rows:
            if D(r['commission_per_lot']) != new:
                s.execute(text('UPDATE instruments SET commission_per_lot = :f WHERE id = :i'), {'f': f'{new:f}', 'i': r['id']})
                _log(s, f"fee:{r['symbol']}", r['commission_per_lot'], new, body.reason, p.id)
                changed += 1
    request.app.state.catalog_rows = None
    write_audit(eng, 'policy.fee_group', 'instrument_group', body.grp, actor_id=p.id, ip=ip_of(request), detail={'to': f'{new:f}', 'changed': changed, 'reason': body.reason})
    return {'grp': body.grp, 'commission_per_lot': fmt(new), 'changed': changed}


@router.patch('/ib/nodes/{user_id}')
def patch_rebate(body: RebateIn, request: Request, user_id: int = Path(ge=1), p: Principal = Depends(require_permission('ib.edit'))):
    new, eng = _num(body.rebate_per_lot, Decimal(0), Decimal(1000), 'rebate_per_lot'), request.app.state.engine
    with Session(eng) as s, s.begin():
        old = s.execute(text('SELECT rebate_per_lot FROM ib_nodes WHERE user_id = :u FOR UPDATE'), {'u': user_id}).scalar()
        if old is None:
            raise ApiError(404, 'not_found', 'Nút IB không tồn tại.')
        ibmod.set_rebate(s, user_id, new)  # kiểm trần, con <= cha trên cả cây
        _log(s, f'rebate:{user_id}', old, new, body.reason, p.id)
    write_audit(eng, 'policy.rebate', 'user', user_id, actor_id=p.id, ip=ip_of(request), detail={'from': fmt(old), 'to': f'{new:f}', 'reason': body.reason})
    return {'user_id': user_id, 'rebate_per_lot': fmt(new)}


@router.get('/policy/history')
def history(prefix: str | None = Query(None, max_length=64), page: int = Query(1, ge=1), page_size: int = Query(30, ge=1, le=200),
            p: Principal = Depends(require_access(READERS, ('policy.view',), all_scope=True)), db: Session = Depends(get_db)):
    w, args = '', {}
    if prefix:
        w, args = ' WHERE c.subject LIKE :p', {'p': prefix.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'}
    total = db.execute(text(f'SELECT COUNT(*) FROM policy_changes c{w}'), args).scalar()
    rows = db.execute(text(f'SELECT c.id, c.subject, c.old_value, c.new_value, c.reason, c.created_at, u.full_name AS changed_by_name FROM policy_changes c '
                           f'LEFT JOIN users u ON u.id = c.changed_by{w} ORDER BY c.id DESC LIMIT :l OFFSET :o'), {**args, 'l': page_size, 'o': (page - 1) * page_size}).mappings()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [{**r, 'created_at': iso(r['created_at'])} for r in rows]}
