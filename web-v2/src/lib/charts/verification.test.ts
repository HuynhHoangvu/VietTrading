/* eslint-disable @typescript-eslint/no-explicit-any -- kết quả của thư viện bên thứ ba không có kiểu chung; chỉ dùng trong test */
/**
 * Đối chiếu ĐỘC LẬP từng chỉ báo trong CATALOG và sinh verification.generated.json (registry nhãn "đã kiểm chứng").
 * Nguồn: (1) Fraction tính từ định nghĩa (scripts/ref_indicators.py -> tests/fixtures/ohlcv/expected.json), (2) TA-Lib và `ta` của Python
 * (tests/fixtures/ohlcv/ref_libs.json), (3) technicalindicators và trading-signals của npm, chạy trực tiếp ở đây. Mọi nguồn dùng cùng 4 fixture.
 * Quy tắc: verified = có >= 2 nguồn đạt dung sai trên cả 4 fixture. Cập nhật file JSON: UPDATE_VERIFICATION=1 npx vitest run verification.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ATR as TiATR, BollingerBands as TiBB, CCI as TiCCI, EMA as TiEMA, MACD as TiMACD, OBV as TiOBV, PSAR as TiPSAR, RSI as TiRSI, SMA as TiSMA, Stochastic as TiStoch, VWAP as TiVWAP, WMA as TiWMA } from "technicalindicators";
import { ATR as TsATR, BollingerBands as TsBB, CCI as TsCCI, EMA as TsEMA, OBV as TsOBV, PSAR as TsPSAR, RSI as TsRSI, SMA as TsSMA, StochasticOscillator as TsStoch, SuperTrend as TsST, VWAP as TsVWAP, VWMA as TsVWMA, WMA as TsWMA } from "trading-signals";
import { CATALOG, computeIndicator, DEFAULT_PREFS, type IndConfig, type IndKind } from "./config";
import type { Bar, Series } from "./indicators";
import { VERIFICATION } from "./verified";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const FIXDIR = path.join(ROOT, "tests/fixtures/ohlcv");
const WEB = path.resolve(import.meta.dirname, "../../..");
const GENERATED = path.join(import.meta.dirname, "verification.generated.json");
const readJson = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const pkg = (name: string) => { const p = readJson(path.join(WEB, "node_modules", name, "package.json")); return { version: p.version as string, license: p.license as string }; };
const EXP = readJson(path.join(FIXDIR, "expected.json")).fixtures as Record<string, any>;
const LIBF = readJson(path.join(FIXDIR, "ref_libs.json"));
const LIB = LIBF.fixtures as Record<string, { talib: Record<string, (number | null)[]>; ta: Record<string, (number | null)[]> }>;
const NAMES = Object.keys(EXP);
const TOL = 1e-9;

type Fx = { name: string; t: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[]; bars: Bar[]; N: number };
const FX: Fx[] = NAMES.map((name) => {
  const e = EXP[name], n = (k: string) => (e[k] as string[]).map(Number);
  const o = n("open"), h = n("high"), l = n("low"), c = n("close"), v = n("volume_raw"), t = e.times as number[];
  return { name, t, o, h, l, c, v, N: c.length, bars: t.map((time, i) => ({ time, open: o[i]!, high: h[i]!, low: l[i]!, close: c[i]!, volume: v[i]! })) };
});
const frac = (f: Fx, key: string): Series => (EXP[f.name].indicators[key] as (string | null)[]).map((x) => (x === null ? null : Number(x)));
const clean = (a: readonly unknown[]): Series => a.map((x) => (typeof x === "number" && Number.isFinite(x) ? x : null));
/** Kết quả thư viện ngắn hơn nến (bỏ phần khởi động) thì căn theo nến CUỐI. */
const tail = (arr: readonly unknown[], len: number): Series => { const o: Series = new Array(len).fill(null); const off = len - arr.length; clean(arr).forEach((v, i) => { o[off + i] = v; }); return o; };
const mk = (kind: IndKind, params: Record<string, number> = CATALOG[kind].defaults): IndConfig => ({ id: kind, kind, params, color: "series-1", visible: true });
/** Đi qua computeIndicator (đúng đường mà giao diện dùng), lấy đường theo key. */
const ours = (f: Fx, kind: IndKind, params?: Record<string, number>) => Object.fromEntries(computeIndicator(mk(kind, params), f.bars).lines.map((l) => [l.key, l.values]));
const runTs = (ind: { add(x: any): any }, xs: unknown[], pick: (r: any) => number | null = (r) => r) => xs.map((x) => { const r = ind.add(x); return r == null ? null : pick(r); });
const hlcv = (f: Fx, i: number) => ({ open: f.o[i]!, high: f.h[i]!, low: f.l[i]!, close: f.c[i]!, volume: f.v[i]! });
/** Chạy `fn` riêng từng ngày UTC (VWAP neo theo ngày; thư viện không reset). */
function perDay(f: Fx, fn: (s: number, e: number) => (number | null)[]): Series {
  const out: Series = new Array(f.N).fill(null);
  for (let s = 0, i = 1; i <= f.N; i++) if (i === f.N || Math.floor(f.t[i]! / 86400) !== Math.floor(f.t[s]! / 86400)) { fn(s, i).forEach((v, k) => { out[s + k] = v; }); s = i; }
  return out;
}

