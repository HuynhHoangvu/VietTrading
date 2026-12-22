"use client";
import { useSyncExternalStore } from "react";

/** Mã yêu thích, lưu ở localStorage (sở thích giao diện, không phải dữ liệu nghiệp vụ). */
const KEY = "favorites";
const ls = new Set<() => void>();
const empty: string[] = [];
let cache: { raw: string | null; list: string[] } = { raw: null, list: empty };
function read(): string[] {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* bỏ qua */ }
  if (raw === cache.raw) return cache.list;
  let list = empty;
  try { const v = JSON.parse(raw ?? "[]"); if (Array.isArray(v)) list = v.filter((x): x is string => typeof x === "string"); } catch { /* dữ liệu hỏng: coi như rỗng */ }
  cache = { raw, list };
  return list;
}
export function toggleFavorite(symbol: string) {
  const cur = read(), next = cur.includes(symbol) ? cur.filter((s) => s !== symbol) : [...cur, symbol];
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* bỏ qua */ }
  ls.forEach((l) => l());
}
export const useFavorites = (): string[] => useSyncExternalStore((l) => { ls.add(l); return () => void ls.delete(l); }, read, () => empty);
