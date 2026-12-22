"""Đo chênh lệch giá giữa các sàn trên cùng khung nến (chỉ ĐỌC dữ liệu công khai, không ghi DB, không cần khoá).
Mục đích: chứng minh giá mỗi sàn khác nhau bao nhiêu để không trộn nguồn trong một chuỗi nến.

  python scripts/compare_exchanges.py --coins BTC ETH SOL XRP DOGE --tf 1h --n 168
Chênh lệch tính bằng điểm cơ bản (bps, 1 bps = 0,01%) của giá ĐÓNG so với OKX, theo từng nến cùng open_time."""
import argparse
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.collector.common import tf_delta, utcnow  # noqa: E402
from services.collector.sources import BinanceSource, BybitSource, CcxtOkxSource  # noqa: E402


def closed(candles, tf, now):
    return {c.open_time: c for c in candles if c.open_time + tf_delta(tf) <= now}


def diff_bps(ref: dict, other: dict) -> list[float]:
    return [float((other[t].close - ref[t].close) / ref[t].close * 10_000) for t in sorted(ref.keys() & other.keys())]


def summarize(xs: list[float]) -> dict:
    if not xs:
        return {'n': 0}
    a = sorted(abs(x) for x in xs)
    return {'n': len(xs), 'mean_bps': round(statistics.fmean(xs), 2), 'p95_abs_bps': round(a[min(len(a) - 1, int(len(a) * 0.95))], 2), 'max_abs_bps': round(a[-1], 2)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--coins', nargs='+', default=['BTC', 'ETH', 'SOL', 'XRP', 'DOGE'])
    ap.add_argument('--tf', default='1h')
    ap.add_argument('--n', type=int, default=168)
    a = ap.parse_args()
    now = utcnow()
    okx, others = CcxtOkxSource(), {'binance-futures': BinanceSource(True), 'binance-spot': BinanceSource(False), 'bybit-linear': BybitSource()}
    print(f'{"coin":6}{"so với OKX":18}{"số nến":>8}{"TB (bps)":>10}{"p95 |chênh|":>13}{"max |chênh|":>13}')
    for coin in a.coins:
        ref = closed(okx.fetch_ohlcv(f'{coin}/USDT:USDT', a.tf, None, a.n + 2), a.tf, now)
        for name, src in others.items():
            try:
                oth = closed(src.fetch_ohlcv(f'{coin}USDT', a.tf, None, a.n + 2), a.tf, now)
                r = summarize(diff_bps(ref, oth))
                print(f'{coin:6}{name:18}{r["n"]:>8}{r.get("mean_bps", "-"):>10}{r.get("p95_abs_bps", "-"):>13}{r.get("max_abs_bps", "-"):>13}')
            except Exception as e:  # noqa: BLE001  một sàn lỗi không làm hỏng cả bảng
                print(f'{coin:6}{name:18}  lỗi: {type(e).__name__}: {str(e)[:60]}')


if __name__ == '__main__':
    main()
