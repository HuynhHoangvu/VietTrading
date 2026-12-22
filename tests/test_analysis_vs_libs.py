"""Gói T6: chỉ báo của services/engine/analysis đối chiếu ĐỘC LẬP.
Nguồn 1: Fraction trong scripts/ref_indicators.py (tests/fixtures/ohlcv/expected.json). Nguồn 2: TA-Lib và `ta` (tests/fixtures/ohlcv/ref_libs.json, sinh bằng
scripts/gen_ref_libs.py trong venv riêng; test không cần cài thư viện). Chỗ khác quy ước ghi rõ trong docs/KIEM_CHUNG_CHI_BAO.md.
Cả ba nguồn dùng cùng fixture với web-v2 (web-v2/src/lib/charts/verification.test.ts) nên web và Python cho cùng số."""
import json
import math
from decimal import Decimal as D
from pathlib import Path

import pytest

from services.engine.analysis import indicators as I

FIX = Path(__file__).parent / 'fixtures' / 'ohlcv'
EXP = json.loads((FIX / 'expected.json').read_text(encoding='utf-8'))['fixtures']
LIB = json.loads((FIX / 'ref_libs.json').read_text(encoding='utf-8'))['fixtures']
NAMES = list(EXP)
REAL = ['real_btc_1h', 'real_doge_4h', 'real_btc_15m']
TOL_REF = D('1e-12')   # engine (Decimal) vs Fraction; chuỗi kỳ vọng chỉ có 17 chữ số có nghĩa
TOL_LIB = 1e-9         # engine vs thư viện float64, tương đối theo max(1, |giá trị|)


def data(name):
    e = EXP[name]
    f = lambda k: [D(x) for x in e[k]]  # noqa: E731
    return {'t': e['times'], 'o': f('open'), 'h': f('high'), 'l': f('low'), 'c': f('close'), 'v': f('volume_raw')}


def worst(got, want):
    """Độ lệch lớn nhất so với chuỗi Fraction; None lệch vị trí thì inf."""
    if [g is None for g in got] != [w is None for w in want]:
        return D('Infinity')
    return max((abs(g - D(w)) / max(1, abs(D(w))) for g, w in zip(got, want) if g is not None), default=D(0))


def dev_lib(got, want, skip=0, start=0):
    """Độ lệch tương đối lớn nhất so với chuỗi float của thư viện, bỏ qua `skip` nến đầu; ô nào một bên None thì bỏ qua (số ô so được trả kèm)."""
    m, n = 0.0, 0
    for i, (g, w) in enumerate(zip(got, want)):
        if i < max(skip, start) or g is None or w is None:
            continue
        m, n = max(m, abs(float(g) - w) / max(1, abs(w))), n + 1
    return m, n


@pytest.mark.parametrize('name', NAMES)
def test_new_indicators_match_fraction_reference(name):
    d, ind = data(name), EXP[name]['indicators']
    h, l, c, v = d['h'], d['l'], d['c'], d['v']
    st, sdir = I.supertrend(h, l, c, 10, 3)
    k, dd = I.stoch(h, l, c, 14, 3, 3)
    got = {'wma10': I.wma(c, 10), 'vwma20': I.vwma(c, v, 20), 'vwap': I.vwap(d['t'], h, l, c, v), 'sar': I.psar(h, l), 'supertrend': st, 'supertrend_dir': sdir,
           'stoch_k': k, 'stoch_d': dd, 'obv': I.obv(c, v), 'cci20': I.cci(h, l, c, 20)}
    for key, series in got.items():
        assert worst(series, ind[key]) <= TOL_REF, (name, key)


@pytest.mark.parametrize('name', NAMES)
def test_vs_talib(name):
    d, T = data(name), LIB[name]['talib']
    h, l, c, v = d['h'], d['l'], d['c'], d['v']
    chk = lambda got, key, skip=0: dev_lib(got, T[key], skip)  # noqa: E731
    cases = {'sma20': I.sma(c, 20), 'sma50': I.sma(c, 50), 'ema12': I.ema(c, 12), 'ema20': I.ema(c, 20), 'ema26': I.ema(c, 26), 'ema50': I.ema(c, 50),
             'rsi14': I.rsi(c, 14), 'atr14': I.atr(h, l, c, 14), 'wma10': I.wma(c, 10), 'cci20': I.cci(h, l, c, 20), 'sar': I.psar(h, l)}
    cases['bb_mid'], cases['bb_up'], cases['bb_lo'] = I.bollinger(c, 20, 2)
    cases['macd'], cases['macd_signal'], cases['macd_hist'] = I.macd(c)
    for key, got in cases.items():
        dev, n = chk(got, key)
        assert n > 100 and dev < TOL_LIB, (name, key, dev, n)
    k, dd = I.stoch(h, l, c, 14, 3, 3)   # TA-Lib căn %K theo %D nên bắt đầu ở nến 17; từ đó trở đi phải trùng
    for key, got in (('stoch_k', k), ('stoch_d', dd)):
        dev, n = chk(got, key, 17)
        assert n > 100 and dev < TOL_LIB, (name, key, dev)
    # OBV: TA-Lib bắt đầu ở volume_0, Pine/engine ở nến 1 -> lệch đúng một hằng số volume_0
    dev, n = dev_lib(I.obv(c, v), [x - float(v[0]) for x in T['obv']], 0)
    assert n > 100 and dev < TOL_LIB, (name, 'obv', dev)


