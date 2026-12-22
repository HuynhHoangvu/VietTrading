"""Chỉ báo bằng Decimal (độ chính xác 40 chữ số), hàm thuần, không phụ thuộc pandas.
Mọi chỉ báo trả danh sách cùng độ dài đầu vào; None ở chỗ CHƯA ĐỦ dữ liệu (không đoán). Công thức và warm-up: INDICATORS.md."""
from __future__ import annotations

import math
from decimal import Context, Decimal, localcontext
from functools import wraps

CTX = Context(prec=40)
D = Decimal


def _ctx(f):
    @wraps(f)
    def w(*a, **k):
        with localcontext(CTX):
            return f(*a, **k)
    return w


def _chk(n: int) -> None:
    if not isinstance(n, int) or isinstance(n, bool) or n < 1:
        raise ValueError(f'chu kỳ phải là số nguyên >= 1, nhận {n!r}')


def _ok(v) -> bool:
    """Giá trị dùng được: không None, không NaN, không vô cực."""
    if v is None:
        return False
    if isinstance(v, Decimal):
        return v.is_finite()
    return isinstance(v, (int, float)) and math.isfinite(v)


def _seg(cols: list, outs: int, core) -> list:
    """Chạy `core` riêng trên từng đoạn liên tục mà MỌI cột đều dùng được (không None/NaN). Nến thiếu cho None và chỉ báo KHỞI ĐỘNG LẠI sau
    khoảng trống (cùng quy tắc với web-v2 indicators.ts). `core` nhận danh sách cột đã cắt, trả `outs` chuỗi cùng độ dài đoạn."""
    n = len(cols[0])
    if any(len(c) != n for c in cols):
        raise ValueError('các cột đầu vào phải cùng độ dài')
    res = [[None] * n for _ in range(outs)]
    i = 0
    while i < n:
        if not all(_ok(c[i]) for c in cols):
            i += 1
            continue
        j = i
        while j < n and all(_ok(c[j]) for c in cols):
            j += 1
        for k, o in enumerate(core([c[i:j] for c in cols])):
            res[k][i:j] = o
        i = j
    return res


def _sma(v: list, n: int) -> list:
    out = [None] * len(v)
    for i in range(n - 1, len(v)):
        out[i] = sum(v[i - n + 1:i + 1], D(0)) / n
    return out


@_ctx
def sma(values: list, n: int) -> list:
    _chk(n)
    return _seg([values], 1, lambda c: [_sma(c[0], n)])[0]


def _ema(v: list, n: int) -> list:
    out = [None] * len(v)
    if len(v) < n:
        return out
    a = D(2) / (n + 1)
    prev = sum(v[:n], D(0)) / n
    out[n - 1] = prev
    for i in range(n, len(v)):
        prev = a * v[i] + (1 - a) * prev
        out[i] = prev
    return out


@_ctx
def ema(values: list, n: int) -> list:
    """Hạt giống = SMA của n phần tử đầu KHÔNG thiếu; alpha = 2/(n+1). Phần tử đầu tiên có giá trị ở chỉ số first+n-1."""
    _chk(n)
    return _seg([values], 1, lambda c: [_ema(c[0], n)])[0]


@_ctx
def bollinger(values: list, n: int = 20, k: int | float | Decimal = 2):
    """(mid, upper, lower): mid = SMA(n), độ lệch chuẩn TỔNG THỂ (chia n) như TradingView."""
    _chk(n)
    kk = D(str(k))

    def core(c):
        v = c[0]
        mid = _sma(v, n)
        up, lo = [None] * len(v), [None] * len(v)
        for i, m in enumerate(mid):
            if m is None:
                continue
            sd = (sum(((x - m) ** 2 for x in v[i - n + 1:i + 1]), D(0)) / n).sqrt()
            up[i], lo[i] = m + kk * sd, m - kk * sd
        return mid, up, lo
    return tuple(_seg([values], 3, core))


