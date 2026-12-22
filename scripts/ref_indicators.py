"""Giá trị chỉ báo THAM CHIẾU tính độc lập bằng Fraction (số hữu tỉ, không làm tròn), KHÔNG import engine.
Chạy: python scripts/ref_indicators.py  -> ghi tests/fixtures/ohlcv/expected.json (gói web dùng để đối chiếu TypeScript).
Căn từ định nghĩa trong services/engine/analysis/INDICATORS.md; viết lại tách biệt để bắt lỗi chép công thức."""
from __future__ import annotations

import csv
import json
from decimal import Decimal, localcontext
from fractions import Fraction as F
from pathlib import Path

FIX = Path(__file__).resolve().parent.parent / 'tests' / 'fixtures' / 'ohlcv'
FIXTURES = {  # tên -> (mã, khung, nguồn)
    'real_btc_1h': ('BTC-USDT', '1h', 'user_data/data/okx/futures/BTC_USDT_USDT-1h-futures.feather, 300 nến cuối (đến 2026-12-17T02:00Z), nến thật OKX'),
    'real_doge_4h': ('DOGE-USDT', '4h', 'user_data/data/okx/futures/DOGE_USDT_USDT-4h-futures.feather, 250 nến cuối (đến 2026-12-17T00:00Z), nến thật OKX'),
    'real_btc_15m': ('BTC-USDT', '15m', 'OKX /api/v5/market/history-candles, 300 nến đã đóng (confirm=1), lấy bằng scripts/fetch_okx_fixture.py'),
    'synthetic_scenarios_1h': ('SYN', '1h', 'scripts/gen_scenario_fixture.py (tổng hợp tất định, số nguyên xu)'),
}
LEFT, RIGHT = 10, 3


def load(name):
    with open(FIX / f'{name}.csv', newline='') as f:
        rows = list(csv.DictReader(f))
    return [{k: (int(r[k]) if k == 'time' else F(r[k])) for k in r} for r in rows]


def r_sma(x, n):
    return [sum(x[i - n + 1:i + 1]) / n if i >= n - 1 else None for i in range(len(x))]


def r_ema(x, n):
    """x có thể bắt đầu bằng None (đường tín hiệu MACD)."""
    s = next((i for i, v in enumerate(x) if v is not None), None)
    out = [None] * len(x)
    if s is None or len(x) - s < n:
        return out
    a = F(2, n + 1)
    e = sum(x[s:s + n]) / n
    out[s + n - 1] = e
    for i in range(s + n, len(x)):
        e = e + a * (x[i] - e)  # dạng sai phân của a*x + (1-a)*e
        out[i] = e
    return out


def r_atr(h, l, c, n):
    tr = [h[0] - l[0]] + [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, len(h))]
    out = [None] * len(h)
    a = sum(tr[:n]) / n
    out[n - 1] = a
    for i in range(n, len(h)):
        a = a + (tr[i] - a) / n  # Wilder: a*(n-1)/n + tr/n
        out[i] = a
    return out


def r_rsi(c, n):
    out = [None] * len(c)
    d = [c[i] - c[i - 1] for i in range(1, len(c))]  # d[k] = biến động tại chỉ số k+1
    ag = sum((max(x, 0) for x in d[:n]), F(0)) / n
    al = sum((max(-x, 0) for x in d[:n]), F(0)) / n

    def val():
        if ag == 0 and al == 0:
            return F(50)
        return F(100) if al == 0 else 100 - 100 / (1 + ag / al)
    out[n] = val()
    for k in range(n, len(d)):
        ag = (ag * (n - 1) + max(d[k], 0)) / n
        al = (al * (n - 1) + max(-d[k], 0)) / n
        out[k + 1] = val()
    return out


def r_boll(c, n, k):
    mid = r_sma(c, n)
    up, lo = [None] * len(c), [None] * len(c)
    for i in range(n - 1, len(c)):
        var = sum((v - mid[i]) ** 2 for v in c[i - n + 1:i + 1]) / n  # tổng thể
        with localcontext() as cx:
            cx.prec = 60
            sd = F(0) if var == 0 else F((Decimal(var.numerator) / Decimal(var.denominator)).sqrt())
        up[i], lo[i] = mid[i] + k * sd, mid[i] - k * sd
    return mid, up, lo


def r_pivots(h, l, left, right):
    ph = [(i, h[i]) for i in range(left, len(h) - right) if h[i] == max(h[i - left:i + right + 1])]
    pl = [(i, l[i]) for i in range(left, len(l) - right) if l[i] == min(l[i - left:i + right + 1])]
    return ph, pl


