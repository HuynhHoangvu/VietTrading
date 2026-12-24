import type { components } from "@/lib/api/schema";
import { Decimal, dec } from "@/lib/money";
import type { TickerStats } from "@/lib/market/ticker";
import { rsi } from "@/lib/charts/indicators";
import { tr, trMap } from "@/i18n/runtime";

type Candle = components["schemas"]["Candle"];
type Instrument = components["schemas"]["Instrument"];
export interface Stats24h { open: string; high: string; low: string; volume: string; changePct: string | null; change: string | null; series: number[] }

/** Thống kê 24h từ 24 nến 1 giờ và giá hiện tại (Decimal; `series` là số thường chỉ để vẽ đường mini). */
export function stats24h(candles: Candle[] | undefined, last: string | null | undefined): Stats24h | null {
  if (!candles?.length) return null;
  const open = dec(candles[0]!.open); if (!open) return null;
  let hi: Decimal = dec(candles[0]!.high) ?? open, lo: Decimal = dec(candles[0]!.low) ?? open, vol = new Decimal(0);
  for (const c of candles) { const h = dec(c.high), l = dec(c.low); if (h && h.gt(hi)) hi = h; if (l && l.lt(lo)) lo = l; vol = vol.plus(dec(c.volume) ?? 0); }
  const cur = dec(last) ?? dec(candles[candles.length - 1]!.close)!;
  if (cur.gt(hi)) hi = cur; if (cur.lt(lo)) lo = cur;
  const change = cur.minus(open);
  return { open: open.toString(), high: hi.toString(), low: lo.toString(), volume: vol.toString(), change: change.toString(), changePct: open.isZero() ? null : change.div(open).mul(100).toFixed(2), series: [...candles.map((c) => Number(c.close)), cur.toNumber()] };
}

/** tone là mã cố định để so sánh; label là chữ hiển thị theo ngôn ngữ. */
export type Mood = { rsi: number; tone: "fear" | "neutral" | "greed"; label: string };
/** Tâm lý từng mã = RSI(14, Wilder) trên `series` (24 nến 1 giờ + giá hiện tại). Quy ước đọc: <=30 sợ hãi (quá bán), >=70 tham lam (quá mua).
 *  Không phải chỉ số Sợ hãi & Tham lam của cả thị trường crypto, và chỉ có ~25 điểm nên có thể lệch RSI trên biểu đồ (dài hơn). */
export function mood(series: readonly number[]): Mood | null {
  const v = rsi(series).at(-1);
  if (v == null || !Number.isFinite(v)) return null;
  const tone = v <= 30 ? "fear" : v >= 70 ? "greed" : "neutral";
  return { rsi: v, tone, label: tr(`ui.market.stats.mood.${tone}`) };
}

/** Gộp số 24h của API (nếu có) lên số tính từ nến: số của API thắng, nến chỉ còn dùng cho đường mini. */
export function mergeStats(fromCandles: Stats24h | null, t: TickerStats | null): Stats24h | null {
  if (!t) return fromCandles;
  return {
    open: fromCandles?.open ?? "", high: t.high ?? fromCandles?.high ?? "", low: t.low ?? fromCandles?.low ?? "", volume: t.volume ?? fromCandles?.volume ?? "",
    changePct: t.changePct ?? fromCandles?.changePct ?? null, change: t.changePct ?? fromCandles?.change ?? null, series: fromCandles?.series ?? [],
  };
}

export interface Group { underlying: string; name: string; grp: Instrument["grp"]; items: Instrument[] }
/** Gom các kỳ hạn theo underlying (thiếu thì dùng chính symbol), kỳ hạn gần trước. */
export function groupByUnderlying(list: Instrument[]): Group[] {
  const m = new Map<string, Group>();
  for (const i of list) {
    const u = i.underlying ?? i.symbol;
    const g = m.get(u) ?? { underlying: u, name: i.name.replace(/\s*kỳ hạn.*$/i, ""), grp: i.grp, items: [] };
    g.items.push(i); m.set(u, g);
  }
  for (const g of m.values()) g.items.sort((a, b) => (a.expiry_date ?? "9999").localeCompare(b.expiry_date ?? "9999"));
  return [...m.values()];
}
/** Phần đuôi kỳ hạn của symbol, ví dụ XAU-USD-26Z với underlying XAU-USD -> 26Z. Perpetual (hoặc không có đuôi) -> "Vĩnh cửu". */
export function tenorTag(i: Instrument): string {
  const u = i.underlying ?? "";
  if (i.kind === "perpetual" || (!i.expiry_date && !i.kind)) return tr("ui.market.stats.vinhCuu");
  return u && i.symbol.startsWith(u + "-") ? i.symbol.slice(u.length + 1) : i.symbol;
}
/** Số ngày còn lại tới đáo hạn (cuối ngày UTC); null nếu không có ngày. */
export function daysToExpiry(expiry: string | null | undefined, now = Date.now()): number | null {
  if (!expiry) return null;
  const t = Date.parse(`${expiry}T23:59:59Z`);
  return Number.isNaN(t) ? null : Math.ceil((t - now) / 86_400_000);
}
export const GROUP_LABEL: Record<string, string> = trMap({ metal: "ui.market.stats.group.metal", energy: "ui.market.stats.group.energy", agri: "ui.market.stats.group.agri", crypto: "ui.market.stats.group.crypto", index: "ui.market.stats.group.index", equity: "ui.market.stats.group.equity", fx: "ui.market.stats.group.fx" });
