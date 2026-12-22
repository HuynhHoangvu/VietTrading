import type { components } from "../schema";
import sample from "./okx-sample.json";
export type S = components["schemas"];

/** Dữ liệu giả có kịch bản, chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Tiền và giá luôn là chuỗi thập phân.
 *  Mỗi mặt hàng có hai kỳ hạn (dated) cùng underlying; kỳ hạn xa có giá cao hơn một chút (contango cố định). */
interface Spec { u: string; name: string; grp: S["Instrument"]["grp"]; seed: number; dp: number; tick: string; cs: string; step: string; min: string; max: string; mr: string; fee: string; okx?: boolean; basis?: number; tenors: [string, string][] }
/** Giá gốc lấy từ ảnh chụp cố định của OKX (okx-sample.json, ngày ghi trong file). Không gọi OKX khi chạy; mọi dữ liệu mock hiện nhãn "Dữ liệu mẫu". */
const SAMPLE = new Map([...sample.crypto, ...sample.commodity].map((r) => [r.base, r]));
const spot = (base: string, fallback: number) => Number(SAMPLE.get(base)?.last ?? fallback);
const volUsdOf = (base: string) => SAMPLE.get(base)?.volUsd ?? 1_000_000;
const SPECS: Spec[] = [
  { u: "XAU-USD", name: "Vàng", grp: "metal", seed: spot("XAU", 3632.9), dp: 2, tick: "0.05", cs: "100", step: "0.01", min: "0.01", max: "50", mr: "0.01", fee: "3.00", tenors: [["26Z", "2026-12-28"], ["27H", "2027-03-29"]] },
  { u: "XAG-USD", name: "Bạc", grp: "metal", seed: spot("XAG", 42.25), dp: 3, tick: "0.005", cs: "5000", step: "0.01", min: "0.01", max: "50", mr: "0.01", fee: "3.00", tenors: [["26Z", "2026-12-28"], ["27H", "2027-03-29"]] },
  { u: "CL-USD", name: "Dầu thô WTI", grp: "energy", seed: spot("CL", 81.4), dp: 2, tick: "0.01", cs: "1000", step: "0.01", min: "0.01", max: "100", mr: "0.02", fee: "3.00", tenors: [["27F", "2027-01-20"], ["27G", "2027-02-18"]] },
  { u: "NG-USD", name: "Khí tự nhiên", grp: "energy", seed: spot("NG", 3.148), dp: 3, tick: "0.001", cs: "10000", step: "0.01", min: "0.01", max: "100", mr: "0.03", fee: "3.00", tenors: [["27F", "2027-01-27"], ["27G", "2027-02-24"]] },
  { u: "BTC-USD", name: "Bitcoin", grp: "crypto", seed: spot("BTC", 45174), dp: 1, tick: "0.1", cs: "1", step: "0.01", min: "0.01", max: "20", mr: "0.1", fee: "5.00", okx: true, basis: 0.0012, tenors: [["261225", "2026-12-25"], ["270326", "2027-03-26"]] },
  { u: "ETH-USD", name: "Ethereum", grp: "crypto", seed: spot("ETH", 1479.4), dp: 2, tick: "0.05", cs: "1", step: "0.01", min: "0.01", max: "200", mr: "0.1", fee: "3.00", okx: true, basis: 0.0012, tenors: [["261225", "2026-12-25"], ["270326", "2027-03-26"]] },
];
export type MockInstrument = S["Instrument"] & { seed: number; volUsd: number };
const decimalsOf = (t: string) => (t.split(".")[1] ?? "").length;
/** Altcoin: chỉ hợp đồng vĩnh cửu, 98 mã crypto doanh số cao nhất trong ảnh chụp (BTC, ETH đã có bản kỳ hạn ở trên, không lặp). */
const PERPS: MockInstrument[] = sample.crypto.filter((r) => r.base !== "BTC" && r.base !== "ETH").map((r, k) => ({
  id: 100 + k, symbol: `${r.base}-USD-PERP`, name: `${r.base} vĩnh cửu`, grp: "crypto", seed: Number(r.last), volUsd: r.volUsd, quote_currency: "USD", contract_size: r.ctVal, tick_size: r.tickSz, price_decimals: decimalsOf(r.tickSz),
  qty_step: r.lotSz, min_qty: r.minSz, max_qty: "100000", margin_rate: "0.05", maintenance_rate: "0.025", commission_per_lot: "0.50",
  price_source: "okx", is_simulated: false, underlying: `${r.base}-USD`, kind: "perpetual", expiry_date: null, trading_hours: null, status: "active",
}));
const DATED: MockInstrument[] = SPECS.flatMap((s, si) => s.tenors.map(([tag, exp], ti): MockInstrument => ({
  id: si * 2 + ti + 1, symbol: `${s.u}-${tag}`, name: `${s.name} kỳ hạn ${tag}`, grp: s.grp, seed: s.seed * (1 + (s.basis ?? 0.0045) * (s.basis ? ti + 1 : ti)), volUsd: volUsdOf(s.u.split("-")[0]!) / 2, quote_currency: "USD", contract_size: s.cs, tick_size: s.tick, price_decimals: s.dp,
  qty_step: s.step, min_qty: s.min, max_qty: s.max, margin_rate: s.mr, maintenance_rate: (Number(s.mr) / 2).toFixed(3), commission_per_lot: s.fee,
  price_source: s.okx ? "okx" : "sim", is_simulated: !s.okx, underlying: s.u, kind: "dated", expiry_date: exp,
  trading_hours: s.okx ? null : { tz: "UTC", sessions: "Chủ nhật 23:00 đến thứ Sáu 22:00" }, status: "active",
})));
export const INSTRUMENTS: MockInstrument[] = [...DATED, ...PERPS];
export const instrumentOf = (symbol: string) => INSTRUMENTS.find((i) => i.symbol === symbol);