@_ctx
def wma(values: list, n: int) -> list:
    """WMA: trọng số tuyến tính, nến mới nhất nặng n, cũ nhất nặng 1; chia n(n+1)/2 (như ta.wma, TA-Lib WMA)."""
    _chk(n)
    den = D(n * (n + 1) // 2)

    def core(c):
        v = c[0]
        out = [None] * len(v)
        for i in range(n - 1, len(v)):
            out[i] = sum((v[i - n + 1 + j] * (j + 1) for j in range(n)), D(0)) / den
        return [out]
    return _seg([values], 1, core)[0]


@_ctx
def vwma(closes: list, volumes: list, n: int) -> list:
    """VWMA = tổng(close*volume)/tổng(volume) trong n nến (ta.vwma). Tổng volume bằng 0 thì None (không đoán)."""
    _chk(n)

    def core(c):
        cl, vo = c
        out = [None] * len(cl)
        for i in range(n - 1, len(cl)):
            sv = sum(vo[i - n + 1:i + 1], D(0))
            if sv != 0:
                out[i] = sum((cl[j] * vo[j] for j in range(i - n + 1, i + 1)), D(0)) / sv
        return [out]
    return _seg([closes, volumes], 1, core)[0]


@_ctx
def true_range(highs: list, lows: list, closes: list) -> list:
    """TR[0] = high-low (chưa có đóng cửa trước, như TradingView); sau đó max(h-l, |h-c_trước|, |l-c_trước|)."""
    return [highs[i] - lows[i] if i == 0 else max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1]))
            for i in range(len(highs))]


def _rma_from(tr: list, n: int) -> list:
    out = [None] * len(tr)
    if len(tr) < n:
        return out
    prev = sum(tr[:n], D(0)) / n
    out[n - 1] = prev
    for i in range(n, len(tr)):
        prev = (prev * (n - 1) + tr[i]) / n
        out[i] = prev
    return out


@_ctx
def atr(highs: list, lows: list, closes: list, n: int = 14) -> list:
    """Wilder (RMA): hạt giống = trung bình TR[0..n-1] tại chỉ số n-1, sau đó (trước*(n-1)+TR)/n."""
    _chk(n)
    return _seg([highs, lows, closes], 1, lambda c: [_rma_from(true_range(*c), n)])[0]


@_ctx
def rsi(values: list, n: int = 14) -> list:
    """Wilder: trung bình đầu = trung bình thường của n biến động đầu (chỉ số 1..n), RSI đầu tại chỉ số n.
    Quy ước biên: giá phẳng (không lãi không lỗ) = 50; chỉ có lãi = 100."""
    _chk(n)

    def to(ag, al):
        return D(50) if ag == 0 and al == 0 else D(100) if al == 0 else 100 - 100 / (1 + ag / al)

    def core(c):
        v = c[0]
        out = [None] * len(v)
        if len(v) <= n:
            return [out]
        g = l = D(0)
        for i in range(1, n + 1):
            d = v[i] - v[i - 1]
            g, l = (g + d, l) if d > 0 else (g, l - d)
        g, l = g / n, l / n
        out[n] = to(g, l)
        for i in range(n + 1, len(v)):
            d = v[i] - v[i - 1]
            g = (g * (n - 1) + (d if d > 0 else 0)) / n
            l = (l * (n - 1) + (-d if d < 0 else 0)) / n
            out[i] = to(g, l)
        return [out]
    return _seg([values], 1, core)[0]


@_ctx
def macd(values: list, fast: int = 12, slow: int = 26, signal: int = 9):
    """(line, signal, hist). line = EMA(fast)-EMA(slow) từ chỉ số slow-1; signal = EMA(signal) của line (hạt giống SMA), đầu tiên ở slow+signal-2."""
    f, s = ema(values, fast), ema(values, slow)
    line = [a - b if a is not None and b is not None else None for a, b in zip(f, s)]
    sig = ema(line, signal)
    return line, sig, [m - x if m is not None and x is not None else None for m, x in zip(line, sig)]