@pytest.mark.parametrize('name', NAMES)
def test_talib_native_differences_are_seed_effects_that_decay(name):
    """ATR gốc của TA-Lib (hạt giống TR[1..n]) và MACD gốc (EMA nhanh gieo ở nến slow-1) khác TradingView ở đầu chuỗi: lệch co về 0, đo thật."""
    d, T = data(name), LIB[name]['talib']
    a, (ml, ms, _) = I.atr(d['h'], d['l'], d['c'], 14), I.macd(d['c'])
    assert dev_lib(a, T['atr14_native'], 3 * 14)[0] < 1e-2 and dev_lib(a, T['atr14_native'], 14 * 14)[0] < 1e-5   # đo: 6.5e-3 và 1.6e-7
    assert dev_lib(ml, T['macd_native'], 10 * 26)[0] < 1e-9 and dev_lib(ms, T['macd_signal_native'], 200)[0] < 1e-9  # đo: 1.7e-12 và 1.3e-12
    if name != 'synthetic_scenarios_1h':
        assert dev_lib(a, T['atr14_native'], 14)[0] > 1e-6   # khác thật (không phải trùng ngẫu nhiên): xác nhận đây là khác quy ước, không phải lỗi che giấu


@pytest.mark.parametrize('name', NAMES)
def test_vs_ta_library(name):
    d, T = data(name), LIB[name]['ta']
    h, l, c, v = d['h'], d['l'], d['c'], d['v']
    k, _ = I.stoch(h, l, c, 14, 1, 1)  # %K thô = stoch() của `ta`
    for key, got in (('wma10', I.wma(c, 10)), ('cci20', I.cci(h, l, c, 20)), ('atr14', I.atr(h, l, c, 14)), ('stoch_raw', k), ('stoch_k', I.stoch(h, l, c, 14, 3, 1)[0])):
        dev, n = dev_lib(got, T[key], 0)
        assert n > 100 and dev < TOL_LIB, (name, key, dev, n)
    # `ta` OBV cộng +volume khi giá đóng cửa BẰNG nến trước (np.where(close < prev, -v, v)), khác Pine/TA-Lib (0): chỉ so các nến giá đổi
    o, w = I.obv(c, v), T['obv']
    for i in range(2, len(c)):
        if c[i] != c[i - 1]:
            assert abs(float(o[i] - o[i - 1]) - (w[i] - w[i - 1])) <= 1e-9 * max(1.0, abs(w[i] - w[i - 1])), (name, i)


# ---------------- bài toán biên: cùng hành vi với web-v2 (verification.test.ts có bản tương ứng) ----------------
def S(*x):
    return [None if v is None else D(str(v)) for v in x]


ALL = {
    'sma': lambda c, h, l, v, t, n: I.sma(c, n), 'ema': lambda c, h, l, v, t, n: I.ema(c, n), 'wma': lambda c, h, l, v, t, n: I.wma(c, n),
    'rsi': lambda c, h, l, v, t, n: I.rsi(c, n), 'vwma': lambda c, h, l, v, t, n: I.vwma(c, v, n), 'atr': lambda c, h, l, v, t, n: I.atr(h, l, c, n),
    'cci': lambda c, h, l, v, t, n: I.cci(h, l, c, n), 'bb': lambda c, h, l, v, t, n: I.bollinger(c, n)[0],
    'stoch': lambda c, h, l, v, t, n: I.stoch(h, l, c, n, 1, 1)[0], 'supertrend': lambda c, h, l, v, t, n: I.supertrend(h, l, c, n)[0],
}


def test_short_series_all_none():
    c = S(*range(1, 6))
    for name, f in ALL.items():
        out = f(c, c, c, c, list(range(5)), 10)
        assert out == [None] * 5, name
    assert I.psar(S(1), S(1)) == [None] and I.obv(S(1), S(1)) == [None] and I.vwap([0], S(1), S(1), S(1), S(1)) == [D(1)]


def test_period_one():
    c = S(3, 5, 4, 8)
    assert I.sma(c, 1) == c and I.ema(c, 1) == c and I.wma(c, 1) == c
    assert I.atr(c, c, c, 1) == [D(0), D(2), D(1), D(4)]            # TR_0 = H-L = 0; sau đó |C_t - C_{t-1}|
    assert I.rsi(c, 1) == [None, D(100), D(0), D(100)]
    assert I.vwma(c, S(1, 1, 1, 1), 1) == c
    assert I.bollinger(c, 1) == (c, c, c)
    h, l = S(4, 6, 5, 9), S(2, 4, 3, 7)
    assert I.cci(h, l, c, 1) == [None] * 4                           # độ lệch quanh SMA(1) luôn 0 -> None, không đoán
    assert I.stoch(h, l, c, 1, 1, 1)[0] == [D(50), D(50), D(50), D(50)]