interface Pair { got: Series; want: Series; skip?: number; abs?: boolean }
interface Src { source: string; version: string; license: string; type: "library" | "definition"; points: number; maxDev: number; tol: number; skip: number; nullMismatch: number }
interface Conv { source: string; note: string; maxDev: number; skip: number }
const REPORT: Record<string, { verified: boolean; sources: Src[]; conventions: Conv[]; note?: string }> = {};
for (const k of Object.keys(CATALOG)) REPORT[k] = { verified: false, sources: [], conventions: [] };

function measure(pairs: Pair[], tol: number) {
  let maxDev = 0, points = 0, nullMismatch = 0;
  for (const p of pairs) {
    expect(p.got.length).toBe(p.want.length);
    for (let i = p.skip ?? 0; i < p.want.length; i++) {
      const g = p.got[i], w = p.want[i];
      if ((g == null) !== (w == null)) { nullMismatch++; continue; }
      if (g == null || w == null) continue;
      points++;
      maxDev = Math.max(maxDev, p.abs ? Math.abs(g - w) : Math.abs(g - w) / Math.max(1, Math.abs(w)));
    }
  }
  return { points, maxDev, nullMismatch, skip: Math.max(0, ...pairs.map((p) => p.skip ?? 0)), tol };
}
const lib = (kind: IndKind, source: string, ver: { version: string; license: string }, pairs: Pair[], tol = TOL) => REPORT[kind]!.sources.push({ source, ...ver, type: "library", ...measure(pairs, tol) });
const def = (kind: IndKind, source: string, pairs: Pair[], tol = 1e-9) => REPORT[kind]!.sources.push({ source, version: "scripts/ref_indicators.py", license: "dự án", type: "definition", ...measure(pairs, tol) });
const conv = (kind: IndKind, source: string, note: string, pairs: Pair[]) => { const m = measure(pairs, 0); REPORT[kind]!.conventions.push({ source, note, maxDev: m.maxDev, skip: m.skip }); };
const TA = { version: LIBF.meta.talib as string, license: "BSD-2-Clause (TA-Lib C " + LIBF.meta.talib_c + ")" };
const PTA = { version: LIBF.meta.ta as string, license: "MIT" };
const TI = pkg("technicalindicators"), TS = pkg("trading-signals");
const T = (f: Fx, k: string) => LIB[f.name]!.talib[k]!;
const A = (f: Fx, k: string) => LIB[f.name]!.ta[k]!;
const each = (fn: (f: Fx) => Pair | Pair[]): Pair[] => FX.flatMap((f) => { const r = fn(f); return Array.isArray(r) ? r : [r]; });

