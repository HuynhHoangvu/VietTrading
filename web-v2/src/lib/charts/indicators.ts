import { tr } from "@/i18n/runtime";
/** Chỉ báo kỹ thuật bằng TypeScript thuần. Đầu vào là mảng số (giá đóng cửa); đầu ra cùng độ dài, null ở chỗ chưa đủ dữ liệu.
 *  Dùng number cho việc VẼ biểu đồ; mọi số tiền thật trong giao diện vẫn đi qua Decimal (lib/money).
 *  Quy ước chung (giống hệt services/engine/analysis/indicators.py, xem docs/KIEM_CHUNG_CHI_BAO.md):
 *  - chu kỳ phải là số nguyên >= 1, sai thì ném RangeError (Python: ValueError);
 *  - giá trị thiếu (null, undefined, NaN, vô cực) cho null tại nến đó và chỉ báo KHỞI ĐỘNG LẠI sau khoảng trống;
 *  - chuỗi ngắn hơn chu kỳ cho toàn null; chia cho 0 (giá phẳng ở Stochastic/CCI, volume 0 ở VWMA/VWAP) cho null, không đoán. */
export type Series = (number | null)[];
type In = readonly (number | null | undefined)[];

const okNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
function chk(...ns: number[]) { for (const n of ns) if (!Number.isInteger(n) || n < 1) throw new RangeError(tr("ui.charts.indicators.chuKyPhaiLa", { n })); }

/** Chạy `core` riêng trên từng đoạn liên tục mà mọi cột đều dùng được; ghép kết quả về đúng vị trí. */
function seg(cols: In[], outs: number, core: (c: number[][]) => Series[]): Series[] {
  const len = cols[0]!.length;
  if (cols.some((c) => c.length !== len)) throw new RangeError(tr("ui.charts.indicators.cacCotDauVao"));
  const res: Series[] = Array.from({ length: outs }, () => new Array(len).fill(null));
  const good = (i: number) => cols.every((c) => okNum(c[i]));
  for (let i = 0; i < len; ) {
    if (!good(i)) { i++; continue; }
    let j = i; while (j < len && good(j)) j++;
    core(cols.map((c) => c.slice(i, j) as number[])).forEach((o, k) => o.forEach((v, t) => { res[k]![i + t] = v; }));
    i = j;
  }
  return res;
}
const nulls = (n: number): Series => new Array(n).fill(null);

function smaCore(v: number[], n: number): Series {
  const out = nulls(v.length);
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    sum += v[i]!;
    if (i >= n) sum -= v[i - n]!;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}
export function sma(values: In, n: number): Series { chk(n); return seg([values], 1, ([v]) => [smaCore(v!, n)])[0]!; }

/** EMA: hạt giống là SMA của n phần tử đầu, alpha = 2/(n+1). Chuỗi có thể bắt đầu bằng null (đường tín hiệu MACD). */
export function ema(values: In, n: number): Series {
  chk(n);
  return seg([values], 1, ([v]) => {
    const out = nulls(v!.length);
    if (v!.length < n) return [out];
    const a = 2 / (n + 1);
    let prev = 0;
    for (let i = 0; i < n; i++) prev += v![i]!;
    prev /= n; out[n - 1] = prev;
    for (let i = n; i < v!.length; i++) { prev = a * v![i]! + (1 - a) * prev; out[i] = prev; }
    return [out];
  })[0]!;
}

export interface BollingerBand { mid: Series; upper: Series; lower: Series }
/** Bollinger: độ lệch chuẩn tổng thể (chia n), như TradingView. */
export function bollinger(values: In, n = 20, k = 2): BollingerBand {
  chk(n);
  const [mid, upper, lower] = seg([values], 3, ([v]) => {
    const m = smaCore(v!, n), up = nulls(v!.length), lo = nulls(v!.length);
    for (let i = n - 1; i < v!.length; i++) {
      let s = 0;
      for (let j = i - n + 1; j <= i; j++) s += (v![j]! - m[i]!) ** 2;
      const sd = Math.sqrt(s / n);
      up[i] = m[i]! + k * sd; lo[i] = m[i]! - k * sd;
    }
    return [m, up, lo];
  }) as [Series, Series, Series];
  return { mid, upper, lower };
}

