import { Decimal, dec } from "@/lib/money";
import type { Scenario } from "./answer";

export interface FillContext {
  symbol: string;
  timeframe: string;
  /** Giá gần nhất đang hiển thị; thiếu hoặc cũ thì từ chối. */
  lastPrice?: string | null;
  priceStale?: boolean;
  tick: string;
  /** Dải giá cho phép của phiếu lệnh (nếu biết). */
  band?: { min: string; max: string } | null;
  /** Lệch tối đa giữa giá hiện tại và vùng vào, tính theo % giá hiện tại. */
  maxDeviationPct?: number;
}
/** Giá trị đưa vào phiếu lệnh. Chỉ điền ô, không gửi lệnh. */
export interface TicketFill { side: "buy" | "sell"; type: "limit"; price: string; sl: string; tp: string }
export type FillResult = { ok: true; fill: TicketFill } | { ok: false; reason: string };

export const FILL_NOTE = "Chỉ điền phiếu, bạn xác nhận gửi";
export const MAX_DEVIATION_PCT = 1.5;

const no = (reason: string): FillResult => ({ ok: false, reason });

/**
 * Kiểm lại kịch bản trước khi điền phiếu: đúng mã và khung, còn armed/triggered có idea, giá mới và không lệch quá dải, làm tròn theo tick.
 * Mua: vào ở mép trên của vùng (mép bất lợi nhất, cùng cách engine tính R:R), SL làm tròn xuống, TP làm tròn xuống (vào trong). Bán đối xứng.
 */
export function checkFill(s: Scenario, c: FillContext): FillResult {
  if (s.symbol !== c.symbol || s.timeframe !== c.timeframe) return no(`Kịch bản thuộc ${s.symbol} ${s.timeframe}, còn bạn đang xem ${c.symbol} ${c.timeframe}.`);
  if (s.status !== "armed" && s.status !== "triggered") return no(`Kịch bản đang ở trạng thái "${s.status}", chưa có vùng vào để điền.`);
  const i = s.idea; if (!i) return no("Kịch bản không có vùng tham khảo (R:R sau phí chưa đạt hoặc thiếu mục tiêu).");
  const tick = dec(c.tick); if (!tick || tick.lte(0)) return no("Không rõ bước giá của hợp đồng.");
  if (c.priceStale) return no("Giá hiện tại đã cũ, chưa thể so với vùng vào.");
  const last = dec(c.lastPrice); if (!last || last.lte(0)) return no("Chưa có giá hiện tại để so với vùng vào.");
  const lo = dec(i.entry_low), hi = dec(i.entry_high), stop = dec(i.stop), t1 = dec(i.targets[0]);
  if (!lo || !hi || !stop || !t1) return no("Dữ liệu vùng vào, mức dừng hoặc mục tiêu không hợp lệ.");
  const buy = i.side === "buy";
  // Giá đã chạm mức dừng hoặc mục tiêu đầu thì kịch bản không còn dùng được để điền.
  if (buy ? last.lte(stop) : last.gte(stop)) return no(`Giá hiện tại ${last} đã ${buy ? "xuống tới" : "lên tới"} mức dừng ${i.stop}.`);
  if (buy ? last.gte(t1) : last.lte(t1)) return no(`Giá hiện tại ${last} đã tới mục tiêu đầu ${i.targets[0]}.`);
  const dev = last.lt(lo) ? lo.minus(last) : last.gt(hi) ? last.minus(hi) : new Decimal(0), max = c.maxDeviationPct ?? MAX_DEVIATION_PCT;
  if (dev.div(last).mul(100).gt(max)) return no(`Giá hiện tại ${last} cách vùng vào ${i.entry_low} đến ${i.entry_high} quá ${max}%.`);
  const dp = tick.decimalPlaces(), snap = (v: Decimal, mode: Decimal.Rounding) => v.div(tick).toDecimalPlaces(0, mode).mul(tick);
  const [down, up] = [Decimal.ROUND_FLOOR, Decimal.ROUND_CEIL];
  const price = snap(buy ? hi : lo, buy ? down : up), sl = snap(stop, buy ? down : up), tp = snap(t1, buy ? down : up);
  if (buy ? !(sl.lt(price) && price.lt(tp)) : !(tp.lt(price) && price.lt(sl))) return no("Sau khi làm tròn theo bước giá, thứ tự mức dừng, vùng vào và mục tiêu không còn hợp lệ.");
  if (c.band) { const mn = dec(c.band.min), mx = dec(c.band.max); if (mn && mx && (price.lt(mn) || price.gt(mx))) return no(`Giá vùng vào ${price} nằm ngoài dải cho phép ${c.band.min} đến ${c.band.max}.`); }
  return { ok: true, fill: { side: i.side, type: "limit", price: price.toFixed(dp), sl: sl.toFixed(dp), tp: tp.toFixed(dp) } };
}