// ---- SMA, EMA, WMA ----
for (const [kind, ps, tiCls, tsCls] of [["sma", [20, 50], TiSMA, TsSMA], ["ema", [12, 20, 26, 50], TiEMA, null], ["wma", [10, 20], TiWMA, TsWMA]] as const) {
  const pf = (p: number) => ({ period: p });
  def(kind, "Fraction (định nghĩa)", each((f) => ps.filter((p) => kind !== "wma" || p === 10).map((p) => ({ got: ours(f, kind, pf(p)).v!, want: frac(f, `${kind}${p}`) }))));
  if (kind !== "wma") lib(kind, `TA-Lib ${kind.toUpperCase()}`, TA, each((f) => ps.map((p) => ({ got: ours(f, kind, pf(p)).v!, want: clean(T(f, `${kind}${p}`)) }))));
  else lib(kind, "TA-Lib WMA", TA, each((f) => ({ got: ours(f, kind, pf(10)).v!, want: clean(T(f, "wma10")) })));
  lib(kind, `technicalindicators ${kind.toUpperCase()}`, TI, each((f) => ps.map((p) => ({ got: ours(f, kind, pf(p)).v!, want: tail(tiCls.calculate({ period: p, values: f.c }), f.N) }))));
  if (tsCls) lib(kind, `trading-signals ${kind.toUpperCase()}`, TS, each((f) => ps.map((p) => ({ got: ours(f, kind, pf(p)).v!, want: runTs(new tsCls(p), f.c) }))));
}
lib("wma", "ta (Python) WMAIndicator", PTA, each((f) => ({ got: ours(f, "wma", { period: 10 }).v!, want: clean(A(f, "wma10")) })));
conv("ema", "trading-signals EMA", "hạt giống là giá đầu (không phải SMA); lệch co dần theo (1-2/(n+1))^k, so từ nến 200 (10x chu kỳ 20)", each((f) => ({ got: ours(f, "ema", { period: 20 }).v!, want: runTs(new TsEMA(20), f.c), skip: 200 })));

// ---- Bollinger ----
{
  const g = (f: Fx) => ours(f, "bb", { period: 20, k: 2 });
  def("bb", "Fraction (độ lệch chuẩn tổng thể)", each((f) => [["mid", "bb_mid"], ["up", "bb_up"], ["lo", "bb_lo"]].map(([a, b]) => ({ got: g(f)[a!]!, want: frac(f, b!) }))));
  lib("bb", "TA-Lib BBANDS", TA, each((f) => [["mid", "bb_mid"], ["up", "bb_up"], ["lo", "bb_lo"]].map(([a, b]) => ({ got: g(f)[a!]!, want: clean(T(f, b!)) }))));
  lib("bb", "technicalindicators BollingerBands", TI, each((f) => { const r = TiBB.calculate({ period: 20, values: f.c, stdDev: 2 }); return [["mid", "middle"], ["up", "upper"], ["lo", "lower"]].map(([a, b]) => ({ got: g(f)[a!]!, want: tail(r.map((x: any) => x[b!]), f.N) })); }));
  lib("bb", "trading-signals BollingerBands", TS, each((f) => { const r = runTs(new TsBB(20, 2), f.c, (x) => x); return [["mid", "middle"], ["up", "upper"], ["lo", "lower"]].map(([a, b]) => ({ got: g(f)[a!]!, want: r.map((x: any) => (x ? x[b!] : null)) })); }));
}

// ---- RSI ----
{
  const g = (f: Fx) => ours(f, "rsi").v!;
  def("rsi", "Fraction (Wilder, hạt giống SMA)", each((f) => ({ got: g(f), want: frac(f, "rsi14") })));
  lib("rsi", "TA-Lib RSI", TA, each((f) => ({ got: g(f), want: clean(T(f, "rsi14")) })));
  lib("rsi", "trading-signals RSI", TS, each((f) => ({ got: g(f), want: runTs(new TsRSI(14), f.c) })));
  lib("rsi", "technicalindicators RSI (thư viện làm tròn 2 chữ số, so với ngưỡng 0.005)", TI, each((f) => ({ got: g(f), want: tail(TiRSI.calculate({ period: 14, values: f.c }), f.N), abs: true })), 0.005 + 1e-9);
}

