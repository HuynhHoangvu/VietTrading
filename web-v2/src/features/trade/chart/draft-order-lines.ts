import type { TicketFill } from "@/features/analysis";
import { snapTick } from "./drawings/position";
import type { OrderSketch } from "./drawings/types";
import { tr } from "@/i18n/runtime";

export type Side = "buy" | "sell";
export type DraftKind = "entry" | "sl" | "tp";
/** Lệnh nháp đang gõ ở phiếu lệnh. `ref` = giá tham chiếu của lệnh thị trường (khi không có giá giới hạn). */
export interface DraftOrder { type: "limit" | "market"; price: string; sl: string; tp: string; side: Side | null; ref: string }
export interface DraftEdit { price?: string; sl?: string; tp?: string }
/** Quy tắc của hợp đồng: bước giá, dải giá (price_band_min/max) và giá mua/bán hiện tại cho quy tắc phía lệnh chờ. */
export interface OrderRules { tick: number; band: { min: number; max: number } | null; bid?: number; ask?: number }
/** Cầu nối hai chiều giữa phiếu lệnh (qua terminal) và biểu đồ. */
export interface ChartOrderLink {
  draft: DraftOrder | null;
  rules: OrderRules;
  onEdit(edit: DraftEdit): void;
  onPlace(fill: TicketFill): void;
}

const num = (s: string): number | null => { const n = s.trim() === "" ? NaN : Number(s); return Number.isFinite(n) && n > 0 ? n : null; };
const decimalsOf = (tick: number) => { const s = String(tick); const e = /e-(\d+)$/.exec(s); return e ? Number(e[1]) : (s.split(".")[1]?.length ?? 0); };
export const fmtPrice = (n: number, tick: number) => n.toFixed(Math.min(12, decimalsOf(tick)));

/** Phía lệnh suy ra từ vị trí SL/TP so với giá vào; null khi chưa đủ thông tin hoặc mâu thuẫn. */
export function inferSide(entry: number | null, sl: number | null, tp: number | null): Side | null {
  if (entry === null) return null;
  const votes = new Set<Side>();
  if (sl !== null && sl !== entry) votes.add(sl < entry ? "buy" : "sell");
  if (tp !== null && tp !== entry) votes.add(tp > entry ? "buy" : "sell");
  return votes.size === 1 ? [...votes][0]! : null;
}
export const sideOfDraft = (price: string, sl: string, tp: string, type: "limit" | "market", ref: string, hint: Side | null): Side | null =>
  inferSide(num(type === "limit" ? price : ref), num(sl), num(tp)) ?? hint;

const entryRef = (d: DraftOrder) => num(d.type === "limit" ? d.price : d.ref);
/** Các đường cần vẽ: Vào (chỉ lệnh giới hạn), Cắt lỗ, Chốt lời. Ô trống hoặc không hợp lệ thì không có đường. */
export function draftLines(d: DraftOrder | null): { kind: DraftKind; price: number }[] {
  if (!d) return [];
  const out: { kind: DraftKind; price: number }[] = [];
  const entry = d.type === "limit" ? num(d.price) : null, sl = num(d.sl), tp = num(d.tp);
  if (entry !== null) out.push({ kind: "entry", price: entry });
  if (sl !== null) out.push({ kind: "sl", price: sl });
  if (tp !== null) out.push({ kind: "tp", price: tp });
  return out;
}

/**
 * Giá sau khi kéo một đường: làm tròn theo tick rồi kẹp trong rào.
 * Vào: trong dải giá; lệnh mua giới hạn thấp hơn ask, lệnh bán giới hạn cao hơn bid; giữa SL và TP. SL/TP: đúng phía giá vào.
 * Trả null khi không còn giá nào hợp lệ.
 */
export function clampDraft(kind: DraftKind, raw: number, d: DraftOrder, r: OrderRules): number | null {
  const { tick, band } = r, ref = entryRef(d), sl = num(d.sl), tp = num(d.tp), buy = d.side === "buy", sell = d.side === "sell";
  let lo = tick, hi = Infinity;
  if (kind === "entry") {
    if (band) { lo = Math.max(lo, band.min); hi = Math.min(hi, band.max); }
    if (buy) { if (r.ask !== undefined) hi = Math.min(hi, r.ask - tick); if (sl !== null) lo = Math.max(lo, sl + tick); if (tp !== null) hi = Math.min(hi, tp - tick); }
    if (sell) { if (r.bid !== undefined) lo = Math.max(lo, r.bid + tick); if (sl !== null) hi = Math.min(hi, sl - tick); if (tp !== null) lo = Math.max(lo, tp + tick); }
  } else if (ref !== null) {
    if (kind === "sl") { if (buy) hi = ref - tick; if (sell) lo = ref + tick; }
    else { if (buy) lo = ref + tick; if (sell) hi = ref - tick; }
  }
  lo = Math.ceil(lo / tick - 1e-9) * tick; hi = Math.floor(hi / tick + 1e-9) * tick;
  if (lo > hi + tick / 1e6) return null;
  return snapTick(Math.min(Math.max(snapTick(raw, tick), lo), hi), tick);
}

export type OrderCheck = { ok: true } | { ok: false; code: "invalid_price_side" | "invalid_price_band"; message: string };
/** Kiểm giá vào, SL, TP của một lệnh giới hạn theo cùng quy tắc với phiếu lệnh và máy chủ. */
export function checkOrder(o: Pick<OrderSketch, "side" | "price" | "sl" | "tp">, r: OrderRules): OrderCheck {
  const f = (n: number) => fmtPrice(n, r.tick), buy = o.side === "buy";
  if (r.band && (o.price < r.band.min || o.price > r.band.max)) return { ok: false, code: "invalid_price_band", message: tr("ui.trade.chart.draftOrderLines.giaVaoNamNgoai", { p1: f(o.price), p2: f(r.band.min), p3: f(r.band.max) }) };
  if (buy && r.ask !== undefined && o.price >= r.ask) return { ok: false, code: "invalid_price_side", message: tr("ui.trade.chart.draftOrderLines.lenhMuaGioiHan", { p1: f(r.ask) }) };
  if (!buy && r.bid !== undefined && o.price <= r.bid) return { ok: false, code: "invalid_price_side", message: tr("ui.trade.chart.draftOrderLines.lenhBanGioiHan", { p1: f(r.bid) }) };
  if (buy ? !(o.sl < o.price && o.price < o.tp) : !(o.tp < o.price && o.price < o.sl)) return { ok: false, code: "invalid_price_side", message: buy ? tr("ui.trade.chart.draftOrderLines.lenhMuaCanCat") : tr("ui.trade.chart.draftOrderLines.lenhBanCanCat") };
  return { ok: true };
}

/** Hình vị thế thành giá trị điền phiếu lệnh (chuỗi theo bước giá). Không có khối lượng. */
export const sketchToFill = (o: OrderSketch, tick: number): TicketFill =>
  ({ side: o.side, type: "limit", price: fmtPrice(o.price, tick), sl: fmtPrice(o.sl, tick), tp: fmtPrice(o.tp, tick) });
