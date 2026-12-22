"""Hàm dùng chung: khung thời gian, Decimal chuẩn, ghi nến, ghi data_issues, ghi ingest_runs. Mọi giờ là UTC naive."""
from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal

TF_SECONDS = {'1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400}
_Q = Decimal('1e-10')
_EPOCH = datetime(1970, 1, 1)


def tf_delta(tf: str) -> timedelta:
    return timedelta(seconds=TF_SECONDS[tf])


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def naive_utc(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc).replace(tzinfo=None) if dt.tzinfo else dt


def ms_to_dt(ms: int) -> datetime:
    return _EPOCH + timedelta(milliseconds=int(ms))  # số nguyên, không qua float


def dt_to_ms(dt: datetime) -> int:
    d = naive_utc(dt) - _EPOCH
    return (d.days * 86400 + d.seconds) * 1000 + d.microseconds // 1000


def dec(x) -> Decimal:
    """float/chuỗi -> Decimal 10 chữ số thập phân (làm tròn nửa lên), giống cột DECIMAL(24,10)."""
    d = Decimal(repr(float(x))) if isinstance(x, float) else Decimal(str(x))
    return d.quantize(_Q, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Candle:
    open_time: datetime
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: Decimal
    available_at: datetime | None = None


def ohlc_ok(c: Candle) -> bool:
    return (c.high >= max(c.open, c.close) and c.low <= min(c.open, c.close) and c.high >= c.low
            and c.volume >= 0 and min(c.open, c.high, c.low, c.close) > 0)


def canon(c: Candle) -> str:
    f = lambda d: format(d, 'f')
    return f'{c.open_time:%Y-%m-%dT%H:%M:%S}|{f(c.open)}|{f(c.high)}|{f(c.low)}|{f(c.close)}|{f(c.volume)}'


def candles_checksum(candles) -> str:
    import hashlib
    h = hashlib.sha256()
    for c in candles:
        h.update(canon(c).encode())
        h.update(b'\n')
    return h.hexdigest()


_UPSERT = ("INSERT INTO candles (instrument_id, timeframe, open_time, open, high, low, close, volume, available_at) "
           "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE open=VALUES(open), high=VALUES(high), "
           "low=VALUES(low), close=VALUES(close), volume=VALUES(volume), available_at=VALUES(available_at)")


def upsert_candles(conn, instrument_id: int, tf: str, candles: list[Candle], batch: int = 5000) -> None:
    d = tf_delta(tf)
    rows = [(instrument_id, tf, c.open_time, c.open, c.high, c.low, c.close, c.volume, c.open_time + d) for c in candles]
    with conn.cursor() as cur:
        for i in range(0, len(rows), batch):
            cur.executemany(_UPSERT, rows[i:i + batch])


def record_issue(conn, instrument_id, tf, kind: str, detail: dict) -> bool:
    """Ghi data_issues; bỏ qua nếu đã có lỗi chưa xử lý y hệt (tránh nhân bản mỗi lần quét). True nếu ghi mới."""
    text = json.dumps(detail, sort_keys=True, default=str)
    with conn.cursor() as cur:
        cur.execute("SELECT detail FROM data_issues WHERE resolved_at IS NULL AND kind=%s AND instrument_id <=> %s AND timeframe <=> %s",
                    (kind, instrument_id, tf))
        for (d,) in cur.fetchall():
            if d is not None and json.dumps(json.loads(d) if isinstance(d, (str, bytes)) else d, sort_keys=True, default=str) == text:
                return False
        cur.execute('INSERT INTO data_issues (instrument_id, timeframe, kind, detail) VALUES (%s,%s,%s,%s)',
                    (instrument_id, tf, kind, text))
    return True


def start_run(conn, source: str, job: str) -> int:
    with conn.cursor() as cur:
        cur.execute("INSERT INTO ingest_runs (source, job, status) VALUES (%s,%s,'running')", (source, job))
        return cur.lastrowid


def finish_run(conn, run_id: int, status: str, rows_in=0, checksum=None, range_from=None, range_to=None, error=None) -> None:
    with conn.cursor() as cur:
        cur.execute('UPDATE ingest_runs SET status=%s, rows_in=%s, checksum=%s, range_from=%s, range_to=%s, error=%s, '
                    'finished_at=CURRENT_TIMESTAMP(3) WHERE id=%s',
                    (status, rows_in, checksum, range_from, range_to, error, run_id))


def instrument_id(conn, symbol: str) -> int:
    with conn.cursor() as cur:
        cur.execute('SELECT id FROM instruments WHERE symbol=%s', (symbol,))
        r = cur.fetchone()
    if not r:
        raise KeyError(f'không có instrument {symbol}')
    return r[0]


def read_db_candles(conn, inst_id: int, tf: str, start=None, end=None) -> list[Candle]:
    q = 'SELECT open_time, open, high, low, close, volume, available_at FROM candles WHERE instrument_id=%s AND timeframe=%s'
    args: list = [inst_id, tf]
    if start is not None:
        q += ' AND open_time >= %s'
        args.append(start)
    if end is not None:
        q += ' AND open_time <= %s'
        args.append(end)
    with conn.cursor() as cur:
        cur.execute(q + ' ORDER BY open_time', args)
        return [Candle(*r) for r in cur.fetchall()]
