"use client";
import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 1023px)";
const subscribe = (cb: () => void) => { const m = window.matchMedia(QUERY); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };

/** true: điện thoại/máy tính bảng dọc (dưới mốc `lg`); null: chưa biết (lúc render trên máy chủ). */
export function useIsMobile(): boolean | null {
  return useSyncExternalStore<boolean | null>(subscribe, () => window.matchMedia(QUERY).matches, () => null);
}