/** WMA: trọng số tuyến tính, nến mới nhất nặng n, cũ nhất nặng 1; chia n(n+1)/2 (ta.wma, TA-Lib WMA). */
export function wma(values: In, n: number): Series {
  chk(n);
  const den = (n * (n + 1)) / 2;
  return seg([values], 1, ([v]) => {
    const out = nulls(v!.length);
    for (let i = n - 1; i < v!.length; i++) { let s = 0; for (let j = 0; j < n; j++) s += v![i - n + 1 + j]! * (j + 1); out[i] = s / den; }
    return [out];
  })[0]!;
}

/** VWMA = tổng(close*volume)/tổng(volume) trong n nến (ta.vwma). Tổng volume bằng 0 thì null. */
export function vwma(close: In, volume: In, n: number): Series {
  chk(n);
  return seg([close, volume], 1, ([c, v]) => {
    const out = nulls(c!.length);
    for (let i = n - 1; i < c!.length; i++) {
      let sv = 0, spv = 0;
      for (let j = i - n + 1; j <= i; j++) { sv += v![j]!; spv += c![j]! * v![j]!; }
      if (sv !== 0) out[i] = spv / sv;
    }
    return [out];
  })[0]!;
}

/** True Range: TR[0] = high-low (chưa có đóng cửa trước, như TradingView); sau đó max(h-l, |h-c_trước|, |l-c_trước|). */
const trueRange = (h: number[], l: number[], c: number[]) => h.map((x, i) => (i === 0 ? x - l[i]! : Math.max(x - l[i]!, Math.abs(x - c[i - 1]!), Math.abs(l[i]! - c[i - 1]!))));
function rmaCore(tr: number[], n: number): Series {
  const out = nulls(tr.length);
  if (tr.length < n) return out;
  let prev = 0;
  for (let i = 0; i < n; i++) prev += tr[i]!;
  prev /= n; out[n - 1] = prev;
  for (let i = n; i < tr.length; i++) { prev = (prev * (n - 1) + tr[i]!) / n; out[i] = prev; }
  return out;
}
/** ATR Wilder (RMA): hạt giống = trung bình TR[0..n-1] tại chỉ số n-1 (ta.atr). TA-Lib hạt giống ở TR[1..n] nên khác ở đầu chuỗi, co về 0 theo (1-1/n)^k. */
export function atr(high: In, low: In, close: In, n = 14): Series {
  chk(n);
  return seg([high, low, close], 1, ([h, l, c]) => [rmaCore(trueRange(h!, l!, c!), n)])[0]!;
}

/** RSI theo Wilder: trung bình đầu = trung bình thường của n biến động đầu, sau đó (trước*(n-1)+hiện tại)/n.
 *  Quy ước biên: không lãi không lỗ (giá phẳng) -> 50; chỉ có lãi -> 100. */
export function rsi(values: In, n = 14): Series {
  chk(n);
  const toRsi = (ag: number, al: number) => (ag === 0 && al === 0 ? 50 : al === 0 ? 100 : 100 - 100 / (1 + ag / al));
  return seg([values], 1, ([v]) => {
    const out = nulls(v!.length);
    if (v!.length <= n) return [out];
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = v![i]! - v![i - 1]!; if (d > 0) g += d; else l -= d; }
    g /= n; l /= n;
    out[n] = toRsi(g, l);
    for (let i = n + 1; i < v!.length; i++) {
      const d = v![i]! - v![i - 1]!;
      g = (g * (n - 1) + (d > 0 ? d : 0)) / n;
      l = (l * (n - 1) + (d < 0 ? -d : 0)) / n;
      out[i] = toRsi(g, l);
    }
    return [out];
  })[0]!;
}