// ---- MACD ----
{
  const g = (f: Fx) => ours(f, "macd");
  const keys = [["macd", "macd"], ["signal", "macd_signal"], ["hist", "macd_hist"]];
  def("macd", "Fraction (EMA hạt giống SMA)", each((f) => keys.map(([a, b]) => ({ got: g(f)[a!]!, want: frac(f, b!) }))));
  lib("macd", "TA-Lib EMA ghép (EMA12-EMA26, EMA9 của line)", TA, each((f) => keys.map(([a, b]) => ({ got: g(f)[a!]!, want: clean(T(f, b!)) }))));
  lib("macd", "technicalindicators MACD", TI, each((f) => { const r = TiMACD.calculate({ values: f.c, fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, SimpleMAOscillator: false, SimpleMASignal: false }); return [["macd", "MACD"], ["signal", "signal"], ["hist", "histogram"]].map(([a, b]) => ({ got: g(f)[a!]!, want: tail(r.map((x: any) => x[b!]), f.N) })); }));
  conv("macd", "TA-Lib MACD gốc", "EMA nhanh gieo ở nến 25 thay vì nến 11 nên lệch co dần; so từ nến 260 (10x chu kỳ chậm)", each((f) => [{ got: g(f).macd!, want: clean(T(f, "macd_native")), skip: 260 }]));
}

// ---- Volume ----
{
  const csv = (f: Fx) => fs.readFileSync(path.join(FIXDIR, `${f.name}.csv`), "utf8").trim().split("\n").slice(1).map((r) => r.split(",").map(Number));
  def("volume", "Fraction (expected.json: volume và volume*close)", each((f) => [{ got: ours(f, "volume", { mode: 0 }).v!, want: (EXP[f.name].indicators.volume as string[]).map(Number) }, { got: ours(f, "volume", { mode: 1 }).v!, want: frac(f, "volume_value") }]));
  def("volume", "CSV nến OKX gốc (đọc lại độc lập từ file)", each((f) => { const rows = csv(f); return [{ got: ours(f, "volume", { mode: 0 }).v!, want: rows.map((r) => r[5]!) }, { got: ours(f, "volume", { mode: 1 }).v!, want: rows.map((r) => r[5]! * r[4]!) }]; }));
}

// ---- VWMA, ATR, VWAP ----
def("vwma", "Fraction (tổng close*volume / tổng volume)", each((f) => ({ got: ours(f, "vwma").v!, want: frac(f, "vwma20") })));
lib("vwma", "trading-signals VWMA", TS, each((f) => ({ got: ours(f, "vwma").v!, want: runTs(new TsVWMA(20), f.bars.map((_, i) => hlcv(f, i))) })));
def("atr", "Fraction (RMA hạt giống SMA của TR[0..13])", each((f) => ({ got: ours(f, "atr").v!, want: frac(f, "atr14") })));
lib("atr", "TA-Lib ATR (thêm 1 nến giả để cùng hạt giống)", TA, each((f) => ({ got: ours(f, "atr").v!, want: clean(T(f, "atr14")) })));
lib("atr", "ta (Python) AverageTrueRange", PTA, each((f) => ({ got: ours(f, "atr").v!, want: clean(A(f, "atr14")) })));
lib("atr", "trading-signals ATR", TS, each((f) => ({ got: ours(f, "atr").v!, want: runTs(new TsATR(14), f.bars.map((_, i) => hlcv(f, i))) })));
conv("atr", "TA-Lib ATR gốc", "hạt giống TR[1..14] thay vì TR[0..13]; lệch co dần theo (13/14)^k; so từ nến 196 (14x chu kỳ)", each((f) => ({ got: ours(f, "atr").v!, want: clean(T(f, "atr14_native")), skip: 196 })));
conv("atr", "technicalindicators ATR", "cùng khác biệt hạt giống với TA-Lib gốc; so từ nến 196", each((f) => ({ got: ours(f, "atr").v!, want: tail(TiATR.calculate({ period: 14, high: f.h, low: f.l, close: f.c }), f.N), skip: 196 })));
def("vwap", "Fraction (hlc3, reset 00:00 UTC)", each((f) => ({ got: ours(f, "vwap").v!, want: frac(f, "vwap") })));
lib("vwap", "technicalindicators VWAP (chạy từng ngày UTC)", TI, each((f) => ({ got: ours(f, "vwap").v!, want: perDay(f, (s, e) => TiVWAP.calculate({ high: f.h.slice(s, e), low: f.l.slice(s, e), close: f.c.slice(s, e), volume: f.v.slice(s, e) })) })));
lib("vwap", "trading-signals VWAP (chạy từng ngày UTC)", TS, each((f) => ({ got: ours(f, "vwap").v!, want: perDay(f, (s, e) => { const w = new TsVWAP(); return f.bars.slice(s, e).map((_, k) => { const r = w.add(hlcv(f, s + k)); return r == null ? null : r; }); }) })));

