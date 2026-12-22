import { dec } from "./money";

const nf = (min: number, max: number) => new Intl.NumberFormat("vi-VN", { minimumFractionDigits: min, maximumFractionDigits: max });

/** Số tiền dạng chuỗi -> "1.234,50" (không dùng float trong tính toán, chỉ định dạng hiển thị). */
export function fmtNumber(v: string | null | undefined, decimals = 2): string {
  const d = dec(v);
  if (!d) return "—";
  return nf(decimals, decimals).format(Number(d.toFixed(decimals)));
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
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(d);
}
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeZone: "UTC" }).format(d);
}
