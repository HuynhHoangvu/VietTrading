"""Quản lý sản phẩm và giới hạn rủi ro (Pha 6). Đổi thông số hợp đồng: yêu cầu có lý do, duyệt bởi NGƯỜI KHÁC, có giá trị cũ và mới. Lịch sử ghi cả vào policy_changes."""
import json
from decimal import Decimal

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, assert_different_person, get_db, require_permission
from .service import EDITABLE, validate_params

router = APIRouter(prefix='/v1')


class ChangeIn(BaseModel):
    changes: dict[str, str] = Field(min_length=1, max_length=len(EDITABLE))
    reason: str = Field(min_length=3, max_length=255)


class DecisionIn(BaseModel):
    decision: str = Field(pattern='^(approve|reject)$')


class LimitIn(BaseModel):
    scope_kind: str = Field(pattern='^(global|group|instrument)$')
    scope_value: str = Field('', max_length=32)
    max_open_lots: Decimal | None = Field(None, gt=0, max_digits=20, decimal_places=8)  # None = gỡ giới hạn
    reason: str = Field(min_length=3, max_length=255)


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


def _num(row) -> dict:
    return {k: (str(v) if isinstance(v, Decimal) else v) for k, v in row.items()}


@router.get('/products')
def products(p: Principal = Depends(require_permission('catalog.view')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT i.id, i.symbol, i.name, i.grp, i.status, i.contract_size, i.tick_size, i.margin_rate, i.maintenance_rate, i.min_qty, i.max_qty, i.qty_step, i.commission_per_lot, '
                           "EXISTS (SELECT 1 FROM instrument_param_changes c WHERE c.instrument_id = i.id AND c.status = 'pending') AS has_pending FROM instruments i ORDER BY i.grp, i.symbol")).mappings().all()
    return [{**_num(dict(r)), 'has_pending': bool(r['has_pending'])} for r in rows]


@router.get('/products/changes')
def changes(status: str | None = Query(None, pattern='^(pending|applied|rejected)$'), p: Principal = Depends(require_permission('catalog.view')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT c.id, c.instrument_id, i.symbol, c.status, c.old_values, c.new_values, c.reason, c.requested_by, c.requested_at, c.decided_by, c.decided_at '
                           'FROM instrument_param_changes c JOIN instruments i ON i.id = c.instrument_id WHERE (:s IS NULL OR c.status = :s) ORDER BY c.id DESC LIMIT 200'), {'s': status}).mappings().all()
    load = lambda v: json.loads(v) if isinstance(v, (str, bytes)) else v  # noqa: E731
    return [{**r, 'old_values': load(r['old_values']), 'new_values': load(r['new_values']), 'requested_at': _iso(r['requested_at']), 'decided_at': _iso(r['decided_at'])} for r in rows]


