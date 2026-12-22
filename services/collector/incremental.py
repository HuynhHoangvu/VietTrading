"""Collector tăng dần: lấy nến ĐÃ ĐÓNG từ một CandleSource, ghi đè nến cuối đã lưu (có thể là bản dở), upsert, ghi ingest_runs."""
from __future__ import annotations

from datetime import datetime

from .common import (candles_checksum, finish_run, ohlc_ok, record_issue, start_run, tf_delta, upsert_candles, utcnow)
from .sources import CandleSource


def collect(conn, source: CandleSource, timeframes=('1h', '4h'), now: datetime | None = None, backfill_days: int = 7,
            page: int = 100, max_pages: int = 50, price_source: str = 'okx') -> list[dict]:
    now = now or utcnow()
    with conn.cursor() as cur:
        cur.execute("SELECT id, symbol, source_symbol FROM instruments WHERE price_source=%s AND status='active' ORDER BY id", (price_source,))
        insts = cur.fetchall()
    results = []
    for inst_id, symbol, ssym in insts:
        for tf in timeframes:
            results.append(_collect_one(conn, source, inst_id, symbol, ssym, tf, now, backfill_days, page, max_pages))
    return results


def _collect_one(conn, source, inst_id, symbol, ssym, tf, now, backfill_days, page, max_pages, record: bool = True) -> dict:
    """record=False: vòng lặp định kỳ không ghi ingest_runs cho lần thành công (tránh hàng trăm nghìn dòng mỗi ngày); lần lỗi vẫn ghi."""
    from datetime import timedelta
    step = tf_delta(tf)
    run = start_run(conn, source.name, f'collect:{symbol}:{tf}') if record else None
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT MAX(open_time) FROM candles WHERE instrument_id=%s AND timeframe=%s', (inst_id, tf))
            last = cur.fetchone()[0]
        since = last if last else now - timedelta(days=backfill_days)  # tải lại nến cuối đã lưu để ghi đè bản dở
        saved = []
        for _ in range(max_pages):
            batch = source.fetch_ohlcv(ssym, tf, since, page)
            if not batch:
                break
            closed = [c for c in batch if c.open_time + step <= now]
            for c in closed:
                if not ohlc_ok(c):
                    record_issue(conn, inst_id, tf, 'ohlc_invalid', {'open_time': c.open_time.isoformat(), 'source': source.name})
            good = [c for c in closed if ohlc_ok(c)]
            upsert_candles(conn, inst_id, tf, good)
            saved += good
            nxt = batch[-1].open_time + step
            if nxt <= since or len(batch) < page:
                break
            since = nxt
        saved = sorted({c.open_time: c for c in saved}.values(), key=lambda c: c.open_time)
        if record:
            finish_run(conn, run, 'ok', len(saved), candles_checksum(saved), saved[0].open_time if saved else None,
                       saved[-1].open_time if saved else None)
        return {'symbol': symbol, 'timeframe': tf, 'rows': len(saved), 'status': 'ok', 'run_id': run}
    except Exception as e:  # nguồn lỗi: ghi failed, không dừng cả vòng
        run = run or start_run(conn, source.name, f'collect:{symbol}:{tf}')
        finish_run(conn, run, 'failed', error=repr(e)[:2000])
        return {'symbol': symbol, 'timeframe': tf, 'rows': 0, 'status': 'failed', 'error': repr(e), 'run_id': run}