export interface MacdResult { macd: Series; signal: Series; hist: Series }
export function macd(values: In, fast = 12, slow = 26, signalN = 9): MacdResult {
  const f = ema(values, fast), s = ema(values, slow);
  const line: Series = values.map((_, i) => (f[i] != null && s[i] != null ? f[i]! - s[i]! : null));
  const signal = ema(line, signalN);
  const hist: Series = line.map((m, i) => (m != null && signal[i] != null ? m - signal[i]! : null));
  return { macd: line, signal, hist };
}

/** VWAP neo theo NGÀY UTC (VWAP phiên của TradingView với crypto 24/7): tổng(hlc3*volume)/tổng(volume) từ đầu ngày, reset 00:00 UTC.
 *  `time` là giây Unix. Tổng volume từ đầu ngày bằng 0 thì null. */
export function vwap(time: In, high: In, low: In, close: In, volume: In): Series {
  return seg([time, high, low, close, volume], 1, ([t, h, l, c, v]) => {
    const out = nulls(t!.length);
    let day = NaN, spv = 0, sv = 0;
    for (let i = 0; i < t!.length; i++) {
      const d = Math.floor(t![i]! / 86400);
      if (d !== day) { day = d; spv = 0; sv = 0; }
      spv += ((h![i]! + l![i]! + c![i]!) / 3) * v![i]!; sv += v![i]!;
      if (sv !== 0) out[i] = spv / sv;
    }
    return [out];
  })[0]!;
}

/** Parabolic SAR theo Wilder, CÙNG thuật toán TA-Lib ta_SAR.c (hướng đầu theo -DM tại nến 1, SAR đầu = đáy/đỉnh nến 0, kẹp SAR trong biên hai nến gần nhất).
 *  Nến 0 là null. Chưa kiểm với psar dựng sẵn của TradingView (có thể thiếu một bước kẹp của Wilder). */
export function psar(high: In, low: In, step = 0.02, inc = 0.02, max = 0.2): Series {
  return seg([high, low], 1, ([h, l]) => {
    const out = nulls(h!.length);
    if (h!.length < 2) return [out];
    const dm = l![0]! - l![1]!;
    let isLong = !(dm > 0 && h![1]! - h![0]! < dm), af = Math.min(step, max);
    let ep = isLong ? h![1]! : l![1]!, sar = isLong ? l![0]! : h![0]!, nl = l![1]!, nh = h![1]!;
    for (let t = 1; t < h!.length; t++) {
      const pl = nl, ph = nh; nl = l![t]!; nh = h![t]!;
      if (isLong) {
        if (nl <= sar) { isLong = false; sar = Math.max(ep, ph, nh); out[t] = sar; af = step; ep = nl; sar = Math.max(sar + af * (ep - sar), ph, nh); }
        else { out[t] = sar; if (nh > ep) { ep = nh; af = Math.min(af + inc, max); } sar = Math.min(sar + af * (ep - sar), pl, nl); }
      } else {
        if (nh >= sar) { isLong = true; sar = Math.min(ep, pl, nl); out[t] = sar; af = step; ep = nh; sar = Math.min(sar + af * (ep - sar), pl, nl); }
        else { out[t] = sar; if (nl < ep) { ep = nl; af = Math.min(af + inc, max); } sar = Math.max(sar + af * (ep - sar), ph, nh); }
      }
    }
    return [out];
  })[0]!;
}

