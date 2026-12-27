"""Báo cáo giao dịch: tính trực tiếp theo kỳ (có CSV) và các bản chụp do job định kỳ tạo (report_runs)."""
import json
from datetime import date

from fastapi import APIRouter, Depends, Path, Query
from fastapi.responses import Response
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, require_access
from ..crm.trading_report import to_csv, trading_summary

router = APIRouter(prefix='/v1')
VIEW = ('admin', 'manager', 'risk', 'ib')
SNAP = ('admin', 'manager', 'risk')


@router.get('/reports/trading-summary')
def summary(from_: date = Query(alias='from'), to: date = Query(), p: Principal = Depends(require_access(VIEW, ('reports.view',))), db: Session = Depends(get_db)):
    return trading_summary(db, p, from_, to)


@router.get('/reports/trading-summary.csv')
def summary_csv(from_: date = Query(alias='from'), to: date = Query(), p: Principal = Depends(require_access(VIEW, ('reports.view',))), db: Session = Depends(get_db)):
    body = '\ufeff' + to_csv(trading_summary(db, p, from_, to))
    return Response(body, media_type='text/csv; charset=utf-8', headers={'Content-Disposition': f'attachment; filename="trading-{from_}-{to}.csv"'})


@router.get('/report-runs')
def list_runs(kind: str | None = Query(None, pattern='^(daily|weekly)$'), page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
              p: Principal = Depends(require_access(SNAP, ('reports.view',), all_scope=True)), db: Session = Depends(get_db)):
    where, args = ('WHERE kind = :k', {'k': kind}) if kind else ('', {})
    total = db.execute(text(f'SELECT COUNT(*) FROM report_runs {where}'), args).scalar_one()
    rows = db.execute(text(f'SELECT id, kind, period_from, period_to, created_at FROM report_runs {where} ORDER BY period_from DESC, id DESC LIMIT :n OFFSET :o'),
                      {**args, 'n': page_size, 'o': (page - 1) * page_size}).mappings().all()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [
        {'id': r['id'], 'kind': r['kind'], 'period_from': r['period_from'].isoformat(), 'period_to': r['period_to'].isoformat(),
         'created_at': r['created_at'].isoformat() + 'Z'} for r in rows]}


@router.get('/report-runs/{run_id}')
def get_run(run_id: int = Path(ge=1), p: Principal = Depends(require_access(SNAP, ('reports.view',), all_scope=True)), db: Session = Depends(get_db)):
    r = db.execute(text('SELECT id, kind, created_at, payload FROM report_runs WHERE id = :i'), {'i': run_id}).mappings().first()
    if not r:
        raise ApiError(404, 'not_found', 'Không có bản báo cáo này.')
    pl = r['payload'] if isinstance(r['payload'], dict) else json.loads(r['payload'])
    return {'id': r['id'], 'kind': r['kind'], 'created_at': r['created_at'].isoformat() + 'Z', 'summary': pl}
