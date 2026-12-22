import type { components } from "@/lib/api/schema";
import { Decimal, dec } from "@/lib/money";

/** Trường giá 24h mà GET /v1/instruments của backend trả kèm (chưa có trong contracts/openapi.yaml nên khai báo tuỳ chọn ở đây).
 *  Có thì giao diện dùng đúng số này; không có thì rơi về tính từ 24 nến 1 giờ. Không có hằng số giá nào trong giao diện. */
export interface TickerFields {
  category?: "major" | "alt" | "commodity" | "dated" | null;
  price?: string | null; bid?: string | null; ask?: string | null;
  change_24h?: string | number | null; high_24h?: string | null; low_24h?: string | null; volume_24h?: string | null;
  mark_price?: string | null; price_band_min?: string | null; price_band_max?: string | null; price_ts?: number | null; price_stale?: boolean | null;
}
export type Instrument = components["schemas"]["Instrument"] & TickerFields;

/** Mã mô phỏng (FX neo ECB, vàng kịch bản) không có khối lượng thật: số "khối lượng" của bộ mô phỏng chỉ là bộ đếm,
 *  nên KL 24h và doanh số 24h của chúng phải hiện "—" chứ không hiện như số liệu thị trường. */
export const hasRealVolume = (i: Pick<Instrument, "is_simulated">): boolean => i.is_simulated !== true;

export interface TickerStats { last: string | null; changePct: string | null; high: string | null; low: string | null; volume: string | null; turnover: string | null; stale: boolean }
/** Doanh số 24h xấp xỉ (USD) = volume_24h (hợp đồng) x contract_size x giá. Đơn vị volume_24h của nguồn: chưa kiểm. */
export function tickerStats(i: Instrument): TickerStats | null {
  const pct = dec(i.change_24h == null ? null : String(i.change_24h)), px = dec(i.price), vol = hasRealVolume(i) ? dec(i.volume_24h) : null, cs = dec(i.contract_size);
  if (!pct && !px && !dec(i.high_24h)) return null;
  return {
    last: px ? px.toString() : null, changePct: pct ? pct.toFixed(2) : null, high: dec(i.high_24h)?.toString() ?? null, low: dec(i.low_24h)?.toString() ?? null, volume: vol?.toString() ?? null,
    turnover: vol && cs && px ? vol.mul(cs).mul(px).toFixed(2) : null, stale: i.price_stale === true,
  };
}
export function apiBand(i: Instrument): { min: string; max: string } | null {
  const a = dec(i.price_band_min), b = dec(i.price_band_max);
  return a && b && a.lte(b) ? { min: a.toString(), max: b.toString() } : null;
}
export const apiMark = (i: Instrument): Decimal | null => dec(i.mark_price);
