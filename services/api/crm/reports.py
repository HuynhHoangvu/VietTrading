"""Báo cáo nạp/rút: chỉ yêu cầu ĐÃ GHI SỔ; số tiền lấy từ bút toán client_cash trong sổ cái, không từ cột amount tự khai.

Kỳ lọc theo funding_requests.requested_at (UTC, gồm ngày to), đúng như bộ lọc from/to của GET /funding-requests để truy chi tiết.
"""
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from libs.finance.money import D, add

from ..core.errors import ApiError
from ..core.rbac import Principal, visible_user_ids
from .ledger import fmt

MAX_DAYS = 366
# một dòng = một yêu cầu đã ghi sổ + bút toán client_cash của khách (dương = nạp, âm = rút)
_BASE = ('FROM funding_requests fr JOIN client_profiles cp ON cp.user_id = fr.user_id '
         'JOIN ledger_entries e ON e.transaction_id = fr.ledger_transaction_id '
         "JOIN ledger_accounts la ON la.id = e.ledger_account_id AND la.kind = 'client_cash' AND la.owner_user_id = fr.user_id "
         "WHERE fr.ledger_transaction_id IS NOT NULL AND fr.status IN ('completed','approved') AND fr.requested_at >= :f AND fr.requested_at < :t")
_SUMS = ("SELECT COALESCE(SUM(CASE WHEN fr.kind = 'deposit' THEN e.amount ELSE 0 END), 0) AS dep, "
         "COALESCE(SUM(CASE WHEN fr.kind = 'withdrawal' THEN -e.amount ELSE 0 END), 0) AS wd, COUNT(*) AS n")


def _row(key, label, dep, wd, n) -> dict:
    dep, wd = D(dep), D(wd)
    return {'key': key, 'label': label, 'deposit_total': fmt(dep), 'withdrawal_total': fmt(wd), 'net': fmt(dep - wd), 'count': int(n)}


def funding_summary(db: Session, p: Principal, from_: date, to: date, group_by: str, ib_user_id: int | None) -> dict:
    if from_ > to:
        raise ApiError(422, 'validation_error', 'from phải <= to.')
    if (to - from_).days + 1 > MAX_DAYS:
        raise ApiError(422, 'validation_error', f'Kỳ báo cáo tối đa {MAX_DAYS} ngày.')
    ids = visible_user_ids(db, p)
    if ib_user_id is not None and ids is not None and ib_user_id not in ids:
        raise ApiError(403, 'forbidden_scope', 'ib_user_id nằm ngoài phạm vi của bạn.')
    args: dict = {'f': from_, 't': to + timedelta(days=1)}
    scope, exp = '', []
    if ids is not None:
        scope, args['ids'] = ' AND fr.user_id IN :ids', sorted(ids)
        exp.append('ids')

    def run(sql, a):
        t = text(sql)
        for k in exp:
            t = t.bindparams(bindparam(k, expanding=True))
        return db.execute(t, a).mappings().all()

    rows: list[dict] = []
    if group_by == 'day':
        flt = ''
        if ib_user_id is not None:
            flt, args['ibf'] = ' AND fr.user_id IN (SELECT cp2.user_id FROM client_profiles cp2 JOIN ib_closure ic ON ic.descendant_id = cp2.ib_user_id WHERE ic.ancestor_id = :ibf)', ib_user_id
        for r in run(f'{_SUMS}, DATE(fr.requested_at) AS d {_BASE}{scope}{flt} GROUP BY DATE(fr.requested_at) ORDER BY d', args):
            rows.append(_row(r['d'].isoformat(), r['d'].isoformat(), r['dep'], r['wd'], r['n']))
    else:
        # mỗi dòng là cả NHÁNH của một IB gốc phạm vi (IB đó và cấp dưới), nên ib_user_id=key ở GET /funding-requests cho đúng tổng dòng đó
        if ib_user_id is not None:
            anchors = [ib_user_id]
        elif p.has('ib', 'master_ib') and ids is not None:
            anchors = [p.id]
        else:
            anchors = [r[0] for r in db.execute(text('SELECT user_id FROM ib_nodes WHERE parent_user_id IS NULL ORDER BY user_id'))]
        names = {r[0]: r[1] for r in db.execute(text('SELECT n.user_id, u.full_name FROM ib_nodes n JOIN users u ON u.id = n.user_id'))}
        for a in anchors:
            if a not in names:
                continue  # không phải nút IB
            r = run(f'{_SUMS} {_BASE}{scope} AND cp.ib_user_id IN (SELECT descendant_id FROM ib_closure WHERE ancestor_id = :a)', {**args, 'a': a})[0]
            rows.append(_row(str(a), names[a], r['dep'], r['wd'], r['n']))
        if ib_user_id is None and ids is None:  # khách không thuộc IB nào: chỉ admin/manager thấy; chưa truy chi tiết được qua ib_user_id
            r = run(f'{_SUMS} {_BASE}{scope} AND cp.ib_user_id IS NULL', args)[0]
            if r['n']:
                rows.append(_row('none', 'Không thuộc IB', r['dep'], r['wd'], r['n']))
    dep = add(*(D(x['deposit_total']) for x in rows)) if rows else Decimal(0)
    wd = add(*(D(x['withdrawal_total']) for x in rows)) if rows else Decimal(0)
    return {'from': from_.isoformat(), 'to': to.isoformat(), 'group_by': group_by, 'rows': rows,
            'totals': {'deposit_total': fmt(dep), 'withdrawal_total': fmt(wd), 'net': fmt(dep - wd), 'count': sum(x['count'] for x in rows)}}