@_ctx
def vwap(times: list, highs: list, lows: list, closes: list, volumes: list) -> list:
    """VWAP neo theo NGÀY UTC (như VWAP phiên của TradingView với crypto 24/7): tổng(hlc3*volume)/tổng(volume) từ đầu ngày, reset 00:00 UTC.
    Tổng volume từ đầu ngày bằng 0 thì None. `times` là giây Unix."""
    def core(c):
        t, h, l, cl, v = c
        out, day, spv, sv = [None] * len(t), None, D(0), D(0)
        for i in range(len(t)):
            if t[i] // 86400 != day:
                day, spv, sv = t[i] // 86400, D(0), D(0)
            spv += (h[i] + l[i] + cl[i]) / 3 * v[i]
            sv += v[i]
            if sv != 0:
                out[i] = spv / sv
        return [out]
    return _seg([times, highs, lows, closes, volumes], 1, core)[0]


@_ctx
def psar(highs: list, lows: list, step=D('0.02'), inc=D('0.02'), maximum=D('0.2')) -> list:
    """Parabolic SAR theo Wilder, CÙNG thuật toán TA-Lib ta_SAR.c (hướng đầu theo -DM tại nến 1, SAR đầu = đáy/đỉnh nến 0, kẹp SAR trong biên hai nến gần nhất).
    Nến 0 là None. Giá trị tại nến t là SAR áp dụng cho nến t."""
    st, ic, mx = D(str(step)), D(str(inc)), D(str(maximum))

    def core(c):
        h, l = c
        out = [None] * len(h)
        if len(h) < 2:
            return [out]
        dm = l[0] - l[1]
        is_long = not (dm > 0 and (h[1] - h[0]) < dm)
        af = min(st, mx)
        ep, sar = (h[1], l[0]) if is_long else (l[1], h[0])
        nl, nh = l[1], h[1]
        for t in range(1, len(h)):
            pl, ph, nl, nh = nl, nh, l[t], h[t]
            if is_long:
                if nl <= sar:
                    is_long, sar = False, max(ep, ph, nh)
                    out[t] = sar
                    af, ep = st, nl
                    sar = max(sar + af * (ep - sar), ph, nh)
                else:
                    out[t] = sar
                    if nh > ep:
                        ep, af = nh, min(af + ic, mx)
                    sar = min(sar + af * (ep - sar), pl, nl)
            else:
                if nh >= sar:
                    is_long, sar = True, min(ep, pl, nl)
                    out[t] = sar
                    af, ep = st, nh
                    sar = min(sar + af * (ep - sar), pl, nl)
                else:
                    out[t] = sar
                    if nl < ep:
                        ep, af = nl, min(af + ic, mx)
                    sar = max(sar + af * (ep - sar), ph, nh)
        return [out]
    return _seg([highs, lows], 1, core)[0]


@_ctx
def supertrend(highs: list, lows: list, closes: list, n: int = 10, factor=3):
    """Supertrend theo ta.supertrend của Pine: nguồn hl2, ATR = RMA (hạt giống SMA), dải kẹp theo đóng cửa trước.
    Trả (đường, hướng); hướng theo Pine: -1 = xu hướng TĂNG (đường là dải dưới), +1 = GIẢM (dải trên). None khi ATR chưa có (n-1 nến đầu)."""
    _chk(n)
    k = D(str(factor))

    def core(c):
        h, l, cl = c
        a = _rma_from(true_range(h, l, cl), n)
        line, dr = [None] * len(h), [None] * len(h)
        pu = pl = st = None
        for i in range(len(h)):
            if a[i] is None:
                continue
            mid = (h[i] + l[i]) / 2
            up, lo = mid + k * a[i], mid - k * a[i]
            if pu is not None:  # dải kẹp theo nến trước (nz() của Pine = 0 ở nến đầu nên không đổi gì)
                lo = lo if lo > pl or cl[i - 1] < pl else pl
                up = up if up < pu or cl[i - 1] > pu else pu
            if pu is None:
                d = 1
            elif st == pu:
                d = -1 if cl[i] > up else 1
            else:
                d = 1 if cl[i] < lo else -1
            st = lo if d == -1 else up
            line[i], dr[i] = st, d
            pu, pl = up, lo
        return [line, dr]
    return tuple(_seg([highs, lows, closes], 2, core))


