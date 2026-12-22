"""Báo cáo giao dịch: số liệu khớp truy vấn tay, chỉ tài khoản live, phạm vi IB, CSV, job ghi bản chụp một lần. MySQL thật."""
from datetime import date, datetime, timedelta
from decimal import Decimal as D

import pytest
from sqlalchemy import text

from services.api.crm import reports_job
from services.api.crm.trading_report import bucketize
from test_api_crm_env import assert_ledger_ok, bearer, check, infra, make_client, world  # noqa: F401


@pytest.fixture(autouse=True)
def _ledger_invariant(world):
    yield
    assert_ledger_ok(world['engine'])


def add_closed(w, client, qty, fee, pnl, when, mode='live'):
    eng = w['engine']
    with eng.begin() as c:
        iid = c.execute(text('SELECT MIN(id) FROM instruments')).scalar()
        if iid is None:
            c.execute(text("INSERT INTO instruments (symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, commission_per_lot, price_source, source_symbol) "
                           "VALUES ('XAU-USD','XAU','metal',100,0.01,2,0.05,0.025,3,'sim','X')"))
            iid = c.execute(text('SELECT MIN(id) FROM instruments')).scalar()
        if mode == 'demo':
            c.execute(text("INSERT IGNORE INTO trading_accounts (user_id, currency, mode) VALUES (:u, 'USD', 'demo')"), {'u': w['ids'][client]})
        aid = c.execute(text('SELECT id FROM trading_accounts WHERE user_id = :u AND mode = :m'), {'u': w['ids'][client], 'm': mode}).scalar()
        pid = c.execute(text("INSERT INTO positions (account_id, instrument_id, side, qty, entry_price, margin_used, status, closed_at, close_price, close_reason, realized_pnl) "
                             "VALUES (:a, :i, 'buy', :q, 2000, 100, 'closed', :w, 2010, 'manual', :p)"), {'a': aid, 'i': iid, 'q': qty, 'w': when, 'p': pnl}).lastrowid
        c.execute(text("INSERT INTO trades (position_id, kind, qty, price, fee, created_at) VALUES (:p, 'close', :q, 2010, :f, :w)"), {'p': pid, 'q': qty, 'f': fee, 'w': when})


def test_bucketize_edges():
    assert bucketize([D(-2000), D(-1000), D(-1), D(0), D(99), D(100), D(5000)]) == [1, 1, 0, 1, 2, 1, 0, 1]


def test_summary_matches_manual_and_scopes(make_client, world):
    tc = make_client()
    d1, d2 = datetime(2026, 12, 20, 10), datetime(2026, 12, 21, 11)
    add_closed(world, 'c1', 2, 6, 150, d1)
    add_closed(world, 'c1', 1, 3, -40, d2)
    add_closed(world, 'c2', 1, 3, 10, d2, mode='demo')  # demo không tính
    q = '?from=2026-12-20&to=2026-12-21'
    r = tc.get('/v1/reports/trading-summary' + q, headers=bearer(tc, 'admin')).json()
    assert [x['date'] for x in r['rows']] == ['2026-12-20', '2026-12-21']
    assert r['totals'] == {'trades': 2, 'lots': '3.00000000', 'fees': '9.00000000', 'closed': 2, 'realized_pnl': '110.00000000', 'commissions': '0.00000000'}
    assert r['rows'][0]['fees'] == '6.00000000' and r['rows'][1]['realized_pnl'] == '-40.00000000'
    assert sum(r['pnl_distribution']['counts']) == 2 and r['top_symbols'][0]['symbol'] == 'XAU-USD'
    assert tc.get('/v1/reports/trading-summary' + q, headers=bearer(tc, 'c1')).status_code == 403  # khách không xem báo cáo
    assert tc.get('/v1/reports/trading-summary?from=2026-12-21&to=2026-12-20', headers=bearer(tc, 'admin')).status_code == 422
    csv = tc.get('/v1/reports/trading-summary.csv' + q, headers=bearer(tc, 'admin'))
    assert csv.headers['content-type'].startswith('text/csv') and 'TOTAL,2,3.00000000,9.00000000,2,110.00000000,0.00000000' in csv.text


def test_job_snapshots_once_and_lists(make_client, world):
    tc, eng = make_client(), world['engine']
    add_closed(world, 'c1', 1, 3, 5, datetime(2026, 12, 21, 9))
    today = date(2026, 12, 22)  # thứ Ba: hôm qua = 21/12, tuần trước = 14/12..20/12
    assert reports_job.run_once(eng, today) == 2 and reports_job.run_once(eng, today) == 0
    runs = tc.get('/v1/report-runs', headers=bearer(tc, 'manager')).json()
    assert runs['total'] == 2 and {r['kind'] for r in runs['items']} == {'daily', 'weekly'}
    daily = next(r for r in runs['items'] if r['kind'] == 'daily')
    assert daily['period_from'] == '2026-12-21'
    got = tc.get(f"/v1/report-runs/{daily['id']}", headers=bearer(tc, 'manager')).json()
    assert got['summary']['totals']['fees'] == '3.00000000'
    assert tc.get('/v1/report-runs', headers=bearer(tc, 'c1')).status_code == 403
    assert tc.get('/v1/report-runs/99999', headers=bearer(tc, 'admin')).status_code == 404
