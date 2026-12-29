"""Đồng bộ tin tức vĩ mô vào news_items, đẩy tin mới qua Redis (news:new). Chạy: python scripts/news_sync.py --loop 600
DB qua DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME, Redis qua REDIS_URL (tuỳ chọn)."""
import argparse
import logging
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pymysql  # noqa: E402

from libs.heartbeat import beat  # noqa: E402
from services.collector import news  # noqa: E402

log = logging.getLogger('news_sync')


def connect():
    return pymysql.connect(host=os.environ['DB_HOST'], port=int(os.environ.get('DB_PORT', 3306)), user=os.environ['DB_USER'],
                           password=os.environ['DB_PASSWORD'], database=os.environ['DB_NAME'], charset='utf8mb4')


def once(rdb=None) -> int:
    items, errors = news.collect()
    for src, err in errors.items():
        log.warning('nguon %s loi: %s', src, err)
    conn = connect()
    try:
        fresh = news.store(conn, items)
    finally:
        conn.close()
    if items:  # mọi nguồn đều lỗi thì không tính là thành công
        beat('news')
    if rdb is not None and fresh:
        news.publish(rdb, fresh)
    log.info('tong %d, moi %d, loi %s', len(items), len(fresh), sorted(errors))
    return len(fresh)


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s')
    ap = argparse.ArgumentParser()
    ap.add_argument('--loop', type=int, default=0, help='giây giữa hai vòng; 0 = chạy một lần')
    a = ap.parse_args()
    rdb = None
    if os.environ.get('REDIS_URL'):
        import redis
        rdb = redis.Redis.from_url(os.environ['REDIS_URL'])
    while True:
        try:
            once(rdb)
        except Exception:  # noqa: BLE001
            log.exception('vong loi')
        if not a.loop:
            break
        time.sleep(a.loop)
