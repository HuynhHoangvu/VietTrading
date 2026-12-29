"""Worker: PYTHONPATH=. DATABASE_URL=... python -m services.api.outbox.worker --loop 5
Mỗi vòng xử lý sự kiện outbox tới hạn và các việc theo giờ. Chạy nhiều bản cùng lúc được (SKIP LOCKED)."""
import argparse
import logging
import os
import time

from sqlalchemy import create_engine

from libs.heartbeat import beat

from . import consumers  # noqa: F401  đăng ký consumer
from .service import tick

log = logging.getLogger('outbox.worker')

if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(name)s %(message)s')
    ap = argparse.ArgumentParser()
    ap.add_argument('--loop', type=int, default=0, help='giây giữa hai vòng, 0 = chạy một vòng rồi thoát')
    a = ap.parse_args()
    eng = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)
    while True:
        try:
            r = tick(eng)
            beat('outbox')
            if any(r.values()):
                log.info('vòng: %s', r)
        except Exception:  # noqa: BLE001
            log.exception('vòng lỗi')
        if not a.loop:
            break
        time.sleep(a.loop)
