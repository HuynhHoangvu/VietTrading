"""Giá trị chỉ báo do THƯ VIỆN PYTHON bên thứ ba tính trên cùng fixture: TA-Lib (BSD-2) và ta (MIT). Ghi tests/fixtures/ohlcv/ref_libs.json.
Chạy trong venv riêng, KHÔNG cài vào Python hệ thống:
  python -m venv <thư mục>; <thư mục>/Scripts/python -m pip install --only-binary=:all: TA-Lib numpy pandas; <thư mục>/Scripts/python -m pip install ta
  <thư mục>/Scripts/python scripts/gen_ref_libs.py
Test không cần các thư viện này: chúng chỉ đọc file JSON đã sinh (tests/test_analysis_vs_libs.py, web-v2 verification.test.ts)."""
import csv
import importlib.metadata as md
import json
from pathlib import Path

import numpy as np
import pandas as pd
import talib
from ta.momentum import StochasticOscillator
from ta.trend import CCIIndicator, WMAIndicator
from ta.volatility import AverageTrueRange
from ta.volume import OnBalanceVolumeIndicator

FIX = Path(__file__).resolve().parent.parent / 'tests' / 'fixtures' / 'ohlcv'
NAMES = ['real_btc_1h', 'real_doge_4h', 'real_btc_15m', 'synthetic_scenarios_1h']


def L(a):
    return [None if not np.isfinite(x) else float(x) for x in np.asarray(a, dtype=float)]


out = {'meta': {'about': 'Chỉ báo từ thư viện Python bên thứ ba, sinh bởi scripts/gen_ref_libs.py; số thực 64 bit, null = NaN của thư viện',
                'talib': md.version('TA-Lib'), 'talib_c': talib.__ta_version__.decode(), 'ta': md.version('ta'), 'pandas': pd.__version__, 'numpy': np.__version__,
                'licenses': {'TA-Lib': 'BSD-2-Clause', 'ta': 'MIT'}}, 'fixtures': {}}
for name in NAMES:
    rows = list(csv.DictReader(open(FIX / f'{name}.csv', newline='')))
    o, h, l, c, v = (np.array([float(r[k]) for r in rows]) for k in ('open', 'high', 'low', 'close', 'volume'))
    df = pd.DataFrame({'high': h, 'low': l, 'close': c, 'volume': v})
    # TA-Lib ATR bắt đầu bằng TR[1..n]; thêm một nến giả có H=L=C=low[0] phía trước để TR[1 của chuỗi mới] = H0-L0 rồi bỏ nến giả: ra đúng hạt giống TradingView
    ph, pl, pc = np.r_[l[0], h], np.r_[l[0], l], np.r_[l[0], c]
    ml, ms, mh = talib.MACD(c, 12, 26, 9)
    e12, e26 = talib.EMA(c, 12), talib.EMA(c, 26)
    line = e12 - e26
    sig = np.full(len(c), np.nan)
    first = int(np.argmax(~np.isnan(line)))
    sig[first:] = talib.EMA(line[first:], 9)
    bu, bm, bl = talib.BBANDS(c, 20, 2, 2, 0)
    sk, sd = talib.STOCH(h, l, c, 14, 3, 0, 3, 0)
    st = StochasticOscillator(df.high, df.low, df.close, 14, 3)
    out['fixtures'][name] = {
        'talib': {'sma20': L(talib.SMA(c, 20)), 'sma50': L(talib.SMA(c, 50)), 'ema12': L(e12), 'ema20': L(talib.EMA(c, 20)), 'ema26': L(e26), 'ema50': L(talib.EMA(c, 50)),
                  'bb_mid': L(bm), 'bb_up': L(bu), 'bb_lo': L(bl), 'rsi14': L(talib.RSI(c, 14)),
                  'macd': L(line), 'macd_signal': L(sig), 'macd_hist': L(line - sig),
                  'macd_native': L(ml), 'macd_signal_native': L(ms),
                  'atr14': L(talib.ATR(ph, pl, pc, 14)[1:]), 'atr14_native': L(talib.ATR(h, l, c, 14)),
                  'wma10': L(talib.WMA(c, 10)), 'cci20': L(talib.CCI(h, l, c, 20)),
                  'stoch_k': L(sk), 'stoch_d': L(sd), 'obv': L(talib.OBV(c, v)), 'sar': L(talib.SAR(h, l, 0.02, 0.2))},
        'ta': {'wma10': L(WMAIndicator(df.close, 10).wma()), 'cci20': L(CCIIndicator(df.high, df.low, df.close, 20, 0.015).cci()),
               'atr14': L(AverageTrueRange(df.high, df.low, df.close, 14).average_true_range().where(lambda s: s.index >= 13)),
               'stoch_raw': L(st.stoch()), 'stoch_k': L(st.stoch_signal()), 'obv': L(OnBalanceVolumeIndicator(df.close, df.volume).on_balance_volume())},
    }
p = FIX / 'ref_libs.json'
p.write_text(json.dumps(out, separators=(',', ':')) + '\n', encoding='utf-8')
print(p, p.stat().st_size)
