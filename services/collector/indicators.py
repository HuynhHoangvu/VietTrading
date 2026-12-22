"""Chỉ báo ngoài: Fear and Greed (alternative.me) và vốn hoá stablecoin (DefiLlama) vào market_indicators.

available_at = 00:00 UTC của ngày KẾ TIẾP so với ts (bảo thủ: giá trị của ngày D chỉ coi là có sau khi ngày D kết thúc,
vì ta không biết giờ công bố chính xác). Nguồn lỗi hoặc dữ liệu sai dạng thì ghi ingest_runs failed, không ghi số nào.
"""
from __future__ import annotations

import math
from datetime import timedelta

from .common import finish_run, ms_to_dt, start_run

FNG_URL = 'https://api.alternative.me/fng/?limit=0&format=json'
STABLE_URL = 'https://stablecoins.llama.fi/stablecoincharts/all'


def http_get_json(url: str):
    import requests
    r = requests.get(url, timeout=30, headers={'User-Agent': 'market-data-collector'})
    r.raise_for_status()
    return r.json()


def parse_fng(payload) -> list[tuple]:
    return [(ms_to_dt(int(x['timestamp']) * 1000), float(x['value'])) for x in payload['data']]


def parse_stable(payload) -> list[tuple]:
    return [(ms_to_dt(int(x['date']) * 1000), float(x['totalCirculatingUSD']['peggedUSD'])) for x in payload]


_UP = ("INSERT INTO market_indicators (series, ts, value, available_at) VALUES (%s,%s,%s,%s) "
       "ON DUPLICATE KEY UPDATE value=VALUES(value), available_at=VALUES(available_at)")


def _run(conn, series: str, source: str, url: str, parser, get) -> dict:
    run = start_run(conn, source, f'indicator:{series}')
    try:
        pts = parser(get(url))
        pts = [(t, v) for t, v in pts if math.isfinite(v)]
        if not pts:
            raise ValueError('nguồn không trả điểm dữ liệu hợp lệ nào')
        with conn.cursor() as cur:
            cur.executemany(_UP, [(series, t, v, t + timedelta(days=1)) for t, v in pts])
        finish_run(conn, run, 'ok', len(pts), None, min(t for t, _ in pts), max(t for t, _ in pts))
        return {'series': series, 'status': 'ok', 'rows': len(pts)}
    except Exception as e:
        finish_run(conn, run, 'failed', error=repr(e)[:2000])
        return {'series': series, 'status': 'failed', 'rows': 0, 'error': repr(e)}


def fetch_fear_greed(conn, get=http_get_json) -> dict:
    return _run(conn, 'fear_greed', 'alternative.me', FNG_URL, parse_fng, get)


def fetch_stablecoin_mcap(conn, get=http_get_json) -> dict:
    return _run(conn, 'stablecoin_mcap', 'defillama', STABLE_URL, parse_stable, get)
