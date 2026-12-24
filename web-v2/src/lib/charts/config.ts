import { atr, bollinger, cci, ema, macd, obv, psar, rsi, sma, stoch, supertrend, vwap, vwma, wma, type Bar, type Series } from "./indicators";
import { isVerified } from "./verified";
import { tr } from "@/i18n/runtime";

/** Cấu hình bảng chỉ báo (P1 của docs/DAC_TA_BIEU_DO.md). Phần tính toán ở đây là hàm thuần để test được. */
export type IndKind = "sma" | "ema" | "wma" | "vwma" | "bb" | "vwap" | "sar" | "supertrend" | "volume" | "rsi" | "macd" | "atr" | "stoch" | "obv" | "cci" | "sr";
export interface IndConfig { id: string; kind: IndKind; params: Record<string, number>; color: string; visible: boolean }
export interface ChartPrefs { indicators: IndConfig[]; collapsed: Record<string, boolean>; maximized: string | null }

/** Hỗ trợ/kháng cự theo pivot có xác nhận đến từ engine Python (gói T2). Hợp đồng chưa có endpoint nên mục này bị ẩn. */
export const ENGINE_PIVOT_AVAILABLE = false;

interface Def { label: string; overlay: boolean; defaults: Record<string, number>; color: string; /** true khi và chỉ khi có đối chiếu độc lập đạt (verified.ts sinh từ verification.test.ts); KHÔNG gán tay. */ verified: boolean; available: boolean;
  fields: { key: string; label: string; min: number; max: number; step: number; int?: boolean; options?: [number, string][] }[] }
