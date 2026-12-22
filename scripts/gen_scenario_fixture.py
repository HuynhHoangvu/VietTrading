"""Sinh tests/fixtures/ohlcv/synthetic_scenarios_1h.csv: bộ nến TỔNG HỢP tất định (số nguyên xu, không ngẫu nhiên) cho ba tình huống
kịch bản (kích hoạt, vô hiệu, chưa đủ điều kiện) trên cùng một chuỗi. Chạy: python scripts/gen_scenario_fixture.py"""
import csv
from datetime import datetime, timezone
from pathlib import Path

T0 = int(datetime(2026, 1, 5, tzinfo=timezone.utc).timestamp())
# (số nến, giá đóng cuối đoạn tính bằng xu): nội suy tuyến tính, làm tròn xuống xu
WAY = [(50, 11400), (6, 11700), (12, 11300), (10, 12000), (6, 11800), (12, 12500), (6, 12900), (10, 12400), (8, 13200), (4, 12950),
       (10, 12300), (40, 10800), (8, 11500), (10, 11000), (6, 11800)]
PATCH_LOW = {83: 11725, 123: 12920}  # chỉ số nến -> giá thấp (xu): râu dưới của nến kiểm tra lại, đặt tay để chạm mép vùng
WICK = [31, 12, 22, 7, 17, 26, 9, 14]  # râu nến (xu), lặp tuần hoàn


def build(way=WAY):
    close, rows, prev = [], [], 10000
    for n, tgt in way:
        for k in range(1, n + 1):
            close.append(prev + (tgt - prev) * k // n)
        prev = tgt
    o = 10000
    for i, c in enumerate(close):
        hi, lo = max(o, c) + WICK[i % 8], min(o, c) - WICK[(i + 3) % 8]
        rows.append((T0 + 3600 * i, o, hi, PATCH_LOW.get(i, lo), c, 100 + (i * 37) % 90))
        o = c
    return rows


if __name__ == '__main__':
    out = Path(__file__).resolve().parent.parent / 'tests' / 'fixtures' / 'ohlcv' / 'synthetic_scenarios_1h.csv'
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, 'w', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(['time', 'open', 'high', 'low', 'close', 'volume'])
        for t, *v in build():
            w.writerow([t] + [f'{x / 100:.2f}' if j < 4 else str(x) for j, x in enumerate(v)])
    print(out)
