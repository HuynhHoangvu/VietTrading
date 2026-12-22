"""Chỉ báo của services/engine/analysis đối chiếu (1) giá trị kỳ vọng độc lập bằng Fraction (scripts/ref_indicators.py ->
tests/fixtures/ohlcv/expected.json), (2) pandas. Không cần Docker. Test cũng chứng minh bộ so đủ nhạy: lệch một nến thì FAIL."""
import csv
import json
from decimal import Decimal as D
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from services.engine.analysis import indicators as I

FIX = Path(__file__).parent / 'fixtures' / 'ohlcv'
EXP = json.loads((FIX / 'expected.json').read_text(encoding='utf-8'))['fixtures']
NAMES = list(EXP)
TOL = D('1e-12')  # tuyệt đối * max(1, |giá trị|); chuỗi kỳ vọng chỉ có 17 chữ số có nghĩa nên sai số thật còn thấp hơn (đo ~5e-17)


def cols(name):
    rows = list(csv.DictReader(open(FIX / f'{name}.csv', newline='')))
    return {k: [D(r[k]) for r in rows] for k in ('open', 'high', 'low', 'close', 'volume')}


def engine(name, c=None):
    x = cols(name)
    h, l, c = x['high'], x['low'], c or x['close']
    out = {'sma20': I.sma(c, 20), 'sma50': I.sma(c, 50), 'ema12': I.ema(c, 12), 'ema20': I.ema(c, 20), 'ema26': I.ema(c, 26), 'ema50': I.ema(c, 50),
           'atr14': I.atr(h, l, c, 14), 'rsi14': I.rsi(c, 14)}
    out['bb_mid'], out['bb_up'], out['bb_lo'] = I.bollinger(c, 20, 2)
    out['macd'], out['macd_signal'], out['macd_hist'] = I.macd(c, 12, 26, 9)
    out['volume_value'] = [a * b for a, b in zip(x['volume'], c)]
    out['support'], out['resistance'] = I.sr_lines(h, l, 10, 3)
    return out


def worst(got, want):
    """Độ lệch lớn nhất; None lệch vị trí thì trả inf (warm-up phải đúng từng nến)."""
    if [g is None for g in got] != [w is None for w in want]:
        return D('Infinity')
    return max((abs(g - D(w)) / max(1, abs(D(w))) for g, w in zip(got, want) if g is not None), default=D(0))


@pytest.mark.parametrize('name', NAMES)
def test_engine_matches_independent_reference(name):
    got = engine(name)
    for k, series in got.items():
        assert worst(series, EXP[name]['indicators'][k]) <= TOL, (name, k)


@pytest.mark.parametrize('name', NAMES)
def test_shift_one_candle_is_caught(name):
    """Dịch chuỗi giá đóng một nến (nến k nhận giá của k-1) phải làm so sánh FAIL: chứng minh test có độ phân giải một nến."""
    c = cols(name)['close']
    shifted = [c[0]] + c[:-1]
    got = engine(name, shifted)
    for k in ('ema20', 'ema50', 'rsi14', 'macd', 'bb_mid', 'sma20'):
        assert worst(got[k], EXP[name]['indicators'][k]) > D('1e-9'), k


def test_warmup_counts():
    """Số nến None đầu chuỗi (không đoán khi thiếu dữ liệu)."""
    got = engine('real_btc_1h')
    first = lambda s: next(i for i, v in enumerate(s) if v is not None)
    assert [first(got[k]) for k in ('sma20', 'sma50', 'ema12', 'ema20', 'ema26', 'ema50', 'atr14', 'rsi14', 'bb_mid', 'macd', 'macd_signal', 'macd_hist')] \
        == [19, 49, 11, 19, 25, 49, 13, 14, 19, 25, 33, 33]
    assert first(got['resistance']) == EXP['real_btc_1h']['pivots']['highs'][0][0] + 3  # đường kháng cự chỉ bắt đầu khi đủ 3 nến xác nhận sau pivot đầu


def test_short_data_returns_none_not_guess():
    c = [D(x) for x in range(1, 12)]
    for s in (I.sma(c, 20), I.ema(c, 20), I.rsi(c, 14), I.atr(c, c, c, 14), *I.macd(c), *I.bollinger(c, 20)):
        assert len(s) == 11 and all(v is None for v in s)
    assert I.rsi([D(1)] * 14, 14) == [None] * 14  # đúng n nến chưa đủ n biến động
    assert I.rsi([D(1)] * 15, 14)[14] == 50  # giá phẳng = 50
    assert I.rsi([D(i) for i in range(1, 16)], 14)[14] == 100  # chỉ tăng = 100
    with pytest.raises(ValueError):
        I.ema(c, 0)


def test_ema_none_prefix_for_signal_line():
    s = [None, None] + [D(x) for x in (1, 2, 3, 4)]
    assert I.ema(s, 3) == [None, None, None, None, D(2), D('3')]  # hạt giống SMA(1,2,3)=2 tại chỉ số 4; sau đó 0.5*4+0.5*2=3


# ---------------- pandas (tham chiếu thư viện) ----------------
def seeded_ewm(x: pd.Series, alpha: float, n: int, first: int = 0) -> pd.Series:
    """ewm(adjust=False) với hạt giống SMA: thay phần tử n-1 bằng SMA của n phần tử đầu rồi chạy ewm từ đó. Khớp EMA/RMA có SMA seed."""
    y = x.copy().astype(float)
    y.iloc[:first + n - 1] = np.nan
    y.iloc[first + n - 1] = x.iloc[first:first + n].mean()
    return y.iloc[first + n - 1:].ewm(alpha=alpha, adjust=False).mean().reindex(x.index)


