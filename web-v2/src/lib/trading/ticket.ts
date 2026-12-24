import type { components } from "@/lib/api/schema";
import { Decimal, dec, isMultipleOf } from "@/lib/money";
import { can, denyReason, type RoleLike } from "@/lib/permissions";
import { previewOrder, type Preview, type Side } from "./preview";
import type { DataState } from "@/lib/feed/hooks";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];
type Summary = components["schemas"]["AccountSummary"];
type Account = components["schemas"]["TradingAccount"];
export type OrderType = "market" | "limit";
export interface TicketInput { side: Side; type: OrderType; qty: string; price: string; sl: string; tp: string }
export interface Q { bid: string; ask: string; last: string }
export interface TicketCtx { instrument?: Instrument; summary?: Summary; quote?: Q; data: DataState; role?: RoleLike; account?: Account; account_loading?: boolean }
export interface TicketState {
  canSubmit: boolean;
  /** Lý do nút xác nhận đang bị vô hiệu (hiện cạnh nút). */
  reasons: string[];
  fieldErrors: Partial<Record<"qty" | "price" | "sl" | "tp", string>>;
  warnings: string[];
  preview: Preview;
  ref: Decimal | null;
}

/** Dải giá cho phép quanh giá đánh dấu (ước tính phía giao diện; máy chủ là bên quyết định, mã invalid_price_band). */
export const PRICE_BAND_PCT = 5;

/** Giá đánh dấu = trung bình bid/ask (hợp đồng chưa có trường giá đánh dấu riêng). */
export function markOf(q?: Q): Decimal | null {
  const b = dec(q?.bid), a = dec(q?.ask);
  if (b && a) return b.plus(a).div(2);
  return dec(q?.last);
}
/** Giá vào lệnh tham chiếu: thị trường mua theo ask, bán theo bid (giống máy chủ); lệnh chờ theo giá nhập. */
export function refPrice(side: Side, type: OrderType, priceStr: string, q?: Q): Decimal | null {
  if (type === "limit") return dec(priceStr);
  return dec(side === "buy" ? q?.ask : q?.bid) ?? dec(q?.last);
}
export function priceBand(mark: Decimal | null, tick: Decimal | null): { min: string; max: string } | null {
  if (!mark || !tick || tick.lte(0)) return null;
  const f = new Decimal(PRICE_BAND_PCT).div(100), dp = tick.decimalPlaces();
  const min = mark.mul(new Decimal(1).minus(f)).div(tick).ceil().mul(tick), max = mark.mul(new Decimal(1).plus(f)).div(tick).floor().mul(tick);
  return { min: min.toFixed(dp), max: max.toFixed(dp) };
}
/** Khối lượng tối đa mở được: floor_theo_bước(khả dụng / (contract_size*giá*margin_rate + phí mỗi lot)), tối đa max_qty. */
export function maxQty(i: Instrument | undefined, s: Summary | undefined, price: Decimal | null): string {
  const cs = dec(i?.contract_size), mr = dec(i?.margin_rate), step = dec(i?.qty_step), free = dec(s?.free_margin);
  if (!i || !cs || !mr || !step || step.lte(0) || !free || !price || price.lte(0) || free.lte(0)) return "0";
  const perLot = cs.mul(price).mul(mr).plus(dec(i.commission_per_lot) ?? 0);
  let q = free.div(perLot).div(step).floor().mul(step);
  const mx = dec(i.max_qty); if (mx && q.gt(mx)) q = mx.div(step).floor().mul(step);
  return q.lt(0) ? "0" : q.toFixed(step.decimalPlaces());
}
/** Khối lượng theo phần trăm của tối đa (0, 25, 50, 75, 100), làm tròn xuống theo bước. */
export function qtyForPct(max: string, pct: number, step: string): string {
  const m = dec(max), st = dec(step); if (!m || !st || st.lte(0)) return "";
  const q = m.mul(pct).div(100).div(st).floor().mul(st);
  return q.lte(0) ? "" : q.toFixed(st.decimalPlaces());
}