def r_step(pv, right, n):
    """Giá pivot mới nhất đã xác nhận tại nến t (pivot i biết từ nến i+right)."""
    return [next((p for i, p in reversed(pv) if i + right <= t), None) for t in range(n)]


# ---- gói T6: chỉ báo P2 (viết lại tách biệt khỏi engine, theo định nghĩa Pine/TA-Lib; xem docs/KIEM_CHUNG_CHI_BAO.md) ----
def r_wma(x, n):
    return [sum((x[i - n + 1 + j] * (j + 1) for j in range(n)), F(0)) / F(n * (n + 1), 2) if i >= n - 1 else None for i in range(len(x))]


def r_vwma(c, v, n):
    out = []
    for i in range(len(c)):
        sv = sum(v[max(0, i - n + 1):i + 1], F(0)) if i >= n - 1 else 0
        out.append(sum((c[j] * v[j] for j in range(i - n + 1, i + 1)), F(0)) / sv if sv != 0 else None)
    return out


def r_vwap(t, h, l, c, v):
    out, day, a, b = [], None, F(0), F(0)
    for i in range(len(t)):
        if t[i] // 86400 != day:
            day, a, b = t[i] // 86400, F(0), F(0)
        a += (h[i] + l[i] + c[i]) / 3 * v[i]
        b += v[i]
        out.append(a / b if b != 0 else None)
    return out


def r_sar(h, l, step=F(1, 50), inc=F(1, 50), mx=F(1, 5)):
    """Wilder, cùng quy tắc TA-Lib ta_SAR.c nhưng viết theo trạng thái (xu hướng +1/-1, điểm cực trị, hệ số gia tốc)."""
    n = len(h)
    out = [None] * n
    dm = l[0] - l[1]
    trend = -1 if (dm > 0 and h[1] - h[0] < dm) else 1
    ep = h[1] if trend == 1 else l[1]
    sar = l[0] if trend == 1 else h[0]
    af = step
    for t in range(1, n):
        lo2, hi2 = (l[t - 1], h[t - 1]) if t > 1 else (l[1], h[1])
        if (trend == 1 and l[t] <= sar) or (trend == -1 and h[t] >= sar):  # đảo chiều
            trend = -trend
            sar = ep
            sar = max(sar, hi2, h[t]) if trend == -1 else min(sar, lo2, l[t])
            out[t] = sar
            af, ep = step, (l[t] if trend == -1 else h[t])
            sar = sar + af * (ep - sar)
        else:
            out[t] = sar
            if (trend == 1 and h[t] > ep) or (trend == -1 and l[t] < ep):
                ep = h[t] if trend == 1 else l[t]
                af = min(af + inc, mx)
            sar = sar + af * (ep - sar)
        sar = max(sar, hi2, h[t]) if trend == -1 else min(sar, lo2, l[t])
    return out


def r_supertrend(h, l, c, n, k):
    """Pine ta.supertrend. Trả (đường, hướng) với hướng -1 = tăng, +1 = giảm."""
    atr = r_atr(h, l, c, n)
    line, dr = [None] * len(h), [None] * len(h)
    ub, lb, st = {}, {}, None
    for i in range(len(h)):
        if atr[i] is None:
            continue
        hl2 = (h[i] + l[i]) / 2
        u, lo = hl2 + k * atr[i], hl2 - k * atr[i]
        pu, pl = ub.get(i - 1, F(0)), lb.get(i - 1, F(0))  # nz() của Pine
        lo = lo if (lo > pl or c[i - 1] < pl) else pl
        u = u if (u < pu or c[i - 1] > pu) else pu
        if atr[i - 1] is None if i > 0 else True:
            d = 1
        elif st == pu:
            d = -1 if c[i] > u else 1
        else:
            d = 1 if c[i] < lo else -1
        st = lo if d == -1 else u
        ub[i], lb[i], line[i], dr[i] = u, lo, st, d
    return line, dr


def r_stoch(h, l, c, k, sm, d):
    raw = [None if i < k - 1 or max(h[i - k + 1:i + 1]) == min(l[i - k + 1:i + 1])
           else 100 * (c[i] - min(l[i - k + 1:i + 1])) / (max(h[i - k + 1:i + 1]) - min(l[i - k + 1:i + 1])) for i in range(len(c))]

    def sm_(x, n):
        return [sum(x[i - n + 1:i + 1], F(0)) / n if i >= n - 1 and all(v is not None for v in x[i - n + 1:i + 1]) else None for i in range(len(x))]
    kl = sm_(raw, sm)
    return kl, sm_(kl, d)


