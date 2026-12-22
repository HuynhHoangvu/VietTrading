"""Kiểm tra chất lượng nến. Phát hiện và ghi data_issues, KHÔNG sửa dữ liệu."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from .common import TF_SECONDS, read_db_candles, record_issue, tf_delta, utcnow
from .sources import CandleSource


def check_gaps(conn, inst: int, tf: str) -> int:
    step = TF_SECONDS[tf]
    with conn.cursor() as cur:
        cur.execute("SELECT prev, open_time FROM (SELECT open_time, LAG(open_time) OVER (ORDER BY open_time) AS prev "
                    "FROM candles WHERE instrument_id=%s AND timeframe=%s) t "
                    "WHERE prev IS NOT NULL AND TIMESTAMPDIFF(SECOND, prev, open_time) > %s", (inst, tf, step))
        gaps = cur.fetchall()
    n = 0
    for prev, nxt in gaps:
        missing = int((nxt - prev).total_seconds() // step) - 1
        n += record_issue(conn, inst, tf, 'gap', {'after': prev.isoformat(), 'before': nxt.isoformat(), 'missing': missing})
    return n


def check_ohlc(conn, inst: int, tf: str) -> int:
    with conn.cursor() as cur:
        cur.execute("SELECT open_time, open, high, low, close, volume FROM candles WHERE instrument_id=%s AND timeframe=%s AND "
                    "(high < GREATEST(open, close) OR low > LEAST(open, close) OR high < low OR volume < 0 "
                    "OR LEAST(open, high, low, close) <= 0)", (inst, tf))
        rows = cur.fetchall()
    return sum(record_issue(conn, inst, tf, 'ohlc_invalid', {'open_time': r[0].isoformat(), 'o': str(r[1]), 'h': str(r[2]), 'l': str(r[3]),
                                                             'c': str(r[4]), 'v': str(r[5])}) for r in rows)


def check_stale(conn, inst: int, tf: str, now: datetime, stale_after_s: int | None = None) -> int:
    """Nến mới nhất phải có available_at không quá stale_after (mặc định 2 khung) so với now."""
    limit = stale_after_s if stale_after_s is not None else 2 * TF_SECONDS[tf]
    with conn.cursor() as cur:
        cur.execute('SELECT MAX(open_time) FROM candles WHERE instrument_id=%s AND timeframe=%s', (inst, tf))
        last = cur.fetchone()[0]
    if last is None:
        return 0
    age = (now - (last + tf_delta(tf))).total_seconds()
    if age <= limit:
        return 0
    return record_issue(conn, inst, tf, 'stale', {'last_open_time': last.isoformat(), 'limit_s': limit})


def check_duplicates(conn, inst: int, tf: str) -> int:
    """Khoá chính chặn trùng đúng giờ; ở đây bắt các nến lệch lưới (hai open_time rơi cùng một ô thời gian)."""
    step = TF_SECONDS[tf]
    with conn.cursor() as cur:
        cur.execute("SELECT FLOOR(UNIX_TIMESTAMP(open_time)/%s) b, COUNT(*), MIN(open_time) FROM candles "
                    "WHERE instrument_id=%s AND timeframe=%s GROUP BY b HAVING COUNT(*) > 1", (step, inst, tf))
        rows = cur.fetchall()
    return sum(record_issue(conn, inst, tf, 'duplicate', {'bucket_start': r[2].isoformat(), 'count': r[1], 'reason': 'cùng ô thời gian'}) for r in rows)


def check_mismatch(conn, inst: int, tf: str, source_symbol: str, source: CandleSource, now: datetime, n: int = 50,
                   rel_tol: Decimal = Decimal('0.000001')) -> int:
    step = tf_delta(tf)
    theirs = {c.open_time: c for c in source.fetch_ohlcv(source_symbol, tf, None, n + 1) if c.open_time + step <= now}
    mine = {c.open_time: c for c in read_db_candles(conn, inst, tf, min(theirs), max(theirs))} if theirs else {}
    bad = []
    for t, o in theirs.items():
        m = mine.get(t)
        if m is None:
            continue  # thiếu nến là việc của check_gaps
        for f in ('open', 'high', 'low', 'close', 'volume'):
            a, b = getattr(m, f), getattr(o, f)
            tol = Decimal('0.0001') if f == 'volume' else rel_tol
            if abs(a - b) > tol * max(abs(a), abs(b), Decimal(1)):
                bad.append({'open_time': t.isoformat(), 'field': f, 'db': str(a), 'source': str(b)})
    return sum(record_issue(conn, inst, tf, 'mismatch_exchange', d) for d in bad)


def run_checks(conn, source: CandleSource | None = None, now: datetime | None = None, timeframes=None,
               stale_after_s: int | None = None, mismatch_n: int = 50) -> dict:
    now = now or utcnow()
    counts = {k: 0 for k in ('gap', 'ohlc_invalid', 'stale', 'duplicate', 'mismatch_exchange')}
    with conn.cursor() as cur:
        cur.execute('SELECT c.instrument_id, c.timeframe, i.source_symbol FROM (SELECT DISTINCT instrument_id, timeframe FROM candles) c '
                    'JOIN instruments i ON i.id=c.instrument_id')
        combos = cur.fetchall()
    for inst, tf, ssym in combos:
        if timeframes and tf not in timeframes:
            continue
        counts['gap'] += check_gaps(conn, inst, tf)
        counts['ohlc_invalid'] += check_ohlc(conn, inst, tf)
        counts['stale'] += check_stale(conn, inst, tf, now, stale_after_s)
        counts['duplicate'] += check_duplicates(conn, inst, tf)
        if source is not None:
            counts['mismatch_exchange'] += check_mismatch(conn, inst, tf, ssym, source, now, mismatch_n)
    return counts
