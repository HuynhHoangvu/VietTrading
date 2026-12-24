import { Decimal, dec } from "@/lib/money";
import type { Scenario } from "./answer";
import { tr } from "@/i18n/runtime";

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

export const fillNoteText = () => tr("ui.analysis.fill.note");
export const MAX_DEVIATION_PCT = 1.5;

const no = (reason: string): FillResult => ({ ok: false, reason });

/**
 * Kiểm lại kịch bản trước khi điền phiếu: đúng mã và khung, còn armed/triggered có idea, giá mới và không lệch quá dải, làm tròn theo tick.
 * Mua: vào ở mép trên của vùng (mép bất lợi nhất, cùng cách engine tính R:R), SL làm tròn xuống, TP làm tròn xuống (vào trong). Bán đối xứng.
 */
export function checkFill(s: Scenario, c: FillContext): FillResult {
  if (s.symbol !== c.symbol || s.timeframe !== c.timeframe) return no(tr("ui.analysis.fill.kichBanThuocCon", { symbol: s.symbol, timeframe: s.timeframe, symbol2: c.symbol, timeframe2: c.timeframe }));
  if (s.status !== "armed" && s.status !== "triggered") return no(tr("ui.analysis.fill.kichBanDangO", { status: s.status }));
  const i = s.idea; if (!i) return no(tr("ui.analysis.fill.kichBanKhongCo"));
  const tick = dec(c.tick); if (!tick || tick.lte(0)) return no(tr("ui.analysis.fill.khongRoBuocGia"));
  if (c.priceStale) return no(tr("ui.analysis.fill.giaHienTaiDa"));
  const last = dec(c.lastPrice); if (!last || last.lte(0)) return no(tr("ui.analysis.fill.chuaCoGiaHien"));
  const lo = dec(i.entry_low), hi = dec(i.entry_high), stop = dec(i.stop), t1 = dec(i.targets[0]);
  if (!lo || !hi || !stop || !t1) return no(tr("ui.analysis.fill.duLieuVungVao"));
  const buy = i.side === "buy";
  // Giá đã chạm mức dừng hoặc mục tiêu đầu thì kịch bản không còn dùng được để điền.
  if (buy ? last.lte(stop) : last.gte(stop)) return no(tr("ui.analysis.fill.giaHienTaiDa2", { last, p2: buy ? tr("ui.analysis.fill.xuongToi") : tr("ui.analysis.fill.lenToi"), stop: i.stop }));
  if (buy ? last.gte(t1) : last.lte(t1)) return no(tr("ui.analysis.fill.giaHienTaiDa3", { last, p2: i.targets[0] }));
  const dev = last.lt(lo) ? lo.minus(last) : last.gt(hi) ? last.minus(hi) : new Decimal(0), max = c.maxDeviationPct ?? MAX_DEVIATION_PCT;
  if (dev.div(last).mul(100).gt(max)) return no(tr("ui.analysis.fill.giaHienTaiCach", { last, entry_low: i.entry_low, entry_high: i.entry_high, max }));
  const dp = tick.decimalPlaces(), snap = (v: Decimal, mode: Decimal.Rounding) => v.div(tick).toDecimalPlaces(0, mode).mul(tick);
  const [down, up] = [Decimal.ROUND_FLOOR, Decimal.ROUND_CEIL];
  const price = snap(buy ? hi : lo, buy ? down : up), sl = snap(stop, buy ? down : up), tp = snap(t1, buy ? down : up);
  if (buy ? !(sl.lt(price) && price.lt(tp)) : !(tp.lt(price) && price.lt(sl))) return no(tr("ui.analysis.fill.sauKhiLamTron"));
  if (c.band) { const mn = dec(c.band.min), mx = dec(c.band.max); if (mn && mx && (price.lt(mn) || price.gt(mx))) return no(tr("ui.analysis.fill.giaVungVaoNam", { price, min: c.band.min, max: c.band.max })); }
  return { ok: true, fill: { side: i.side, type: "limit", price: price.toFixed(dp), sl: sl.toFixed(dp), tp: tp.toFixed(dp) } };
}
