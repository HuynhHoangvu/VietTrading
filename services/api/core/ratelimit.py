"""Giới hạn tốc độ cửa sổ trượt bằng Redis ZSET."""
import time
import uuid

from .errors import ApiError


def hit(r, key: str, limit: int, window: int) -> None:
    """Ghi một lần gọi; quá giới hạn thì 429 kèm Retry-After. Lần bị chặn cũng tính (chống dò kéo dài)."""
    now = time.time()
    p = r.pipeline()
    p.zremrangebyscore(key, 0, now - window)
    p.zadd(key, {uuid.uuid4().hex: now})
    p.zcard(key)
    p.zrange(key, 0, 0, withscores=True)
    p.expire(key, window)
    _, _, n, oldest, _ = p.execute()
    if n > limit:
        wait = max(1, int(oldest[0][1] + window - now) + 1) if oldest else window
        raise ApiError(429, 'rate_limited', 'Thử lại sau.', {'Retry-After': str(wait)})
