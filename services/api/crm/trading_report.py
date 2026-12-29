"""Báo cáo hoạt động giao dịch tài khoản LIVE theo ngày: số lệnh, khối lượng, phí thu, lãi lỗ đã chốt của khách, hoa hồng IB, top mã, phân bố lãi lỗ.
Phạm vi theo vai trò (visible_user_ids). Tiền lấy từ trades.fee, positions.realized_pnl, commissions.amount (đã ghi nhận khi phát sinh), UTC."""
import csv
import io
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from libs.finance.money import D

from ..core.errors import ApiError
from ..core.rbac import Principal, visible_user_ids
from .ledger import fmt

MAX_DAYS = 366
EDGES = (Decimal(-1000), Decimal(-500), Decimal(-100), Decimal(0), Decimal(100), Decimal(500), Decimal(1000))  # biên nhóm lãi lỗ (USD)


def bucket_labels() -> list[str]:
    e = [str(int(x)) for x in EDGES]
    return [f'< {e[0]}'] + [f'{e[i]} đến {e[i + 1]}' for i in range(len(e) - 1)] + [f'>= {e[-1]}']


def bucketize(pnls: list[Decimal]) -> list[int]:
    counts = [0] * (len(EDGES) + 1)
    for v in pnls:
        counts[sum(1 for e in EDGES if v >= e)] += 1
    return counts


def trading_summary(db: Session, p: Principal, from_: date, to: date) -> dict:
    if from_ > to:
        raise ApiError(422, 'validation_error', 'from phải <= to.')
    if (to - from_).days + 1 > MAX_DAYS:
        raise ApiError(422, 'validation_error', f'Kỳ báo cáo tối đa {MAX_DAYS} ngày.')
    ids = visible_user_ids(db, p)
    args: dict = {'f': from_, 't': to + timedelta(days=1)}
    scope = ''
    if ids is not None:
        scope, args['ids'] = ' AND a.user_id IN :ids', sorted(ids)

    def run(sql, extra=None):
        t = text(sql)
        if ids is not None:
            t = t.bindparams(bindparam('ids', expanding=True))
        return db.execute(t, {**args, **(extra or {})}).mappings().all()

    days: dict[str, dict] = {}
    cur = from_
    while cur <= to:
        days[cur.isoformat()] = {'date': cur.isoformat(), 'trades': 0, 'lots': D(0), 'fees': D(0), 'closed': 0, 'realized_pnl': D(0), 'commissions': D(0)}
        cur += timedelta(days=1)
    base = 'JOIN positions p ON p.id = t.position_id JOIN trading_accounts a ON a.id = p.account_id'
    for r in run(f"SELECT DATE(t.created_at) d, COUNT(*) n, SUM(t.qty) lots, SUM(t.fee) fees FROM trades t {base} WHERE a.mode = 'live' "
                 f'AND t.created_at >= :f AND t.created_at < :t{scope} GROUP BY DATE(t.created_at)'):
        d = days[r['d'].isoformat()]
        d['trades'], d['lots'], d['fees'] = int(r['n']), D(r['lots']), D(r['fees'])
    pnls: list[Decimal] = []
    for r in run(f"SELECT DATE(p.closed_at) d, p.realized_pnl v FROM positions p JOIN trading_accounts a ON a.id = p.account_id WHERE a.mode = 'live' "
                 f"AND p.status = 'closed' AND p.closed_at >= :f AND p.closed_at < :t{scope}"):
        d = days[r['d'].isoformat()]
        d['closed'] += 1
        d['realized_pnl'] += D(r['v'])
        pnls.append(D(r['v']))
    if ids is None or p.has('ib', 'master_ib'):  # hoa hồng: toàn sàn cho admin/manager/risk, IB chỉ phần của mình; vai trò khác không xem
        who = '' if ids is None else ' AND c.ib_user_id = :me'
        t = text(f"SELECT DATE(c.created_at) d, SUM(c.amount) s FROM commissions c WHERE c.created_at >= :f AND c.created_at < :t{who} GROUP BY DATE(c.created_at)")
        for r in db.execute(t, {'f': args['f'], 't': args['t'], 'me': p.id}).mappings():
            days[r['d'].isoformat()]['commissions'] = D(r['s'])
    top = [{'symbol': r['symbol'], 'lots': fmt(D(r['lots'])), 'fees': fmt(D(r['fees'])), 'trades': int(r['n'])} for r in run(
        f"SELECT i.symbol, SUM(t.qty) lots, SUM(t.fee) fees, COUNT(*) n FROM trades t {base} JOIN instruments i ON i.id = p.instrument_id "
        f"WHERE a.mode = 'live' AND t.created_at >= :f AND t.created_at < :t{scope} GROUP BY i.symbol ORDER BY fees DESC, lots DESC LIMIT 8")]
    rows = [{'date': d['date'], 'trades': d['trades'], 'lots': fmt(d['lots']), 'fees': fmt(d['fees']), 'closed': d['closed'],
             'realized_pnl': fmt(d['realized_pnl']), 'commissions': fmt(d['commissions'])} for d in days.values()]
    tot = lambda k: sum((D(x[k]) for x in rows), Decimal(0))  # noqa: E731
    return {'from': from_.isoformat(), 'to': to.isoformat(), 'rows': rows, 'top_symbols': top,
            'pnl_distribution': {'labels': bucket_labels(), 'counts': bucketize(pnls)},
            'totals': {'trades': sum(x['trades'] for x in rows), 'lots': fmt(tot('lots')), 'fees': fmt(tot('fees')), 'closed': sum(x['closed'] for x in rows),
                       'realized_pnl': fmt(tot('realized_pnl')), 'commissions': fmt(tot('commissions'))}}


def to_csv(s: dict) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(['date', 'trades', 'lots', 'fees', 'closed', 'realized_pnl', 'commissions'])
    for r in s['rows']:
        w.writerow([r['date'], r['trades'], r['lots'], r['fees'], r['closed'], r['realized_pnl'], r['commissions']])
    t = s['totals']
    w.writerow(['TOTAL', t['trades'], t['lots'], t['fees'], t['closed'], t['realized_pnl'], t['commissions']])
    return buf.getvalue()