def test_invalid_period_raises():
    for bad in (0, -1, 2.5, True):
        for f in (lambda n: I.sma([D(1)], n), lambda n: I.wma([D(1)], n), lambda n: I.cci([D(1)], [D(1)], [D(1)], n), lambda n: I.stoch([D(1)], [D(1)], [D(1)], n)):
            with pytest.raises(ValueError):
                f(bad)


def test_flat_prices_zero_volume():
    f = S(*[5] * 30)
    z = S(*[0] * 30)
    assert I.rsi(f, 14)[14] == 50
    assert I.bollinger(f, 20)[1][19] == D(5) and I.bollinger(f, 20)[2][19] == D(5)   # dải co về đường giữa
    assert I.cci(f, f, f, 20) == [None] * 30 and I.stoch(f, f, f, 14, 3, 3)[0] == [None] * 30  # chia cho 0 -> None
    assert I.vwma(f, z, 5) == [None] * 30 and I.vwap(list(range(30)), f, f, f, z) == [None] * 30  # volume 0 -> None
    assert I.obv(f, S(*[7] * 30))[1:] == [D(0)] * 29                  # giá không đổi -> OBV đứng yên
    assert I.atr(f, f, f, 14)[13:] == [D(0)] * 17
    st, _ = I.supertrend(f, f, f, 10)
    assert st[9:] == [D(5)] * 21
    assert all(x == D(5) for x in I.psar(f, f)[1:])


def test_missing_values_reset_indicator():
    """None/NaN giữa chuỗi: nến đó None và chỉ báo khởi động lại (cần đủ chu kỳ mới); đoạn sau độc lập với đoạn trước."""
    c = S(*range(1, 11))
    gapped = c[:5] + [None] + c[6:]
    nan = c[:5] + [D('NaN')] + c[6:]
    assert I.sma(gapped, 3) == I.sma(nan, 3) == [None, None, D(2), D(3), D(4), None, None, None, D(8), D(9)]
    assert I.ema(gapped, 3)[6:] == [None, None, D(8), D(9)] and I.ema(gapped, 3)[5] is None
    tail = I.rsi(c[6:] + [D(1)] * 3, 3)
    assert I.rsi(gapped + [D(1)] * 3, 3)[6:] == tail     # đoạn sau khoảng trống tính như chuỗi mới
    h = gapped
    assert I.atr(h, h, h, 2)[5] is None
    v = S(*[1] * 10)
    assert I.obv(gapped, v)[5] is None and I.obv(gapped, v)[6] is None and I.obv(gapped, v)[7] == D(1)


def test_missing_candle_in_time_is_not_invented():
    """Thiếu nến theo THỜI GIAN (không phải giá trị thiếu): chỉ báo coi các nến còn lại là liên tiếp, đúng như chuỗi đã bỏ nến; engine.validate chặn dữ liệu có lỗ."""
    c = S(*[1, 2, 3, 4, 5, 6, 7, 8])
    assert I.sma(c[:3] + c[4:], 3) == I.sma(S(1, 2, 3, 5, 6, 7, 8), 3)
    t = [0, 3600, 7200, 14400, 18000, 21600, 25200, 28800]   # thiếu nến 10800 (cùng ngày UTC)
    assert I.vwap(t, c, c, c, S(*[1] * 8))[-1] == sum(c, D(0)) / 8


def test_vwap_resets_each_utc_day():
    t = [86400 - 3600, 86400, 86400 + 3600]
    o = I.vwap(t, S(10, 20, 40), S(10, 20, 40), S(10, 20, 40), S(1, 1, 1))
    assert o == [D(10), D(20), D(30)]    # nến 2 mở ngày mới: reset


def test_sar_reverses_and_stays_outside_range():
    d = data('real_btc_1h')
    out = I.psar(d['h'], d['l'])
    for i in range(1, len(out)):
        assert out[i] is not None
    assert any(out[i] > d['h'][i] for i in range(1, len(out))) and any(out[i] < d['l'][i] for i in range(1, len(out)))  # có cả hai pha (trên và dưới giá)
    assert not any(d['l'][i] < out[i] < d['h'][i] for i in range(1, len(out)))  # SAR không nằm trong thân nến của chính nó


def test_python_supertrend_direction_values():
    d = data('real_btc_1h')
    st, dr = I.supertrend(d['h'], d['l'], d['c'], 10, 3)
    assert set(x for x in dr if x is not None) == {D(-1), D(1)} and dr[:9] == [None] * 9 and dr[9] == 1
    assert all((x == -1) == (s < c) for x, s, c in zip(dr[9:], st[9:], d['c'][9:]))   # tăng thì đường nằm dưới giá đóng cửa
    assert math.isfinite(float(st[-1]))