@_ctx
def stoch(highs: list, lows: list, closes: list, k: int = 14, smooth: int = 3, d: int = 3):
    """Stochastic: %K thô = 100*(C - thấp nhất k)/(cao nhất k - thấp nhất k) (ta.stoch); %K = SMA(smooth) của %K thô; %D = SMA(d) của %K.
    smooth=1 là Fast Stochastic. Cao nhất = thấp nhất (giá phẳng) thì %K thô None (không đoán; TA-Lib trả 0, Pine trả na)."""
    _chk(k), _chk(smooth), _chk(d)

    def core(c):
        h, l, cl = c
        raw = [None] * len(h)
        for i in range(k - 1, len(h)):
            hh, ll = max(h[i - k + 1:i + 1]), min(l[i - k + 1:i + 1])
            if hh != ll:
                raw[i] = 100 * (cl[i] - ll) / (hh - ll)
        return [raw]
    raw = _seg([highs, lows, closes], 1, core)[0]
    kl = sma(raw, smooth)
    return kl, sma(kl, d)


@_ctx
def obv(closes: list, volumes: list) -> list:
    """OBV = tổng dồn sign(C_t - C_{t-1}) * volume_t, như ta.obv của Pine: nến 0 là None, nến 1 là +-volume_1. (TA-Lib bắt đầu ở volume_0: lệch hằng số.)"""
    def core(c):
        cl, v = c
        out, acc = [None] * len(cl), D(0)
        for i in range(1, len(cl)):
            acc += v[i] if cl[i] > cl[i - 1] else -v[i] if cl[i] < cl[i - 1] else 0
            out[i] = acc
        return [out]
    return _seg([closes, volumes], 1, core)[0]


@_ctx
def cci(highs: list, lows: list, closes: list, n: int = 20) -> list:
    """CCI = (TP - SMA(TP,n)) / (0.015 * độ lệch tuyệt đối trung bình quanh SMA), TP = hlc3 (ta.cci, TA-Lib CCI). Độ lệch bằng 0 thì None."""
    _chk(n)

    def core(c):
        h, l, cl = c
        tp = [(a + b + d) / 3 for a, b, d in zip(h, l, cl)]
        out, m = [None] * len(tp), _sma(tp, n)
        for i in range(n - 1, len(tp)):
            md = sum((abs(x - m[i]) for x in tp[i - n + 1:i + 1]), D(0)) / n
            if md != 0:
                out[i] = (tp[i] - m[i]) / (D('0.015') * md)
        return [out]
    return _seg([highs, lows, closes], 1, core)[0]


def pivots(highs: list, lows: list, left: int, right: int):
    """Pivot đỉnh/đáy: highs[i] >= mọi high trong [i-left, i+right] (bằng nhau cũng tính, như okx_scalper.find_pivots).
    Trả ([(i, giá)], [(i, giá)]) chỉ gồm pivot ĐÃ có đủ `right` nến phía sau trong chuỗi; pivot i chỉ được biết từ nến i+right."""
    _chk(left), _chk(right)
    ph, pl = [], []
    for i in range(left, len(highs) - right):
        if highs[i] >= max(highs[i - left:i + right + 1]):
            ph.append((i, highs[i]))
        if lows[i] <= min(lows[i - left:i + right + 1]):
            pl.append((i, lows[i]))
    return ph, pl


def sr_lines(highs: list, lows: list, left: int, right: int):
    """Hỗ trợ/kháng cự theo pivot có xác nhận, từng nến: (support[t], resistance[t]) = giá pivot đáy/đỉnh MỚI NHẤT mà i+right <= t.
    Đường bậc thang; None khi chưa có pivot nào được xác nhận."""
    ph, pl = pivots(highs, lows, left, right)
    n = len(highs)
    res, sup = [None] * n, [None] * n
    for pv, line in ((ph, res), (pl, sup)):
        for k, (i, p) in enumerate(pv):
            end = pv[k + 1][0] + right if k + 1 < len(pv) else n
            for t in range(i + right, min(end, n)):
                line[t] = p
    return sup, res