/** Chỉ báo được hiện cho người dùng: phải có phép tính VÀ đã đối chiếu độc lập đạt (verified.ts). */
export const isListed = (kind: IndKind) => CATALOG[kind].available && CATALOG[kind].verified;
export const CATALOG: Record<IndKind, Def> = {
  sma: { label: "SMA", overlay: true, defaults: { period: 20 }, color: "series-3", verified: isVerified("sma"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.period"); }, min: 2, max: 400, step: 1, int: true }] },
  ema: { label: "EMA", overlay: true, defaults: { period: 20 }, color: "series-1", verified: isVerified("ema"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.period"); }, min: 2, max: 400, step: 1, int: true }] },
  wma: { label: "WMA", overlay: true, defaults: { period: 20 }, color: "series-4", verified: isVerified("wma"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.period"); }, min: 2, max: 400, step: 1, int: true }] },
  vwma: { label: "VWMA", overlay: true, defaults: { period: 20 }, color: "series-6", verified: isVerified("vwma"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.period"); }, min: 2, max: 400, step: 1, int: true }] },
  vwap: { get label() { return tr("ui.charts.def.vwap"); }, overlay: true, defaults: {}, color: "series-2", verified: isVerified("vwap"), available: true, fields: [] },
  sar: { label: "Parabolic SAR", overlay: true, defaults: { step: 0.02, inc: 0.02, max: 0.2 }, color: "series-5", verified: isVerified("sar"), available: true, fields: [{ key: "step", get label() { return tr("ui.charts.field.sarStep"); }, min: 0.001, max: 0.5, step: 0.001 }, { key: "inc", get label() { return tr("ui.charts.field.sarInc"); }, min: 0.001, max: 0.5, step: 0.001 }, { key: "max", get label() { return tr("ui.charts.field.sarMax"); }, min: 0.01, max: 1, step: 0.01 }] },
  supertrend: { label: "Supertrend", overlay: true, defaults: { period: 10, factor: 3 }, color: "series-3", verified: isVerified("supertrend"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.atrPeriod"); }, min: 2, max: 200, step: 1, int: true }, { key: "factor", get label() { return tr("ui.charts.field.factor"); }, min: 0.5, max: 10, step: 0.1 }] },
  atr: { label: "ATR", overlay: false, defaults: { period: 14 }, color: "series-4", verified: isVerified("atr"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.period"); }, min: 2, max: 200, step: 1, int: true }] },
  stoch: { label: "Stochastic", overlay: false, defaults: { k: 14, smooth: 3, d: 3 }, color: "series-6", verified: isVerified("stoch"), available: true, fields: [{ key: "k", get label() { return tr("ui.charts.field.kPeriod"); }, min: 2, max: 200, step: 1, int: true }, { key: "smooth", get label() { return tr("ui.charts.field.smooth"); }, min: 1, max: 50, step: 1, int: true }, { key: "d", get label() { return tr("ui.charts.field.dPeriod"); }, min: 1, max: 50, step: 1, int: true }] },
  obv: { label: "OBV", overlay: false, defaults: {}, color: "series-2", verified: isVerified("obv"), available: true, fields: [] },
  cci: { label: "CCI", overlay: false, defaults: { period: 20 }, color: "series-1", verified: isVerified("cci"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.period"); }, min: 2, max: 200, step: 1, int: true }] },
  bb: { label: "Bollinger", overlay: true, defaults: { period: 20, k: 2 }, color: "series-7", verified: isVerified("bb"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.period"); }, min: 2, max: 400, step: 1, int: true }, { key: "k", get label() { return tr("ui.charts.field.dev"); }, min: 0.5, max: 5, step: 0.1 }] },
  sr: { get label() { return tr("ui.charts.def.sr"); }, overlay: true, defaults: { strength: 10 }, color: "series-5", verified: isVerified("sr"), available: ENGINE_PIVOT_AVAILABLE, fields: [{ key: "strength", get label() { return tr("ui.charts.field.strength"); }, min: 2, max: 50, step: 1, int: true }] },
  volume: { label: "Volume", overlay: false, defaults: { mode: 0 }, color: "series-8", verified: isVerified("volume"), available: true, fields: [{ key: "mode", get label() { return tr("ui.charts.field.mode"); }, min: 0, max: 1, step: 1, int: true, get options(): [number, string][] { return [[0, tr("ui.charts.field.modeContracts")], [1, tr("ui.charts.field.modeValue")]]; } }] },
  rsi: { label: "RSI", overlay: false, defaults: { period: 14 }, color: "series-5", verified: isVerified("rsi"), available: true, fields: [{ key: "period", get label() { return tr("ui.charts.field.period"); }, min: 2, max: 100, step: 1, int: true }] },
  macd: { label: "MACD", overlay: false, defaults: { fast: 12, slow: 26, signal: 9 }, color: "series-7", verified: isVerified("macd"), available: true, fields: [{ key: "fast", get label() { return tr("ui.charts.field.fast"); }, min: 2, max: 100, step: 1, int: true }, { key: "slow", get label() { return tr("ui.charts.field.slow"); }, min: 3, max: 200, step: 1, int: true }, { key: "signal", get label() { return tr("ui.charts.field.signal"); }, min: 2, max: 100, step: 1, int: true }] },
};
/** Màu chỉ báo là TÊN token (--series-N trong tokens.*.css), không lưu mã màu. */
export const PALETTE = ["series-1", "series-2", "series-3", "series-4", "series-5", "series-6", "series-7", "series-8"] as const;
export const isOverlay = (k: IndKind) => CATALOG[k].overlay;

/** Nhãn ngắn của một chỉ báo, ví dụ EMA(20), MACD(12,26,9). */
export function indLabel(c: IndConfig): string {
  const p = c.params;
  switch (c.kind) {
    case "bb": return `BOLL(${p.period},${p.k})`;
    case "macd": return `MACD(${p.fast},${p.slow},${p.signal})`;
    case "volume": return p.mode === 1 ? tr("ui.charts.indLabel.volumeValue") : tr("ui.charts.indLabel.volumeContracts");
    case "sr": return `S/R(${p.strength})`;
    case "vwap": return "VWAP";
    case "obv": return "OBV";
    case "sar": return `SAR(${p.step},${p.inc},${p.max})`;
    case "supertrend": return `ST(${p.period},${p.factor})`;
    case "stoch": return `STOCH(${p.k},${p.smooth},${p.d})`;
    default: return `${CATALOG[c.kind].label}(${p.period})`;
  }
}

/** Kiểm tra tham số theo ràng buộc của từng chỉ báo; trả lỗi thân thiện hoặc null. */
export function validateParams(kind: IndKind, p: Record<string, number>): string | null {
  for (const f of CATALOG[kind].fields) {
    const v = p[f.key];
    if (typeof v !== "number" || !Number.isFinite(v)) return tr("ui.charts.validate.number", { label: f.label });
    if (f.int && !Number.isInteger(v)) return tr("ui.charts.validate.int", { label: f.label });
    if (v < f.min || v > f.max) return tr("ui.charts.validate.range", { label: f.label, min: f.min, max: f.max });
  }
  if (kind === "macd" && p.fast! >= p.slow!) return tr("ui.charts.validate.macd");
  if (kind === "sar" && p.step! > p.max!) return tr("ui.charts.validate.sar");
  return null;
}

let seq = 0;
export const newIndicator = (kind: IndKind, over: Partial<IndConfig> = {}): IndConfig => ({ id: `${kind}-${Date.now().toString(36)}-${seq++}`, kind, params: { ...CATALOG[kind].defaults }, color: CATALOG[kind].color, visible: true, ...over });
export const DEFAULT_PREFS = (): ChartPrefs => ({
  indicators: [
    { id: "ema-20", kind: "ema", params: { period: 20 }, color: "series-1", visible: true },
    { id: "ema-50", kind: "ema", params: { period: 50 }, color: "series-2", visible: true },
    { id: "volume-1", kind: "volume", params: { mode: 0 }, color: "series-8", visible: true },
    { id: "rsi-14", kind: "rsi", params: { period: 14 }, color: "series-5", visible: false },
    { id: "macd-1", kind: "macd", params: { fast: 12, slow: 26, signal: 9 }, color: "series-7", visible: false },
  ],
  collapsed: {}, maximized: null,
});

/** Đọc từ localStorage và làm sạch: dữ liệu hỏng, chỉ báo lạ, tham số sai thì bỏ hoặc về mặc định (không bao giờ ném). */
export function sanitizePrefs(raw: unknown): ChartPrefs {
  const d = DEFAULT_PREFS();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Partial<ChartPrefs>;
  if (!Array.isArray(r.indicators)) return d;
  const seen = new Set<string>(), out: IndConfig[] = [];
  for (const x of r.indicators as Partial<IndConfig>[]) {
    if (!x || typeof x.id !== "string" || seen.has(x.id) || !x.kind || !(x.kind in CATALOG) || !isListed(x.kind)) continue;
    const params = { ...CATALOG[x.kind].defaults, ...(x.params && typeof x.params === "object" ? x.params : {}) };
    if (validateParams(x.kind, params)) continue;
    seen.add(x.id);
    out.push({ id: x.id, kind: x.kind, params, color: typeof x.color === "string" && (PALETTE as readonly string[]).includes(x.color) ? x.color : CATALOG[x.kind].color, visible: x.visible !== false });
  }
  const ids = new Set(out.map((i) => i.id));
  return { indicators: out, collapsed: Object.fromEntries(Object.entries(r.collapsed ?? {}).filter(([k, v]) => ids.has(k) && v === true)), maximized: typeof r.maximized === "string" && ids.has(r.maximized) ? r.maximized : null };
}
/** Lưu theo người dùng trên MỘT trình duyệt (localStorage): không đồng bộ giữa máy. Giới hạn đã ghi trong README. */
export const prefsKey = (userId: number | undefined) => `chart-prefs:v1:${userId ?? "anon"}`;
export function loadPrefs(userId: number | undefined): ChartPrefs { try { return sanitizePrefs(JSON.parse(localStorage.getItem(prefsKey(userId)) ?? "null")); } catch { return DEFAULT_PREFS(); } }
export function savePrefs(userId: number | undefined, p: ChartPrefs): void { try { localStorage.setItem(prefsKey(userId), JSON.stringify(p)); } catch { /* đầy bộ nhớ hoặc chế độ riêng tư */ } }

export interface Line { key: string; label: string; color: string; alpha?: string; values: Series; kind?: "line" | "hist" }
export interface Computed { cfg: IndConfig; label: string; lines: Line[] }
const closes = (b: Bar[]) => b.map((x) => x.close);

/** Tính một chỉ báo trên dãy nến (giá đóng cửa; nến đang chạy tính như nến hiện có, chưa phải nến đã đóng). */
export function computeIndicator(c: IndConfig, bars: Bar[]): Computed {
  const p = c.params, cl = closes(bars), label = indLabel(c);
  switch (c.kind) {
    case "sma": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: sma(cl, p.period!) }] };
    case "ema": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: ema(cl, p.period!) }] };
    case "bb": { const b = bollinger(cl, p.period!, p.k!); return { cfg: c, label, lines: [{ key: "up", label: tr("ui.charts.line.upper"), color: c.color, values: b.upper }, { key: "mid", label: tr("ui.charts.line.mid"), color: c.color, alpha: "99", values: b.mid }, { key: "lo", label: tr("ui.charts.line.lower"), color: c.color, values: b.lower }] }; }
    case "wma": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: wma(cl, p.period!) }] };
    case "vwma": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: vwma(cl, bars.map((b) => b.volume), p.period!) }] };
    case "vwap": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: vwap(bars.map((b) => b.time), bars.map((b) => b.high), bars.map((b) => b.low), cl, bars.map((b) => b.volume)) }] };
    case "sar": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: psar(bars.map((b) => b.high), bars.map((b) => b.low), p.step!, p.inc!, p.max!) }] };
    case "supertrend": { const s = supertrend(bars.map((b) => b.high), bars.map((b) => b.low), cl, p.period!, p.factor!); return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: s.line }] }; }
    case "atr": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: atr(bars.map((b) => b.high), bars.map((b) => b.low), cl, p.period!) }] };
    case "stoch": { const s = stoch(bars.map((b) => b.high), bars.map((b) => b.low), cl, p.k!, p.smooth!, p.d!); return { cfg: c, label, lines: [{ key: "k", label: "%K", color: c.color, values: s.k }, { key: "d", label: "%D", color: "series-3", values: s.d }] }; }
    case "obv": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: obv(cl, bars.map((b) => b.volume)) }] };
    case "cci": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: cci(bars.map((b) => b.high), bars.map((b) => b.low), cl, p.period!) }] };
    case "volume": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, kind: "hist", values: bars.map((b) => (p.mode === 1 ? b.volume * b.close : b.volume)) }] };
    case "rsi": return { cfg: c, label, lines: [{ key: "v", label, color: c.color, values: rsi(cl, p.period!) }] };
    case "macd": { const m = macd(cl, p.fast!, p.slow!, p.signal!); return { cfg: c, label, lines: [{ key: "hist", label: "Hist", color: c.color, kind: "hist", values: m.hist }, { key: "macd", label: "MACD", color: c.color, values: m.macd }, { key: "signal", label: tr("ui.charts.field.signal"), color: "series-3", values: m.signal }] }; }
    default: return { cfg: c, label, lines: [] };
  }
}

