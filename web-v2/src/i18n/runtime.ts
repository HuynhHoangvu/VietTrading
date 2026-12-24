import en from "../../messages/en.json";
import vi from "../../messages/vi.json";
import { DEFAULT_LOCALE, isLocale, type Locale } from "./config";

type Tree = { [k: string]: string | Tree };
const BUNDLE: Record<Locale, Tree> = { vi, en };
let current: Locale | null = null;

/** LocaleSync đặt giá trị khi render; trước đó (và trong test) đọc từ <html lang>. Chỉ dùng cho mã không phải component (hàm thuần, callback); component dùng useTranslations. */
export function setRuntimeLocale(l: Locale) { current = l; }
export function runtimeLocale(): Locale {
  if (current) return current;
  const l = typeof document !== "undefined" ? document.documentElement.lang : "";
  return isLocale(l) ? l : DEFAULT_LOCALE;
}
/** Locale cho Intl (số, ngày, tiền). */
export const intlLocale = (): string => (runtimeLocale() === "en" ? "en-US" : "vi-VN");

/** tr("error.invalid_credentials"), tr("ui.trade.chart.priceChart.label", { symbol, tf }). Khoá thiếu trả về chính khoá (test quét khoá thiếu bắt trước). */
export function tr(key: string, params?: Record<string, unknown>): string {
  let v: string | Tree | undefined = BUNDLE[runtimeLocale()];
  for (const part of key.split(".")) v = typeof v === "object" ? v[part] : undefined;
  if (typeof v !== "string") return key;
  return params ? v.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k] ?? "") : m)) : v;
}

/** Bảng nhãn dùng ở mức module: giá trị là khoá, đọc ra mới dịch (module nạp một lần trên server nên không dịch sẵn được). */
export function trMap<K extends string>(keys: Record<K, string>): Record<K, string> {
  const o = {} as Record<K, string>;
  for (const k in keys) Object.defineProperty(o, k, { enumerable: true, get: () => tr(keys[k]) });
  return o;
}
