"""Job báo cáo định kỳ: mỗi giờ kiểm tra, ghi bản chụp NGÀY HÔM QUA (daily) và TUẦN TRƯỚC (weekly, thứ Hai đến Chủ nhật) vào report_runs nếu chưa có.
Chạy: PYTHONPATH=. python -m services.api.crm.reports_job --loop 3600 (DATABASE_URL). Ghi idempotent nhờ UNIQUE (kind, period_from)."""
import argparse
import json
import logging
import os
import time
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from libs.heartbeat import beat

from ..core.rbac import Principal
from .trading_report import trading_summary

log = logging.getLogger('reports_job')
ADMIN = Principal(id=0, role='admin', email='job@system.local', jti='job', sid='job', exp=0)  # phạm vi toàn sàn


def periods(today: date) -> list[tuple[str, date, date]]:
    y = today - timedelta(days=1)
    mon = today - timedelta(days=today.weekday() + 7)
    return [('daily', y, y), ('weekly', mon, mon + timedelta(days=6))]


def run_once(engine, today: date | None = None) -> int:
    today = today or datetime.now(timezone.utc).date()
    made = 0
    for kind, f, t in periods(today):
        with Session(engine) as db:
            if db.execute(text('SELECT 1 FROM report_runs WHERE kind = :k AND period_from = :f'), {'k': kind, 'f': f}).first():
                continue
            payload = json.dumps(trading_summary(db, ADMIN, f, t))
            made += db.execute(text('INSERT IGNORE INTO report_runs (kind, period_from, period_to, payload) VALUES (:k, :f, :t, :p)'),
                               {'k': kind, 'f': f, 't': t, 'p': payload}).rowcount
            db.commit()
    return made


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(name)s %(message)s')
    ap = argparse.ArgumentParser()
    ap.add_argument('--loop', type=int, default=0)
    a = ap.parse_args()
    eng = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)
    while True:
        try:
            log.info('báo cáo mới: %d', run_once(eng))
            beat('reports')
        except Exception:  # noqa: BLE001
            log.exception('vòng lỗi')
        if not a.loop:
            break
        time.sleep(a.loop)
