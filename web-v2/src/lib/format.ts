import { intlLocale } from "@/i18n/runtime";
import { dec } from "./money";

/** Định dạng theo ngôn ngữ đang chọn (vi: 1.234,50; en: 1,234.50). */
const nf = (min: number, max: number) => new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: min, maximumFractionDigits: max });

/** Số tiền dạng chuỗi -> "1.234,50" (không dùng float trong tính toán, chỉ định dạng hiển thị). */
export function fmtNumber(v: string | null | undefined, decimals = 2): string {
  const d = dec(v);
  if (!d) return "—";
  return nf(decimals, decimals).format(Number(d.toFixed(decimals)));
}
/** Khối lượng, đơn giá: bỏ số 0 thừa của DB (0.40000000 -> 0,4); min là số lẻ tối thiểu. */
export function fmtQty(v: string | null | undefined, min = 0): string {
  const d = dec(v);
  return d ? nf(min, 8).format(Number(d.toString())) : "—";
}
export function fmtMoney(v: string | null | undefined, currency = "USD", decimals = 2): string {
  const s = fmtNumber(v, decimals);
  return s === "—" ? s : `${s} ${currency}`;
}
export function fmtPrice(v: string | null | undefined, priceDecimals = 2): string { return fmtNumber(v, priceDecimals); }
/** Phần trăm đã là số phần trăm: "12.5" -> "12,50%". */
export function fmtPercent(v: string | null | undefined, decimals = 2): string {
  const s = fmtNumber(v, decimals);
  return s === "—" ? s : `${s}%`;
}
/** Tỷ lệ dạng phân số của DB: "0.05" -> "5,00%". */
export function fmtRate(v: string | number | null | undefined): string { return fmtPercent(dec(v)?.mul(100).toString()); }
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat(intlLocale(), { dateStyle: "short", timeStyle: "short" }).format(d);
}
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium", timeZone: "UTC" }).format(d);
}