/** Supertrend theo ta.supertrend của Pine: nguồn hl2, ATR = RMA, dải kẹp theo đóng cửa trước. Hướng theo Pine: -1 = TĂNG (đường là dải dưới), +1 = GIẢM. */
export function supertrend(high: In, low: In, close: In, n = 10, factor = 3): { line: Series; dir: Series } {
  chk(n);
  const [line, dir] = seg([high, low, close], 2, ([h, l, c]) => {
    const a = rmaCore(trueRange(h!, l!, c!), n), ln = nulls(h!.length), dr = nulls(h!.length);
    let pu: number | null = null, pl = 0, st = 0;
    for (let i = 0; i < h!.length; i++) {
      if (a[i] == null) continue;
      const mid = (h![i]! + l![i]!) / 2;
      let up = mid + factor * a[i]!, lo = mid - factor * a[i]!, d: number;
      if (pu !== null) { lo = lo > pl || c![i - 1]! < pl ? lo : pl; up = up < pu || c![i - 1]! > pu ? up : pu; }
      if (pu === null) d = 1; else if (st === pu) d = c![i]! > up ? -1 : 1; else d = c![i]! < lo ? 1 : -1;
      st = d === -1 ? lo : up; ln[i] = st; dr[i] = d; pu = up; pl = lo;
    }
    return [ln, dr];
  });
  return { line: line!, dir: dir! };
}

/** Stochastic: %K thô = 100*(C - thấp nhất k)/(cao nhất k - thấp nhất k) (ta.stoch); %K = SMA(smooth) của %K thô; %D = SMA(d) của %K.
 *  smooth=1 là Fast Stochastic. Cao nhất = thấp nhất (giá phẳng) thì %K thô null (TA-Lib trả 0, Pine trả na). */
export function stoch(high: In, low: In, close: In, k = 14, smooth = 3, d = 3): { k: Series; d: Series } {
  chk(k, smooth, d);
  const raw = seg([high, low, close], 1, ([h, l, c]) => {
    const out = nulls(h!.length);
    for (let i = k - 1; i < h!.length; i++) {
      let hh = -Infinity, ll = Infinity;
      for (let j = i - k + 1; j <= i; j++) { hh = Math.max(hh, h![j]!); ll = Math.min(ll, l![j]!); }
      if (hh !== ll) out[i] = (100 * (c![i]! - ll)) / (hh - ll);
    }
    return [out];
  })[0]!;
  const kl = sma(raw, smooth);
  return { k: kl, d: sma(kl, d) };
}

/** OBV = tổng dồn sign(C_t - C_{t-1}) * volume_t như ta.obv của Pine: nến 0 là null, nến 1 là +-volume_1 (TA-Lib bắt đầu ở volume_0: lệch hằng số). */
export function obv(close: In, volume: In): Series {
  return seg([close, volume], 1, ([c, v]) => {
    const out = nulls(c!.length);
    let acc = 0;
    for (let i = 1; i < c!.length; i++) { acc += c![i]! > c![i - 1]! ? v![i]! : c![i]! < c![i - 1]! ? -v![i]! : 0; out[i] = acc; }
    return [out];
  })[0]!;
}

/** CCI = (TP - SMA(TP,n)) / (0.015 * độ lệch tuyệt đối trung bình quanh SMA), TP = hlc3 (ta.cci, TA-Lib CCI). Độ lệch bằng 0 thì null. */
export function cci(high: In, low: In, close: In, n = 20): Series {
  chk(n);
  return seg([high, low, close], 1, ([h, l, c]) => {
    const tp = h!.map((x, i) => (x + l![i]! + c![i]!) / 3), m = smaCore(tp, n), out = nulls(tp.length);
    for (let i = n - 1; i < tp.length; i++) {
      let md = 0;
      for (let j = i - n + 1; j <= i; j++) md += Math.abs(tp[j]! - m[i]!);
      md /= n;
      if (md !== 0) out[i] = (tp[i]! - m[i]!) / (0.015 * md);
    }
    return [out];
  })[0]!;
}

export interface Bar { time: number; open: number; high: number; low: number; close: number; volume: number }
export function volumeSeries(bars: Bar[]) {
  return bars.map((b) => ({ time: b.time, value: b.volume, up: b.close >= b.open }));
}
