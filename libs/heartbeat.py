"""Nhịp sống của tiến trình nền: mỗi vòng THÀNH CÔNG ghi giờ vào Redis, API đọc ra ở /metrics."""
import logging
import os
import time

KEY = 'jobs:last_success'
JOBS = {'worker': float(os.environ.get('MONITOR_INTERVAL', '1')), 'outbox': 5, 'candles': 120, 'news': 600, 'reports': 3600, 'backup': 21600}  # tên -> chu kỳ (giây), khớp --loop trong compose; backup: scripts/backup.sh theo cron 6 giờ; candles: có vòng mỗi phút nhưng đo được vòng lớn mất gần 2 phút, nạp lại sau khởi động gần 5 phút

log = logging.getLogger('heartbeat')
_redis = None


def beat(name: str) -> None:
    """Không có REDIS_URL thì bỏ qua. Lỗi Redis không được làm hỏng việc chính của tiến trình."""
    global _redis
    url = os.environ.get('REDIS_URL')
    if not url:
        return
    try:
        if _redis is None:
            import redis
            _redis = redis.Redis.from_url(url, socket_timeout=1, socket_connect_timeout=1)
        _redis.hset(KEY, name, time.time())
    except Exception as e:  # noqa: BLE001
        log.warning('không ghi được nhịp %s: %r', name, e)


def last_success(rdb) -> dict[str, float]:
    """rdb: kết nối decode_responses=True."""
    return {k: float(v) for k, v in rdb.hgetall(KEY).items()}
