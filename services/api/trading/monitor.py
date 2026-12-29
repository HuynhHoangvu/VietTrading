"""Vòng giám sát chạy nền (gọi từ worker): quét lệnh chờ rồi giám sát từng tài khoản có vị thế mở.

    from services.api.trading.monitor import run_loop
    run_loop(engine, provider, interval=1.0)          # chặn; truyền threading.Event để dừng
"""
from __future__ import annotations

import logging
import threading

from sqlalchemy import text

from libs.heartbeat import beat

from .service import monitor_account, scan_pending_orders

log = logging.getLogger('trading.monitor')


def monitor_all(engine, provider, now: int | None = None) -> dict[int, dict]:
    with engine.connect() as c:
        ids = [r[0] for r in c.execute(text("SELECT DISTINCT account_id FROM positions WHERE status='open'"))]
    out = {}
    for a in ids:
        try:
            out[a] = monitor_account(engine, a, provider, now)
        except Exception:  # một tài khoản lỗi không được chặn các tài khoản khác
            log.exception('monitor_account %s lỗi', a)
    return out


def run_once(engine, provider, now: int | None = None) -> dict:
    return {'filled': scan_pending_orders(engine, provider, now), 'accounts': monitor_all(engine, provider, now)}


def run_loop(engine, provider, interval: float = 1.0, stop: threading.Event | None = None) -> None:
    stop = stop or threading.Event()
    while not stop.is_set():
        try:
            run_once(engine, provider)
            beat('worker')
        except Exception:
            log.exception('vòng giám sát lỗi')
        stop.wait(interval)
