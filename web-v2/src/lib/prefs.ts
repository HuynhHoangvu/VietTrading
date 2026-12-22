"use client";
import { useSyncExternalStore } from "react";
import { TIMEFRAMES, type Timeframe } from "@/lib/charts/candles";

/** Tuỳ chọn hiển thị của người dùng, lưu trên trình duyệt (không cần máy chủ). `colors` còn được đọc bởi THEME_SCRIPT trước khi trang hiện để không nháy màu. */
export type ColorScheme = "normal" | "reverse"; // normal: xanh tăng, đỏ giảm; reverse: đỏ tăng, xanh giảm (thói quen một số thị trường châu Á)
export const COLORS_KEY = "vt.colors", TF_KEY = "vt.tf";
export interface Prefs { colors: ColorScheme; tf: Timeframe }
const DEFAULTS: Prefs = { colors: "normal", tf: "5m" };
const listeners = new Set<() => void>();
let cache: Prefs | null = null;

function read(): Prefs {
  try {
    const c = localStorage.getItem(COLORS_KEY), t = localStorage.getItem(TF_KEY) as Timeframe | null;
    return { colors: c === "reverse" ? "reverse" : "normal", tf: t && (TIMEFRAMES as readonly string[]).includes(t) ? t : DEFAULTS.tf };
  } catch { return DEFAULTS; }
}
export const getPrefs = (): Prefs => (cache ??= read());
export function applyColors(c: ColorScheme) { if (typeof document !== "undefined") document.documentElement.dataset.colors = c; }
export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
  try { localStorage.setItem(k === "colors" ? COLORS_KEY : TF_KEY, String(v)); } catch { /* chế độ riêng tư: chỉ giữ trong phiên */ }
  cache = { ...getPrefs(), [k]: v };
  if (k === "colors") applyColors(v as ColorScheme);
  listeners.forEach((l) => l());
}
export const usePrefs = (): Prefs => useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, getPrefs, () => DEFAULTS);
