"""Sinh tests/fixtures/ohlcv/kiem_chung_30_nen.csv và bảng đối chiếu trong docs/KIEM_CHUNG_CHI_BAO.md (giữa hai dấu <!-- BANG:... -->).
Ba nguồn: (1) Fraction của dự án (scripts/ref_indicators.py), (2) TA-Lib (cần venv: xem scripts/gen_ref_libs.py), (3) hai thư viện npm (scripts/kiem_chung_js.mjs).
Chạy: <venv>/Scripts/python scripts/gen_kiem_chung_doc.py"""
import csv
import json
import subprocess
import sys
from datetime import datetime, timezone
from fractions import Fraction as F
from pathlib import Path

import numpy as np
import talib

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
import ref_indicators as R  # noqa: E402

SRC, OUT, DOC = ROOT / 'tests/fixtures/ohlcv/real_btc_15m.csv', ROOT / 'tests/fixtures/ohlcv/kiem_chung_30_nen.csv', ROOT / 'docs/KIEM_CHUNG_CHI_BAO.md'
START, N = 86, 30
POINTS = [13, 17, 21, 26, 30]  # nến thứ mấy (đếm từ 1); nến 13 là nến đầu tiên của ngày UTC mới
rows = list(csv.DictReader(open(SRC, newline='')))[START:START + N]
with open(OUT, 'w', newline='') as f:
    w = csv.writer(f, lineterminator='\n'); w.writerow(['time', 'open', 'high', 'low', 'close', 'volume'])
    for r in rows:
        w.writerow([r[k] for k in ('time', 'open', 'high', 'low', 'close', 'volume')])
t = [int(r['time']) for r in rows]
o, h, l, c, v = ([F(r[k]) for r in rows] for k in ('open', 'high', 'low', 'close', 'volume'))
fo, fh, fl, fc, fv = ([float(x) for x in a] for a in (o, h, l, c, v))
A = lambda a: np.array(a, dtype=float)  # noqa: E731

# (1) Fraction của dự án
ema = R.r_ema
macd = [a - b if a is not None and b is not None else None for a, b in zip(ema(c, 6), ema(c, 13))]
msig = ema(macd, 4)
bm, bu, bl = R.r_boll(c, 10, 2)
sk, sd = R.r_stoch(h, l, c, 7, 3, 3)
stl, _ = R.r_supertrend(h, l, c, 5, F(2))
mine = {'sma10': R.r_sma(c, 10), 'ema10': ema(c, 10), 'wma10': R.r_wma(c, 10), 'vwma10': R.r_vwma(c, v, 10), 'bb_up': bu, 'bb_lo': bl, 'rsi7': R.r_rsi(c, 7),
        'macd': macd, 'macd_signal': msig, 'atr7': R.r_atr(h, l, c, 7), 'cci10': R.r_cci(h, l, c, 10), 'stoch_k': sk, 'stoch_d': sd,
        'sar': R.r_sar(h, l), 'obv': R.r_obv(c, v), 'vwap': R.r_vwap(t, h, l, c, v), 'supertrend': stl}
# (2) TA-Lib (ATR: thêm nến giả phía trước để cùng hạt giống TradingView; OBV trừ volume nến 0; MACD ghép từ EMA của TA-Lib)
e6, e13 = talib.EMA(A(fc), 6), talib.EMA(A(fc), 13)
ml = e6 - e13
ms = np.full(N, np.nan); s0 = int(np.argmax(~np.isnan(ml))); ms[s0:] = talib.EMA(ml[s0:], 4)
bU, _, bL = talib.BBANDS(A(fc), 10, 2, 2, 0)
kk, dd = talib.STOCH(A(fh), A(fl), A(fc), 7, 3, 0, 3, 0)
lib = {'sma10': talib.SMA(A(fc), 10), 'ema10': talib.EMA(A(fc), 10), 'wma10': talib.WMA(A(fc), 10), 'bb_up': bU, 'bb_lo': bL, 'rsi7': talib.RSI(A(fc), 7),
       'macd': ml, 'macd_signal': ms, 'atr7': talib.ATR(np.r_[fl[0], A(fh)], np.r_[fl[0], A(fl)], np.r_[fl[0], A(fc)], 7)[1:], 'cci10': talib.CCI(A(fh), A(fl), A(fc), 10),
       'stoch_k': kk, 'stoch_d': dd, 'sar': talib.SAR(A(fh), A(fl), 0.02, 0.2), 'obv': talib.OBV(A(fc), A(fv)) - fv[0]}
# (3) npm
js = json.loads(subprocess.run(['node', str(ROOT / 'scripts/kiem_chung_js.mjs'), str(OUT)], capture_output=True, text=True, check=True, encoding='utf-8').stdout)

fmt = lambda x: '—' if x is None or (isinstance(x, float) and not np.isfinite(x)) else f'{float(x):.6f}'.rstrip('0').rstrip('.')  # noqa: E731
LABEL = {'sma10': 'SMA(10)', 'ema10': 'EMA(10)', 'wma10': 'WMA(10)', 'vwma10': 'VWMA(10)', 'bb_up': 'Bollinger(10,2) dải trên', 'bb_lo': 'Bollinger(10,2) dải dưới', 'rsi7': 'RSI(7)',
         'macd': 'MACD(6,13,4) đường MACD', 'macd_signal': 'MACD(6,13,4) tín hiệu', 'atr7': 'ATR(7)', 'cci10': 'CCI(10)', 'stoch_k': 'Stochastic(7,3,3) %K', 'stoch_d': 'Stochastic(7,3,3) %D',
         'sar': 'Parabolic SAR(0.02, 0.02, 0.2)', 'obv': 'OBV', 'vwap': 'VWAP (reset 00:00 UTC)', 'supertrend': 'Supertrend(5, 2)'}