@router.post('/products/{id}/changes', status_code=201)
def request_change(body: ChangeIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('catalog.edit'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        cur = s.execute(text('SELECT * FROM instruments WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not cur:
            raise ApiError(404, 'not_found', 'Không có sản phẩm.')
        if cur['status'] == 'delisted':
            raise ApiError(409, 'instrument_delisted', 'Sản phẩm đã ngừng niêm yết.')
        errs = validate_params(dict(cur), body.changes)
        if errs:
            raise ApiError(422, 'params_invalid', 'Thông số chưa hợp lệ: ' + ', '.join(errs), errors=[{'field': e.split(':')[-1], 'message': e} for e in errs])
        old = {k: str(cur[k]) for k in body.changes}
        if all(Decimal(old[k]) == Decimal(v) if k != 'status' else old[k] == v for k, v in body.changes.items()):
            raise ApiError(422, 'validation_error', 'Không có gì khác giá trị hiện tại.')
        if s.execute(text("SELECT 1 FROM instrument_param_changes WHERE instrument_id = :i AND status = 'pending'"), {'i': id}).first():
            raise ApiError(409, 'change_pending', 'Sản phẩm này đã có yêu cầu đổi thông số đang chờ.')
        new = s.execute(text('INSERT INTO instrument_param_changes (instrument_id, old_values, new_values, reason, requested_by) VALUES (:i, :o, :n, :r, :u)'),
                        {'i': id, 'o': json.dumps(old), 'n': json.dumps(body.changes), 'r': body.reason, 'u': p.id}).lastrowid
    write_audit(eng, 'product.change_request', 'instrument', id, actor_id=p.id, ip=ip_of(request), detail={'request': new, 'changes': body.changes})
    return {'id': new, 'status': 'pending'}


@router.post('/products/changes/{id}/decision')
def decide(body: DecisionIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('catalog.approve'))):
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        req = s.execute(text('SELECT * FROM instrument_param_changes WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not req:
            raise ApiError(404, 'not_found', 'Không có yêu cầu.')
        if req['status'] != 'pending':
            raise ApiError(409, 'change_not_pending', 'Yêu cầu đã được xử lý.')
        assert_different_person(p, req['requested_by'])
        changes_ = json.loads(req['new_values']) if isinstance(req['new_values'], (str, bytes)) else req['new_values']
        to = 'rejected'
        if body.decision == 'approve':
            cur = s.execute(text('SELECT * FROM instruments WHERE id = :i FOR UPDATE'), {'i': req['instrument_id']}).mappings().first()
            errs = validate_params(dict(cur), changes_)  # kiểm lại trên giá trị hiện tại, vì có thể đã đổi từ lúc yêu cầu
            if errs:
                raise ApiError(422, 'params_invalid', 'Thông số không còn hợp lệ: ' + ', '.join(errs))
            for k, v in changes_.items():
                s.execute(text(f'UPDATE instruments SET {k} = :v WHERE id = :i'), {'v': v, 'i': req['instrument_id']})  # k đã qua EDITABLE ở validate_params
                s.execute(text('INSERT INTO policy_changes (subject, old_value, new_value, reason, changed_by) VALUES (:s, :o, :n, :r, :u)'),
                          {'s': f"param:{cur['symbol']}:{k}"[:96], 'o': str(cur[k])[:64], 'n': v[:64], 'r': req['reason'], 'u': p.id})
            to = 'applied'
        s.execute(text('UPDATE instrument_param_changes SET status = :t, decided_by = :b, decided_at = NOW(3) WHERE id = :i'), {'t': to, 'b': p.id, 'i': id})
    request.app.state.catalog_rows = None  # bỏ cache danh mục của GET /v1/instruments
    write_audit(eng, f'product.change_{body.decision}', 'instrument', req['instrument_id'], actor_id=p.id, ip=ip_of(request), detail={'request': id})
    return {'id': id, 'status': to}


@router.get('/risk/limits')
def limits(p: Principal = Depends(require_permission('risk.limits.view')), db: Session = Depends(get_db)):
    rows = db.execute(text('SELECT scope_kind, scope_value, max_open_lots, updated_at FROM risk_limits ORDER BY FIELD(scope_kind, "global", "group", "instrument"), scope_value')).mappings().all()
    return [{**r, 'max_open_lots': str(r['max_open_lots']), 'updated_at': _iso(r['updated_at'])} for r in rows]


@router.put('/risk/limits')
def set_limit(body: LimitIn, request: Request, p: Principal = Depends(require_permission('risk.limits.edit'))):
    if (body.scope_kind == 'global') != (body.scope_value == ''):
        raise ApiError(422, 'validation_error', 'Giới hạn global không có giá trị phạm vi, còn nhóm hoặc mã thì bắt buộc.')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        if body.scope_kind == 'group' and not s.execute(text('SELECT 1 FROM instruments WHERE grp = :g LIMIT 1'), {'g': body.scope_value}).first():
            raise ApiError(404, 'not_found', 'Không có nhóm hàng này.')
        if body.scope_kind == 'instrument' and not s.execute(text('SELECT 1 FROM instruments WHERE symbol = :g'), {'g': body.scope_value}).first():
            raise ApiError(404, 'not_found', 'Không có mã này.')
        old = s.execute(text('SELECT max_open_lots FROM risk_limits WHERE scope_kind = :k AND scope_value = :v FOR UPDATE'), {'k': body.scope_kind, 'v': body.scope_value}).scalar()
        if body.max_open_lots is None:
            s.execute(text('DELETE FROM risk_limits WHERE scope_kind = :k AND scope_value = :v'), {'k': body.scope_kind, 'v': body.scope_value})
        else:
            s.execute(text('INSERT INTO risk_limits (scope_kind, scope_value, max_open_lots, updated_by) VALUES (:k, :v, :m, :u) ON DUPLICATE KEY UPDATE max_open_lots = VALUES(max_open_lots), updated_by = VALUES(updated_by)'),
                      {'k': body.scope_kind, 'v': body.scope_value, 'm': body.max_open_lots, 'u': p.id})
        s.execute(text('INSERT INTO policy_changes (subject, old_value, new_value, reason, changed_by) VALUES (:s, :o, :n, :r, :u)'),
                  {'s': f'risk_limit:{body.scope_kind}:{body.scope_value}'[:96], 'o': None if old is None else str(old), 'n': 'none' if body.max_open_lots is None else str(body.max_open_lots), 'r': body.reason, 'u': p.id})
    write_audit(eng, 'risk.limit_set', 'risk_limit', 0, actor_id=p.id, ip=ip_of(request), detail={'kind': body.scope_kind, 'value': body.scope_value, 'max': None if body.max_open_lots is None else str(body.max_open_lots)})
    return {'scope_kind': body.scope_kind, 'scope_value': body.scope_value, 'max_open_lots': None if body.max_open_lots is None else str(body.max_open_lots)}