def r_obv(c, v):
    out, acc = [None], F(0)
    for i in range(1, len(c)):
        acc += v[i] * ((c[i] > c[i - 1]) - (c[i] < c[i - 1]))
        out.append(acc)
    return out


def r_cci(h, l, c, n):
    tp = [(a + b + d) / 3 for a, b, d in zip(h, l, c)]
    out = []
    for i in range(len(tp)):
        if i < n - 1:
            out.append(None)
            continue
        w = tp[i - n + 1:i + 1]
        m = sum(w, F(0)) / n
        md = sum((abs(x - m) for x in w), F(0)) / n
        out.append((tp[i] - m) / (F(15, 1000) * md) if md != 0 else None)
    return out


def num(x):
    if x is None:
        return None
    with localcontext() as cx:
        cx.prec = 40
        return format(Decimal(x.numerator) / Decimal(x.denominator), '.17g')


def compute(name):
    rows = load(name)
    o, h, l, c, v = ([r[k] for r in rows] for k in ('open', 'high', 'low', 'close', 'volume'))
    macd_line = [a - b if a is not None and b is not None else None for a, b in zip(r_ema(c, 12), r_ema(c, 26))]
    sig = r_ema(macd_line, 9)
    bm, bu, bl = r_boll(c, 20, 2)
    ph, pl = r_pivots(h, l, LEFT, RIGHT)
    tm = [r['time'] for r in rows]
    st_line, st_dir = r_supertrend(h, l, c, 10, F(3))
    sk, sd = r_stoch(h, l, c, 14, 3, 3)
    ind = {'wma10': r_wma(c, 10), 'vwma20': r_vwma(c, v, 20), 'vwap': r_vwap(tm, h, l, c, v), 'sar': r_sar(h, l),
           'supertrend': st_line, 'supertrend_dir': st_dir, 'stoch_k': sk, 'stoch_d': sd, 'obv': r_obv(c, v), 'cci20': r_cci(h, l, c, 20),
           'sma20': r_sma(c, 20), 'sma50': r_sma(c, 50), 'ema12': r_ema(c, 12), 'ema20': r_ema(c, 20), 'ema26': r_ema(c, 26), 'ema50': r_ema(c, 50),
           'bb_mid': bm, 'bb_up': bu, 'bb_lo': bl, 'atr14': r_atr(h, l, c, 14), 'rsi14': r_rsi(c, 14),
           'macd': macd_line, 'macd_signal': sig, 'macd_hist': [m - s if m is not None and s is not None else None for m, s in zip(macd_line, sig)],
           'volume': v, 'volume_value': [a * b for a, b in zip(v, c)],
           'support': r_step(pl, RIGHT, len(c)), 'resistance': r_step(ph, RIGHT, len(c))}
    sym, tf, src = FIXTURES[name]
    return {'symbol': sym, 'timeframe': tf, 'source': src, 'n': len(rows), 'times': [r['time'] for r in rows],
            'open': [num(x) for x in o], 'high': [num(x) for x in h], 'low': [num(x) for x in l], 'close': [num(x) for x in c], 'volume_raw': [num(x) for x in v],
            'indicators': {k: [num(x) for x in s] for k, s in ind.items()},
            'pivots': {'left': LEFT, 'right': RIGHT, 'highs': [[i, num(p)] for i, p in ph], 'lows': [[i, num(p)] for i, p in pl]}}


META = {'about': 'Giá trị kỳ vọng tính độc lập bằng Fraction trong scripts/ref_indicators.py (chuỗi thập phân 17 chữ số có nghĩa, null = chưa đủ dữ liệu). Quy ước ở services/engine/analysis/INDICATORS.md.',
        'tolerance': {'engine_python_vs_reference': 'tuyệt đối 1e-12 * max(1, |giá trị|)', 'pandas': 'tương đối 1e-9 (cùng hạt giống)',
                      'typescript_vs_reference': 'tương đối 1e-9 (number 64 bit), tuyệt đối 1e-9 khi giá trị gần 0'}}

if __name__ == '__main__':
    out = FIX / 'expected.json'
    out.write_text(json.dumps({'meta': META, 'fixtures': {k: compute(k) for k in FIXTURES}}, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print(out, out.stat().st_size, 'byte')