md = ['### Dữ liệu: 30 nến OKX BTC-USDT 15 phút đã đóng (`tests/fixtures/ohlcv/kiem_chung_30_nen.csv`)', '', '| # | Giờ UTC | Mở | Cao | Thấp | Đóng | Volume |', '|---|---|---|---|---|---|---|']
for i, r in enumerate(rows, 1):
    md.append(f"| {i} | {datetime.fromtimestamp(int(r['time']), timezone.utc):%Y-%m-%d %H:%M} | {r['open']} | {r['high']} | {r['low']} | {r['close']} | {r['volume']} |")
md += ['', f'### Giá trị kỳ vọng tại các nến #{", #".join(map(str, POINTS))}', '',
       'Mỗi ô: Dự án (Fraction) / TA-Lib / technicalindicators / trading-signals. Dấu — là chưa đủ dữ liệu hoặc thư viện đó không có chỉ báo này.', '',
       '| Chỉ báo | ' + ' | '.join(f'#{p}' for p in POINTS) + ' |', '|---|' + '---|' * len(POINTS)]
for key, lab in LABEL.items():
    cells = []
    for p in POINTS:
        i = p - 1
        a = mine[key][i]
        b = lib[key][i] if key in lib else None
        ti_ = (js['technicalindicators'].get(key) or [None] * N)[i]
        ts_ = js['trading-signals'].get(key, [None] * N)[i]
        cells.append(' / '.join(fmt(x) for x in (a, b, ti_, ts_)))
    md.append(f'| {lab} | ' + ' | '.join(cells) + ' |')
pine = ['//@version=5', '// Sinh bởi scripts/gen_kiem_chung_doc.py từ tests/fixtures/ohlcv/kiem_chung_30_nen.csv. CHƯA chạy thử trên TradingView.',
        '// Dán vào Pine Editor, thêm lên biểu đồ, cuộn tới 30 nến CŨ NHẤT (bar_index 0..29) rồi đọc Data Window. Dữ liệu nhập tay nên không phụ thuộc nguồn nến của biểu đồ.',
        'indicator("Kiem chung 30 nen", overlay=false)']
for nm, vals in (('O', fo), ('H', fh), ('L', fl), ('C', fc), ('V', fv)):
    pine.append(f'var float[] {nm} = array.from(' + ', '.join(repr(x) for x in vals) + ')')
pine += ['i = bar_index', 'ok = i < 30', 'o = ok ? array.get(O, i) : na', 'h = ok ? array.get(H, i) : na', 'l = ok ? array.get(L, i) : na', 'c = ok ? array.get(C, i) : na', 'v = ok ? array.get(V, i) : na',
         'tr = na(c[1]) ? h - l : math.max(h - l, math.abs(h - c[1]), math.abs(l - c[1]))  // TR[0] = H-L như ta.tr',
         'm = ta.ema(c, 6) - ta.ema(c, 13)',
         'basis = ta.sma(c, 10)', 'dev = 2 * ta.stdev(c, 10)  // ta.stdev dùng độ lệch chuẩn tổng thể',
         'k = ta.sma(ta.stoch(c, h, l, 7), 3)', 'tp = (h + l + c) / 3',
         'var float spv = 0.0', 'var float sv = 0.0', 'if i == 12  // nến thứ 13 mở ngày UTC mới', '    spv := 0.0', '    sv := 0.0', 'spv += ok ? tp * v : 0', 'sv += ok ? v : 0',
         'plot(ta.sma(c, 10), "SMA10")', 'plot(ta.ema(c, 10), "EMA10")', 'plot(ta.wma(c, 10), "WMA10")', 'plot(ta.sma(c * v, 10) / ta.sma(v, 10), "VWMA10")',
         'plot(basis + dev, "BB trên")', 'plot(basis - dev, "BB dưới")', 'plot(ta.rsi(c, 7), "RSI7")', 'plot(m, "MACD")', 'plot(ta.ema(m, 4), "MACD tín hiệu")',
         'plot(ta.rma(tr, 7), "ATR7")', 'plot(ta.cci(tp, 10), "CCI10")', 'plot(k, "Stoch %K")', 'plot(ta.sma(k, 3), "Stoch %D")',
         'plot(ta.cum(math.sign(ta.change(c)) * v), "OBV")', 'plot(sv > 0 ? spv / sv : na, "VWAP ngày UTC")',
         '// Parabolic SAR và Supertrend: ta.sar/ta.supertrend chỉ đọc nến của biểu đồ, không nhận chuỗi nhập tay -> so bằng bảng tính (docs/KIEM_CHUNG_CHI_BAO.md).']
(ROOT / 'docs/kiem_chung_30_nen.pine').write_text('\n'.join(pine) + '\n', encoding='utf-8')
text = DOC.read_text(encoding='utf-8')
a, b = text.index('<!-- BANG:BAT_DAU -->') + len('<!-- BANG:BAT_DAU -->'), text.index('<!-- BANG:KET_THUC -->')
DOC.write_text(text[:a] + '\n' + '\n'.join(md) + '\n' + text[b:], encoding='utf-8')
print('ok', OUT)