// ---- SAR ----
{
  const g = (f: Fx) => ours(f, "sar").v!;
  def("sar", "Fraction (Wilder, quy tắc TA-Lib ta_SAR.c)", each((f) => ({ got: g(f), want: frac(f, "sar") })));
  lib("sar", "TA-Lib SAR", TA, each((f) => ({ got: g(f), want: clean(T(f, "sar")) })));
  const tiS = (f: Fx) => tail(TiPSAR.calculate({ high: f.h, low: f.l, step: 0.02, max: 0.2 }), f.N);
  const tsS = (f: Fx) => runTs(new TsPSAR({ accelerationStep: 0.02, accelerationMax: 0.2 }), f.bars.map((_, i) => ({ high: f.h[i]!, low: f.l[i]! })));
  lib("sar", "technicalindicators PSAR (từ nến 60; trước đó khác cách chọn hướng đầu)", TI, each((f) => ({ got: g(f), want: tiS(f), skip: 60 })));
  lib("sar", "trading-signals PSAR (từ nến 60; trước đó khác cách chọn hướng đầu)", TS, each((f) => ({ got: g(f), want: tsS(f), skip: 60 })));
  conv("sar", "technicalindicators và trading-signals PSAR, 60 nến đầu", "hướng ban đầu chọn khác TA-Lib nên khác nhau tới lần đảo chiều chung đầu tiên, sau đó trùng tuyệt đối", each((f) => ({ got: g(f), want: tiS(f), skip: 1 })));
}

// ---- Supertrend ----
{
  const lines = (f: Fx) => ours(f, "supertrend").v!;
  def("supertrend", "Fraction (công thức ta.supertrend của Pine)", each((f) => ({ got: lines(f), want: frac(f, "supertrend") })));
  lib("supertrend", "trading-signals SuperTrend", TS, each((f) => ({ got: lines(f), want: runTs(new TsST({ interval: 10, multiplier: 3 }), f.bars.map((_, i) => hlcv(f, i)), (r) => r.supertrend) })));
}