def rel(a, b, scale):
    a = np.array([np.nan if v is None else float(v) for v in a])
    assert np.array_equal(np.isnan(a), np.isnan(b.to_numpy(float)))
    ok = ~np.isnan(a)
    return float(np.max(np.abs(a[ok] - b.to_numpy(float)[ok]) / scale[ok]))


@pytest.mark.parametrize('name', NAMES)
def test_against_pandas(name):
    x = cols(name)
    got = engine(name)
    o, h, l, c = (pd.Series([float(v) for v in x[k]]) for k in ('open', 'high', 'low', 'close'))
    sc = c.to_numpy()
    for n in (12, 20, 26, 50):
        assert rel(got[f'ema{n}'], seeded_ewm(c, 2 / (n + 1), n), sc) < 1e-12, n
    assert rel(got['sma20'], c.rolling(20).mean(), sc) < 1e-12
    mid, sd = c.rolling(20).mean(), c.rolling(20).std(ddof=0)
    assert rel(got['bb_up'], mid + 2 * sd, sc) < 1e-12 and rel(got['bb_lo'], mid - 2 * sd, sc) < 1e-12
    tr = pd.concat([h - l, (h - c.shift()).abs(), (l - c.shift()).abs()], axis=1).max(axis=1)
    tr.iloc[0] = h.iloc[0] - l.iloc[0]
    assert rel(got['atr14'], seeded_ewm(tr, 1 / 14, 14), sc) < 1e-12
    d = c.diff()
    ag, al = seeded_ewm(d.clip(lower=0), 1 / 14, 14, first=1), seeded_ewm((-d).clip(lower=0), 1 / 14, 14, first=1)
    assert rel(got['rsi14'], 100 - 100 / (1 + ag / al), np.full(len(c), 100.0)) < 1e-10
    m = seeded_ewm(c, 2 / 13, 12) - seeded_ewm(c, 2 / 27, 26)
    assert rel(got['macd'], m, sc) < 1e-12
    sig = seeded_ewm(m, 2 / 10, 9, first=25)
    assert rel(got['macd_signal'], sig, sc) < 1e-12 and rel(got['macd_hist'], m - sig, sc) < 1e-12


@pytest.mark.parametrize('name', NAMES)
def test_sma_seed_vs_plain_pandas_ewm_converges(name):
    """Công thức okx_scalper (ewm adjust=False, hạt giống = giá đầu) khác hạt giống SMA lúc đầu; sai khác phải co lại về 0 theo thời gian."""
    c = cols(name)['close']
    cs = pd.Series([float(v) for v in c])
    for n, bound in ((20, 1e-9), (50, 1e-4)):
        plain = cs.ewm(span=n, adjust=False).mean()
        mine = pd.Series([np.nan if v is None else float(v) for v in I.ema(c, n)])
        d = ((plain - mine).abs() / cs)
        assert d.iloc[-1] < bound, (n, d.iloc[-1])


# ---------------- pivot, không nhìn trước ----------------
@pytest.mark.parametrize('name', NAMES)
def test_pivots_match_reference_and_known_only_after_right_candles(name):
    x = cols(name)
    h, l = x['high'], x['low']
    ph, pl = I.pivots(h, l, 10, 3)
    ref = EXP[name]['pivots']
    assert [(i, p) for i, p in ph] == [(i, D(p)) for i, p in ref['highs']]
    assert [(i, p) for i, p in pl] == [(i, D(p)) for i, p in ref['lows']]
    for t in range(0, len(h), 7):
        cut = I.pivots(h[:t + 1], l[:t + 1], 10, 3)
        assert cut == ([p for p in ph if p[0] + 3 <= t], [p for p in pl if p[0] + 3 <= t])  # chỉ thấy pivot có chỉ số <= t - right


def test_pivot_not_visible_until_right_candles_closed():
    h = [D(x) for x in (1, 2, 3, 9, 3, 2, 1, 1, 1)]
    l = [x - 1 for x in h]
    assert I.pivots(h[:5], l[:5], 3, 2)[0] == []                     # tới nến 4: đỉnh ở chỉ số 3 mới có 1 nến sau, chưa đủ right=2
    assert [i for i, _ in I.pivots(h[:6], l[:6], 3, 2)[0]] == [3]    # nến 5 đóng: đủ 2 nến sau
    assert [i for i, _ in I.pivots(h, l, 3, 2)[0]] == [3]


@pytest.mark.parametrize('name', NAMES)
def test_sr_lines_match_reference(name):
    x = cols(name)
    sup, res = I.sr_lines(x['high'], x['low'], 10, 3)
    assert worst(sup, EXP[name]['indicators']['support']) == 0 and worst(res, EXP[name]['indicators']['resistance']) == 0
    # đường tại t không đổi khi cắt bỏ tương lai
    t = len(sup) // 2
    s2, r2 = I.sr_lines(x['high'][:t + 1], x['low'][:t + 1], 10, 3)
    assert s2 == sup[:t + 1] and r2 == res[:t + 1]


def test_volume_value_definition():
    x = cols('real_btc_1h')
    assert EXP['real_btc_1h']['indicators']['volume'][5] == EXP['real_btc_1h']['volume_raw'][5]
    assert D(EXP['real_btc_1h']['indicators']['volume_value'][5]) == (x['volume'][5] * x['close'][5]).quantize(D('1e-10')) or \
        abs(D(EXP['real_btc_1h']['indicators']['volume_value'][5]) - x['volume'][5] * x['close'][5]) < D('1e-9')
