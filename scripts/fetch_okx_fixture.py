"""Lấy nến OKX THẬT đã đóng (confirm=1) từ API công khai (không cần khóa), lưu CSV cùng khuôn với tests/fixtures/ohlcv.
Chạy: python scripts/fetch_okx_fixture.py BTC-USDT 15m 300 real_btc_15m"""
import csv
import json
import sys
import urllib.request
from pathlib import Path

inst, bar, want, name = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
rows, after = {}, ''
while len(rows) < want:
    url = f'https://www.okx.com/api/v5/market/history-candles?instId={inst}&bar={bar}&limit=100' + (f'&after={after}' if after else '')
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'fixture-fetch'}), timeout=30) as r:
        data = json.load(r)['data']
    if not data:
        break
    for ts, o, h, l, c, v, *_rest, confirm in data:
        if confirm == '1':
            rows[int(ts) // 1000] = (o, h, l, c, v)
    after = data[-1][0]
rows = sorted(rows.items())[-want:]
out = Path(__file__).resolve().parent.parent / 'tests' / 'fixtures' / 'ohlcv' / f'{name}.csv'
with open(out, 'w', newline='') as f:
    w = csv.writer(f, lineterminator='\n'); w.writerow(['time', 'open', 'high', 'low', 'close', 'volume'])
    for t, r in rows:
        w.writerow([t, *r])
print(out, len(rows), rows[0][0], rows[-1][0])