// ---- Stochastic ----
{
  const g = (f: Fx, smooth = 3) => ours(f, "stoch", { k: 14, smooth, d: 3 });
  def("stoch", "Fraction (ta.stoch + SMA)", each((f) => [{ got: g(f).k!, want: frac(f, "stoch_k") }, { got: g(f).d!, want: frac(f, "stoch_d") }]));
  lib("stoch", "TA-Lib STOCH (từ nến 17: TA-Lib căn %K theo %D)", TA, each((f) => [{ got: g(f).k!, want: clean(T(f, "stoch_k")), skip: 17 }, { got: g(f).d!, want: clean(T(f, "stoch_d")), skip: 17 }]));
  lib("stoch", "ta (Python) StochasticOscillator", PTA, each((f) => [{ got: g(f, 1).k!, want: clean(A(f, "stoch_raw")) }, { got: g(f, 3).k!, want: clean(A(f, "stoch_k")) }]));
  lib("stoch", "technicalindicators Stochastic", TI, each((f) => { const r = TiStoch.calculate({ high: f.h, low: f.l, close: f.c, period: 14, signalPeriod: 3 }); return [{ got: g(f, 1).k!, want: tail(r.map((x: any) => x.k), f.N) }, { got: g(f, 1).d!, want: tail(r.map((x: any) => x.d), f.N) }]; }));
  lib("stoch", "trading-signals StochasticOscillator (từ nến 17)", TS, each((f) => { const s = new TsStoch({ kPeriod: 14, kSlowingPeriod: 3, dPeriod: 3 }); const r = runTs(s, f.bars.map((_, i) => hlcv(f, i)), (x) => x); return [{ got: g(f).k!, want: r.map((x: any) => (x ? x.stochK : null)), skip: 17 }, { got: g(f).d!, want: r.map((x: any) => (x ? x.stochD : null)), skip: 17 }]; }));
}

// ---- OBV ----
{
  const g = (f: Fx) => ours(f, "obv").v!;
  def("obv", "Fraction (tổng dồn sign(đổi giá)*volume từ nến 1)", each((f) => ({ got: g(f), want: frac(f, "obv") })));
  lib("obv", "TA-Lib OBV (trừ volume nến 0: TA-Lib bắt đầu ở volume_0, Pine ở nến 1)", TA, each((f) => ({ got: g(f), want: clean(T(f, "obv")).map((x) => (x == null ? null : x - f.v[0]!)), skip: 1 })));
  lib("obv", "technicalindicators OBV", TI, each((f) => ({ got: g(f), want: tail(TiOBV.calculate({ close: f.c, volume: f.v }), f.N), skip: 1 })));
  lib("obv", "trading-signals OBV", TS, each((f) => ({ got: g(f), want: runTs(new TsOBV(2), f.bars.map((_, i) => hlcv(f, i))) })));
}

// ---- CCI ----
{
  const g = (f: Fx) => ours(f, "cci").v!;
  def("cci", "Fraction (hlc3, độ lệch tuyệt đối trung bình, hằng số 0.015)", each((f) => ({ got: g(f), want: frac(f, "cci20") })));
  lib("cci", "TA-Lib CCI", TA, each((f) => ({ got: g(f), want: clean(T(f, "cci20")) })));
  lib("cci", "ta (Python) CCIIndicator", PTA, each((f) => ({ got: g(f), want: clean(A(f, "cci20")) })));
  lib("cci", "technicalindicators CCI", TI, each((f) => ({ got: g(f), want: tail(TiCCI.calculate({ period: 20, high: f.h, low: f.l, close: f.c }), f.N) })));
  lib("cci", "trading-signals CCI", TS, each((f) => ({ got: g(f), want: runTs(new TsCCI(20), f.bars.map((_, i) => hlcv(f, i))) })));
}
REPORT.sr!.note = "Không có phép tính ở web-v2 (cần endpoint engine, ENGINE_PIVOT_AVAILABLE=false); engine Python có pivot nhưng mới đối chiếu một nguồn (Fraction), nên không gắn nhãn.";

// ---- quy tắc: verified = >= 2 nguồn, mọi nguồn đạt ----
const passes = (s: Src) => s.maxDev <= s.tol && s.nullMismatch === 0 && s.points > 100;
for (const e of Object.values(REPORT)) e.verified = e.sources.length >= 2 && e.sources.every(passes);

describe("đối chiếu độc lập: mọi nguồn đạt dung sai (1e-9 tương đối theo max(1,|x|))", () => {
  for (const [kind, e] of Object.entries(REPORT)) for (const s of e.sources) {
    it(`${kind}: ${s.source}`, () => {
      expect(s.nullMismatch, "vị trí null lệch nhau").toBe(0);
      expect(s.points).toBeGreaterThan(100);
      expect(s.maxDev).toBeLessThanOrEqual(s.tol);
    });
  }
});