/** Câu trung tính khi bấm đặt lệnh thị trường mà chưa có giá mới. */
export const priceUnavailableMsg = () => tr("ui.trading.ticket.priceUnavailable");
/** Lệnh thị trường cần giá mới; lệnh giới hạn thì không. */
export const priceUnavailable = (type: "market" | "limit", data: DataState): boolean => type === "market" && data !== "live";
export function evaluateTicket(inp: TicketInput, c: TicketCtx): TicketState {
  const reasons: string[] = [], warnings: string[] = [], fe: TicketState["fieldErrors"] = {};
  const i = c.instrument;
  const ref = refPrice(inp.side, inp.type, inp.price, c.quote);
  const empty = previewOrder(i ?? ({} as Instrument), c.summary, inp.side, "", null);
  // 1. điều kiện chung (quyền, tài khoản, hợp đồng)
  if (!can(c.role, "portal.trade")) reasons.push(denyReason(c.role, "portal.trade") ?? tr("ui.trading.ticket.khongCoQuyenGiao"));
  else if (!c.account && !c.account_loading) reasons.push(tr("ui.trading.ticket.chuaCoTaiKhoan"));
  else if (c.account && (c.account.status === "suspended" || c.account.status === "closed")) reasons.push(tr("ui.trading.ticket.taiKhoanDangTam"));
  if (!i) reasons.push(tr("ui.trading.ticket.chuaChonDuocHop"));
  else if (i.status !== "active") reasons.push(i.status === "halted" ? tr("ui.trading.ticket.hopDongDangTam") : tr("ui.trading.ticket.hopDongDaNgung"));
  // 2. dữ liệu giá
  // Giá cũ/mất kết nối: KHÔNG hiện chữ cảnh báo ở đây; ticket.tsx chặn lúc bấm gửi lệnh thị trường (priceUnavailableMsg).
  // 3. nhập liệu
  if (!i) return { canSubmit: false, reasons, fieldErrors: fe, warnings, preview: empty, ref };
  const qty = dec(inp.qty);
  if (!qty || qty.lte(0)) reasons.push(tr("ui.trading.ticket.nhapKhoiLuong"));
  const px = dec(inp.price);
  if (inp.type === "limit") {
    const tick = dec(i.tick_size);
    if (!px || px.lte(0)) reasons.push(tr("ui.trading.ticket.nhapGiaGioiHan"));
    else if (tick && !isMultipleOf(px, tick)) fe.price = tr("ui.trading.ticket.giaPhaiLaBoi", { toString: tick.toString() });
    else { const band = priceBand(markOf(c.quote), tick); if (band && (px.lt(band.min) || px.gt(band.max))) fe.price = tr("ui.trading.ticket.giaNenNamTrong", { min: band.min, max: band.max }); }
  }
  const sl = dec(inp.sl), tp = dec(inp.tp);
  if (ref) {
    const buy = inp.side === "buy";
    if (sl && (buy ? sl.gte(ref) : sl.lte(ref))) fe.sl = buy ? tr("ui.trading.ticket.catLoPhaiThap") : tr("ui.trading.ticket.catLoPhaiCao");
    if (tp && (buy ? tp.lte(ref) : tp.gte(ref))) fe.tp = buy ? tr("ui.trading.ticket.chotLoiPhaiCao") : tr("ui.trading.ticket.chotLoiPhaiThap");
  }
  const preview = previewOrder(i, c.summary, inp.side, inp.qty, ref);
  if (qty && qty.gt(0)) {
    if (preview.stepProblem) fe.qty = preview.stepProblem;
  }
  if (preview.insufficientMargin) {
    if (inp.type === "market") reasons.push(tr("ui.trading.ticket.khongDuKyQuy"));
    else warnings.push(tr("ui.trading.ticket.kyQuyHienChua"));
  }
  if (!ref && qty && qty.gt(0) && inp.type === "market") reasons.push(tr("ui.trading.ticket.chuaCoGiaDe"));
  for (const e of Object.values(fe)) if (e) reasons.push(e);
  return { canSubmit: reasons.length === 0, reasons, fieldErrors: fe, warnings, preview, ref };
}