/** Đổi chỗ chỉ báo với chỉ báo kề cùng loại (phủ lên giá, hoặc ngăn riêng). Chỉ báo đang ẩn không có ngăn nên bị bỏ qua. */
export function moveIndicator(p: ChartPrefs, id: string, dir: -1 | 1): ChartPrefs {
  const i = p.indicators.findIndex((x) => x.id === id); if (i < 0) return p;
  const me = p.indicators[i]!, same = (x: IndConfig) => x.visible && isOverlay(x.kind) === isOverlay(me.kind);
  let j = i + dir; while (j >= 0 && j < p.indicators.length && !same(p.indicators[j]!)) j += dir;
  if (j < 0 || j >= p.indicators.length) return p;
  const a = p.indicators.slice(); [a[i], a[j]] = [a[j]!, a[i]!];
  return { ...p, indicators: a };
}
export function removeIndicator(p: ChartPrefs, id: string): ChartPrefs {
  const { [id]: _c, ...collapsed } = p.collapsed;
  return { indicators: p.indicators.filter((x) => x.id !== id), collapsed, maximized: p.maximized === id ? null : p.maximized };
}
export const patchIndicator = (p: ChartPrefs, id: string, patch: Partial<IndConfig>): ChartPrefs => ({ ...p, indicators: p.indicators.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
export const toggleCollapsed = (p: ChartPrefs, id: string): ChartPrefs => ({ ...p, collapsed: { ...p.collapsed, [id]: !p.collapsed[id] } });
export const toggleMaximized = (p: ChartPrefs, id: string): ChartPrefs => ({ ...p, maximized: p.maximized === id ? null : id });
