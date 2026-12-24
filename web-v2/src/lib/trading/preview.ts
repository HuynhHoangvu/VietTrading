import { Decimal, dec, isMultipleOf } from "@/lib/money";
import type { components } from "@/lib/api/schema";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];
type Summary = components["schemas"]["AccountSummary"];
export type Side = "buy" | "sell";

export interface Preview {
  ok: boolean;
  /** Lý do không xem trước/đặt được (chuỗi thân thiện), rỗng nếu ok. */
  problems: string[];
  /** Lỗi bước khối lượng (tối thiểu, tối đa, bội số), để gắn vào ô khối lượng. */
  stepProblem: string | null;
  notional: string | null;
  margin: string | null;
  fee: string | null;
  freeAfter: string | null;
  /** Giá cháy ước tính (stop-out) CHỈ tính vị thế mới này, bỏ qua vị thế khác: là ước tính. */
  liquidation: string | null;
  /** true nếu ký quỹ khả dụng không đủ (lệnh thị trường bị từ chối; lệnh chờ chỉ kiểm lúc khớp). */
  insufficientMargin: boolean;
}

/** Xem trước ký quỹ: margin = qty * contract_size * giá * margin_rate; phí = qty * commission_per_lot (khớp libs/finance, backend là bản chính thức).
 *  Giá cháy: tìm p để equity_sau + pnl(p) = stop_out% * margin_tổng. */
export function previewOrder(i: Instrument, s: Summary | undefined, side: Side, qtyStr: string, price: Decimal | null): Preview {
  const empty: Preview = { ok: false, problems: [], stepProblem: null, notional: null, margin: null, fee: null, freeAfter: null, liquidation: null, insufficientMargin: false };
  const qty = dec(qtyStr);
  if (!qty || qty.lte(0)) return { ...empty, problems: [tr("ui.trading.preview.nhapKhoiLuongLon")] };
  const problems: string[] = [];
  const step = dec(i.qty_step), min = dec(i.min_qty), max = dec(i.max_qty);
  if (min && qty.lt(min)) problems.push(tr("ui.trading.preview.khoiLuongToiThieu", { toString: min.toString() }));
  if (max && qty.gt(max)) problems.push(tr("ui.trading.preview.khoiLuongToiDa", { toString: max.toString() }));
  if (step && !isMultipleOf(qty, step)) problems.push(tr("ui.trading.preview.khoiLuongPhaiLa", { toString: step.toString() }));
  const stepProblem = problems[0] ?? null;
  const cs = dec(i.contract_size), mr = dec(i.margin_rate);
  if (!price || price.lte(0) || !cs || !mr) return { ...empty, stepProblem, problems: [...problems, tr("ui.trading.preview.chuaCoGiaDe")] };
  const notional = qty.mul(cs).mul(price);
  const margin = notional.mul(mr);
  const fee = qty.mul(dec(i.commission_per_lot) ?? 0);
  const free = dec(s?.free_margin);
  const freeAfter = free ? free.minus(margin).minus(fee) : null;
  const insufficientMargin = !!freeAfter && freeAfter.lt(0);
  if (insufficientMargin) problems.push(tr("ui.trading.preview.khongDuKyQuy"));
  let liquidation: string | null = null;
  const eq = dec(s?.equity), used = dec(s?.margin_used), so = dec(s?.stop_out_level) ?? new Decimal(50);
  if (eq) {
    const marginTotal = (used ?? new Decimal(0)).plus(margin);
    const need = so.div(100).mul(marginTotal).minus(eq.minus(fee)); // lãi/lỗ cần có để chạm stop-out (âm = lỗ)
    const dir = side === "buy" ? 1 : -1;
    const p = price.plus(need.div(qty.mul(cs)).mul(dir));
    if (p.gt(0)) liquidation = p.toFixed(Math.max(0, dec(i.tick_size)?.decimalPlaces() ?? 2));
  }
  return { ok: problems.length === 0, problems, stepProblem, notional: notional.toFixed(2), margin: margin.toFixed(2), fee: fee.toFixed(2), freeAfter: freeAfter?.toFixed(2) ?? null, liquidation, insufficientMargin };
}