describe("khác quy ước có giải thích: lệch co về 0 sau giai đoạn khởi động", () => {
  it("lệch sau khởi động đủ nhỏ, và trước đó THẬT SỰ khác (không phải trùng ngẫu nhiên)", () => {
    for (const [kind, e] of Object.entries(REPORT)) for (const c of e.conventions) {
      const bound = c.source.startsWith("technicalindicators ATR") || c.source.startsWith("TA-Lib ATR") ? 1e-5 : 1e-9;
      if (!c.source.startsWith("technicalindicators và")) expect(c.maxDev, `${kind} ${c.source}`).toBeLessThan(bound);
      else expect(c.maxDev, `${kind} ${c.source}: phải có khác biệt thật ở 60 nến đầu`).toBeGreaterThan(1e-6);
    }
  });
});

describe("bộ so đủ nhạy", () => {
  it("lệch một nến hoặc sai một hằng số nhỏ thì vượt dung sai, nguồn lỗi làm mất nhãn", () => {
    const f = FX[0]!, want = frac(f, "sma20"), good = ours(f, "sma").v!;
    expect(measure([{ got: good, want }], TOL).maxDev).toBeLessThanOrEqual(TOL);
    expect(measure([{ got: [null, ...good.slice(0, -1)], want }], TOL).maxDev).toBeGreaterThan(1e-6);
    expect(measure([{ got: good.map((x) => (x == null ? x : x + 1)), want }], TOL).maxDev).toBeGreaterThan(TOL);
    expect(measure([{ got: good.map((x, i) => (i === 100 ? null : x)), want }], TOL).nullMismatch).toBe(1);
  });
});

describe("registry nhãn kiểm chứng", () => {
  it("mọi chỉ báo trong CATALOG có mục trong báo cáo; verified khớp quy tắc >= 2 nguồn đạt", () => {
    expect(Object.keys(REPORT).sort()).toEqual(Object.keys(CATALOG).sort());
    for (const [k, e] of Object.entries(REPORT)) expect(e.verified, k).toBe(e.sources.length >= 2);
  });
  it("sr không có phép tính ở web nên không được gắn nhãn", () => { expect(REPORT.sr!.verified).toBe(false); expect(REPORT.sr!.sources).toEqual([]); });
  it("verification.generated.json khớp kết quả vừa đo (nguồn, loại, dung sai, nhãn); lệch thì chạy lại với UPDATE_VERIFICATION=1", () => {
    const shape = (r: typeof REPORT) => Object.fromEntries(Object.entries(r).map(([k, e]) => [k, { verified: e.verified, sources: e.sources.map((s) => [s.source, s.version, s.type, s.tol]) }]));
    expect(shape(VERIFICATION as unknown as typeof REPORT)).toEqual(shape(REPORT));
  });
  it("CATALOG[kind].verified đúng bằng registry và mặc định đang bật đều là chỉ báo đã kiểm chứng", () => {
    for (const k of Object.keys(CATALOG) as IndKind[]) expect(CATALOG[k].verified, k).toBe(REPORT[k]!.verified);
    for (const i of DEFAULT_PREFS().indicators) expect(REPORT[i.kind]!.verified, i.kind).toBe(true);
  });
});

afterAll(() => {
  if (process.env.UPDATE_VERIFICATION !== "1") return;
  const round = (x: number) => Number(x.toPrecision(3));
  const indicators = Object.fromEntries(Object.entries(REPORT).map(([k, e]) => [k, { verified: e.verified, sources: e.sources.map(({ nullMismatch: _n, ...s }) => ({ ...s, maxDev: round(s.maxDev) })), conventions: e.conventions.map((c) => ({ ...c, maxDev: round(c.maxDev) })), ...(e.note ? { note: e.note } : {}) }]));
  fs.writeFileSync(GENERATED, JSON.stringify({ about: "Sinh bởi verification.test.ts (UPDATE_VERIFICATION=1). Không sửa tay: test so lại với số đo thật.", fixtures: NAMES, indicators }, null, 1) + "\n");
});
