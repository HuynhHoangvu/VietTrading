"""Worker giám sát rủi ro: chạy như một service riêng (cùng ảnh với API).

    PYTHONPATH=. python -m services.api.trading.worker

Mỗi chu kỳ: khớp lệnh chờ, rồi monitor_account (SL/TP, margin_call, stop_out) cho mọi tài khoản có vị thế mở.
Env: DATABASE_URL, REDIS_URL (bắt buộc); MONITOR_INTERVAL giây (mặc định 1). SIGTERM/SIGINT dừng gọn.
"""
import logging
import os
import signal
import threading

from redis import Redis
from sqlalchemy import create_engine

from .monitor import run_loop
from types import SimpleNamespace

from services.api.core.config import Settings

from . import okx_feed


def main() -> None:
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(name)s %(levelname)s %(message)s')
    engine = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True, pool_recycle=1800)
    state = SimpleNamespace(redis=Redis.from_url(os.environ['REDIS_URL'], decode_responses=True), cfg=Settings.from_env())
    provider = okx_feed.build_provider(state, engine)  # Redis (gateway) -> OKX công khai có cache -> nến DB
    stop = threading.Event()
    for s in (signal.SIGTERM, signal.SIGINT):
        signal.signal(s, lambda *_: stop.set())
    logging.getLogger('trading.worker').info('worker chạy, chu kỳ %ss', os.environ.get('MONITOR_INTERVAL', '1'))
    run_loop(engine, provider, float(os.environ.get('MONITOR_INTERVAL', '1')), stop)


if __name__ == '__main__':
    main()