// ---- giá: đường nền mượt theo thời gian + nhiễu cố định (một hàm cho nến và tick nên liền mạch) ----
function hash(n: number): number { let x = Math.imul(n | 0, 0x9e3779b1) ^ 0x85ebca6b; x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; return (x >>> 0) / 4294967296; }
const symHash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
export function basePrice(symbol: string, tSec: number): number {
  const i = instrumentOf(symbol); if (!i) return 100;
  const h = symHash(i.underlying ?? symbol);
  // biên độ nhỏ (tối đa khoảng 1,4%) để giá mẫu luôn sát giá chụp từ OKX
  const wave = 0.008 * Math.sin(tSec / (86400 * 4) + (h % 7)) + 0.004 * Math.sin(tSec / (3600 * 9) + (h % 5)) + 0.002 * Math.sin(tSec / 1700 + (h % 3));
  return i.seed * (1 + wave);
}
export const TF_SEC: Record<S["Timeframe"], number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };
const MAX_HISTORY = 4000;
const roundTick = (n: number, tick: number, dp: number) => (Math.round(n / tick) * tick).toFixed(dp);

/** Khối lượng một nến (hợp đồng) từ doanh số USD 24h của ảnh chụp mẫu, nhân nhiễu. */
function candleVolume(i: MockInstrument, step: number, price: number, noise: number, move: number): string {
  const perCandleUsd = (i.volUsd / 86400) * step, contracts = perCandleUsd / (price * Number(i.contract_size));
  const d = decimalsOf(i.qty_step ?? "0.01");
  return (contracts * (0.4 + noise * 1.2) * (1 + move * 100)).toFixed(Math.min(d, 4) || 0);
}
export function makeCandles(symbol: string, tf: S["Timeframe"], beforeSec: number | null, limit: number, nowMs = Date.now()): S["Candle"][] {
  const i = instrumentOf(symbol); if (!i) return [];
  const step = TF_SEC[tf], dp = i.price_decimals ?? 2, tick = Number(i.tick_size);
  const curBucket = Math.floor(nowMs / 1000 / step) * step; // nến đang chạy không trả về (chỉ nến đã đóng)
  const endExcl = Math.min(curBucket, beforeSec === null ? curBucket : Math.floor(beforeSec / step) * step);
  const oldest = curBucket - MAX_HISTORY * step;
  const out: S["Candle"][] = [];
  const hs = symHash(symbol);
  for (let t = endExcl - step; t >= oldest && out.length < limit; t -= step) {
    const open = basePrice(symbol, t), close = basePrice(symbol, t + step) * (1 + (hash(t + hs) - 0.5) * 0.006);
    const hi = Math.max(open, close) * (1 + hash(t * 3 + 1) * 0.0025), lo = Math.min(open, close) * (1 - hash(t * 7 + 2) * 0.0025);
    out.push({ time: t, open: roundTick(open, tick, dp), high: roundTick(hi, tick, dp), low: roundTick(lo, tick, dp), close: roundTick(close, tick, dp), volume: candleVolume(i, step, close, hash(t + 11), Math.abs(close - open) / open) });
  }
  return out.reverse();
}

