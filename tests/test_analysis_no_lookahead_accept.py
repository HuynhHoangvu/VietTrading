"""Kiểm nghiệm thu độc lập: kết quả tại nến k không được đổi khi nến tương lai bị thay đổi hay cắt bỏ."""
import csv
from pathlib import Path

import pytest

from services.engine.analysis import Bar, analyze

FX = Path(__file__).parent / 'fixtures' / 'ohlcv'


def bars_of(name):
    with open(FX / name, newline='') as f:
        return [Bar.of(r['time'], r['open'], r['high'], r['low'], r['close'], r['volume']) for r in csv.DictReader(f)]


def run(bars, **kw):
    return analyze(bars, symbol='BTC-USDT', timeframe='1h', tick_size='0.1', price_decimals=1, **kw)


@pytest.mark.parametrize('name', ['real_btc_1h.csv', 'synthetic_scenarios_1h.csv'])
def test_future_bars_do_not_change_result(name):
    bars = bars_of(name)
    for k in range(70, len(bars) - 1, 7):
        cut = run(bars[:k + 1])
        asof = run(bars, as_of=bars[k].time)
        # đổi toàn bộ nến sau k thành giá cực đoan nhưng hợp lệ
        fut = [Bar.of(b.time, 1, 1000000, 0.5, 2, 1) for b in bars[k + 1:]]
        mut = run(bars[:k + 1] + fut, as_of=bars[k].time)
        assert cut == asof == mut, f'k={k}'


def test_sr_lines_at_t_ignore_unconfirmed_pivots():
    """support/resistance tại nến t chỉ phụ thuộc nến 0..t: đổi nến sau t không đổi giá trị tại t."""
    from services.engine.analysis.indicators import sr_lines
    bars = bars_of('real_btc_1h.csv')
    h = [b.high for b in bars]
    l = [b.low for b in bars]
    base = sr_lines(h, l, 10, 3)
    for t in range(40, len(bars) - 1, 13):
        h2 = h[:t + 1] + [h[t] * 10] * (len(h) - t - 1)
        l2 = l[:t + 1] + [l[t] / 10] * (len(l) - t - 1)
        alt = sr_lines(h2, l2, 10, 3)
        assert (base[0][t], base[1][t]) == (alt[0][t], alt[1][t]), f't={t}'
