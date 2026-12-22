"use client";
import { useSyncExternalStore } from "react";

/** MỘT bộ theme cho mọi trang (kể cả /login và sau đăng xuất). Mặc định TỐI. Lớp `dark` trên <html>; lựa chọn lưu ở localStorage
 *  (chỉ là sở thích giao diện). Script inline đặt lớp trước khi vẽ để không nháy màu. */
export type Theme = "light" | "dark";
export const THEME_KEY = "theme";
export const THEME_SCRIPT = `try{document.documentElement.classList.toggle("dark",localStorage.getItem("${THEME_KEY}")!=="light");document.documentElement.dataset.colors=localStorage.getItem("vt.colors")==="reverse"?"reverse":"normal"}catch(e){document.documentElement.classList.add("dark")}`;
const listeners = new Set<() => void>();
const read = (): Theme => (typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light");
export function setTheme(t: Theme) {
  document.documentElement.classList.toggle("dark", t === "dark");
  try { localStorage.setItem(THEME_KEY, t); } catch { /* chế độ riêng tư: bỏ qua */ }
  listeners.forEach((l) => l());
}
export const useTheme = (): Theme => useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, read, () => "dark");
/** Đọc token màu hiện hành (biểu đồ vẽ bằng canvas nên không dùng được lớp Tailwind). */
export function cssColors() {
  const s = getComputedStyle(document.documentElement), v = (n: string) => s.getPropertyValue(n).trim();
  return { bg: v("--bg"), bgAlt: v("--bg-alt"), border: v("--border"), text: v("--text"), muted: v("--text-muted"), up: v("--up"), down: v("--down"), ref: v("--ref"), brand: v("--brand-text"), series: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => v(`--series-${n}`)) };
}
/** Tên token series (vd "series-1") thành mã màu hiện hành, cho canvas. */
export const seriesColor = (key: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--${key}`).trim();