// ---- giá trực tiếp: tick giả (Feed) và các hàm REST đọc cùng một nguồn ----
const live = new Map<string, number>();
export const livePrice = (symbol: string): number => live.get(symbol) ?? basePrice(symbol, Date.now() / 1000);
/** Bước đi ngẫu nhiên có kéo về đường nền (liền mạch với nến). */
export function stepLive(symbol: string): number {
  const i = instrumentOf(symbol); const tick = Number(i?.tick_size ?? 0.01);
  const cur = livePrice(symbol), base = basePrice(symbol, Date.now() / 1000);
  const next = cur + (base - cur) * 0.05 + (Math.random() - 0.5) * tick * 6;
  live.set(symbol, next); return next;
}
export const SCENARIO_KEY = "mock-scenario";
export const scenario = (): string => { try { return localStorage.getItem(SCENARIO_KEY) ?? "default"; } catch { return "default"; } };
export interface Quote { bid: string; ask: string; last: string; ts: number; stale: boolean }
export function quote(symbol: string): Quote {
  const i = instrumentOf(symbol)!; const dp = i.price_decimals ?? 2, tick = Number(i.tick_size);
  const mid = livePrice(symbol);
  return { bid: roundTick(mid - tick, tick, dp), ask: roundTick(mid + tick, tick, dp), last: roundTick(mid, tick, dp), ts: Date.now(), stale: scenario() === "stale" };
}

export function makeOrderBook(symbol: string, depth: number): S["OrderBook"] {
  const i = instrumentOf(symbol)!; const q = quote(symbol), tick = Number(i.tick_size), dp = i.price_decimals ?? 2, step = Number(i.qty_step);
  const bucket = Math.floor(Date.now() / 1500), h = symHash(symbol);
  const lv = (base: number, dir: 1 | -1, k: number) => ({ price: (base + dir * k * tick * 2).toFixed(dp), size: (step * (1 + Math.floor(hash(bucket * 131 + k * 17 + h + (dir > 0 ? 1 : 2)) * 400))).toFixed(Math.max(0, (i.qty_step!.split(".")[1] ?? "").length)) });
  return {
    symbol, source: i.price_source ?? "sim", simulated: !!i.is_simulated, ts: Date.now(), stale: q.stale,
    bids: Array.from({ length: depth }, (_, k) => lv(Number(q.bid), -1, k)), asks: Array.from({ length: depth }, (_, k) => lv(Number(q.ask), 1, k)),
  };
}
export function makeTrades(symbol: string, limit: number): S["TradeTape"] {
  const i = instrumentOf(symbol)!; const tick = Number(i.tick_size), dp = i.price_decimals ?? 2, h = symHash(symbol), mid = livePrice(symbol);
  const now = Date.now(), step = Number(i.qty_step), sdp = Math.max(0, (i.qty_step!.split(".")[1] ?? "").length);
  return {
    symbol, source: i.price_source ?? "sim", simulated: !!i.is_simulated,
    items: Array.from({ length: limit }, (_, k) => {
      const t = now - k * 4000 - Math.floor(hash(k + h) * 2500);
      return { time: t, price: roundTick(mid + (hash(k * 7 + h) - 0.5) * tick * 8, tick, dp), size: (step * (1 + Math.floor(hash(k * 11 + h) * 120))).toFixed(sdp), side: hash(k * 3 + h) > 0.5 ? "buy" : "sell" };
    }),
  };
}
