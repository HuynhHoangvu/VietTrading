"use client";
import { useSyncExternalStore } from "react";

const Q = "(prefers-reduced-motion: reduce)";
const sub = (cb: () => void) => { const m = typeof window !== "undefined" && window.matchMedia ? window.matchMedia(Q) : null; m?.addEventListener?.("change", cb); return () => m?.removeEventListener?.("change", cb); };
/** Người dùng bật "giảm chuyển động" ở hệ điều hành. Phía máy chủ coi như không bật. */
export const usePrefersReducedMotion = (): boolean => useSyncExternalStore(sub, () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(Q).matches : false), () => false);
