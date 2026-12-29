"""Nhập file nến .feather (freqtrade) vào bảng candles. Chạy: python -m services.collector.importer [thư mục] (DB_* trong môi trường).

Quy tắc: chỉ nến ĐÃ ĐÓNG (open_time + khung <= now); dòng sai OHLC hoặc trùng giờ KHÔNG được sửa, mà bị loại và ghi data_issues;
upsert nên chạy lại không trùng; sau nhập đối chiếu số dòng và checksum SHA-256 giữa dữ liệu nguồn và MySQL.
Khung '1w' không có trong ENUM của hợp đồng nên bị bỏ qua (báo trong kết quả).
"""
from __future__ import annotations

import re
import sys
from datetime import datetime
from pathlib import Path

import pandas as pd

from .common import (Candle, TF_SECONDS, candles_checksum, dec, finish_run, instrument_id, ohlc_ok, read_db_candles,
                     record_issue, start_run, tf_delta, upsert_candles, utcnow)

DEFAULT_DIR = Path(__file__).resolve().parents[2] / 'user_data' / 'data' / 'okx' / 'futures'
_NAME = re.compile(r'^([A-Z0-9]+)_USDT_USDT-(\w+)-futures\.feather$')


def parse_name(path: Path) -> tuple[str, str] | None:
    m = _NAME.match(path.name)
    return (f'{m.group(1)}-USDT', m.group(2)) if m else None


def load_feather(path: Path) -> list[Candle]:
    df = pd.read_feather(path)
    ts = pd.DatetimeIndex(df['date'])
    ts = ts.tz_convert('UTC').tz_localize(None) if ts.tz is not None else ts
    times = [t.to_pydatetime() for t in ts]  # không đổi qua int64: pandas 3 lưu micro giây
    cols = [df[c].tolist() for c in ('open', 'high', 'low', 'close', 'volume')]
    out = []
    for i, t in enumerate(times):
        vals = [cols[j][i] for j in range(5)]
        # NaN -> giá -1 để bị loại là ohlc_invalid (không để NaN lọt vào Decimal)
        out.append(Candle(t, *([dec(-1)] * 5 if any(v != v for v in vals) else [dec(v) for v in vals])))
    return out


def import_file(conn, path: Path, now: datetime | None = None) -> dict:
    now = now or utcnow()
    parsed = parse_name(Path(path))
    if not parsed:
        raise ValueError(f'tên file không nhận ra: {path}')
    symbol, tf = parsed
    res = {'file': Path(path).name, 'symbol': symbol, 'timeframe': tf}
    if tf not in TF_SECONDS:
        return {**res, 'skipped': f'khung {tf} không có trong ENUM candles.timeframe'}
    inst = instrument_id(conn, symbol)
    raw = load_feather(Path(path))
    run = start_run(conn, 'feather', f'import:{symbol}:{tf}')
    try:
        step = tf_delta(tf)
        by_time: dict = {}
        dups, invalid, unclosed = [], [], 0
        for c in raw:
            if c.open_time in by_time:
                dups.append(c.open_time)
            by_time[c.open_time] = c  # bản sau thắng
        good = []
        for t in sorted(by_time):
            c = by_time[t]
            if t + step > now:
                unclosed += 1
            elif not ohlc_ok(c):
                invalid.append(t)
            else:
                good.append(c)
        for t in dups:
            record_issue(conn, inst, tf, 'duplicate', {'open_time': t.isoformat(), 'source': Path(path).name})
        for t in invalid:
            record_issue(conn, inst, tf, 'ohlc_invalid', {'open_time': t.isoformat(), 'source': Path(path).name})
        upsert_candles(conn, inst, tf, good)
        expected = candles_checksum(good)
        if good:
            db = read_db_candles(conn, inst, tf, good[0].open_time, good[-1].open_time)
        else:
            db = []
        # Cột available_at do DB đặt; checksum chỉ so dữ liệu giá để so sánh công bằng với file.
        db_sum = candles_checksum(db)
        ok = len(db) == len(good) and db_sum == expected
        err = None if ok else f'không khớp: file {len(good)} dòng/{expected[:12]}, DB {len(db)} dòng/{db_sum[:12]}'
        finish_run(conn, run, 'ok' if ok else 'failed', len(good), expected, good[0].open_time if good else None,
                   good[-1].open_time if good else None, err)
        return {**res, 'rows_file': len(raw), 'rows_imported': len(good), 'unclosed_dropped': unclosed,
                'invalid_dropped': len(invalid), 'duplicates': len(dups), 'rows_db': len(db),
                'checksum': expected, 'match': ok, 'run_id': run}
    except Exception as e:
        finish_run(conn, run, 'failed', error=repr(e)[:2000])
        raise


def import_dir(conn, directory: Path = DEFAULT_DIR, now: datetime | None = None, log=None) -> list[dict]:
    out = []
    for p in sorted(Path(directory).glob('*-futures.feather')):
        r = import_file(conn, p, now)
        out.append(r)
        if log:
            log(r)
    return out


if __name__ == '__main__':
    from db.migrate import connect
    d = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_DIR
    results = import_dir(connect(database=__import__('os').environ.get('DB_NAME', 'viettrading')), d, log=print)
    bad = [r for r in results if r.get('match') is False]
    sys.exit(1 if bad else 0)
