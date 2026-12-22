"use client";
import { useEffect, useRef, useState } from "react";
import { dec } from "@/lib/money";

export type FlashDir = "up" | "down" | null;
export const FLASH_HOLD_MS = 600;
/** Hai lần chớp gần nhau hơn khoảng này thì lần sau không bắt đầu chớp mới (tránh chớp dày khi tick dồn dập); giá trước vẫn được cập nhật. */
export const FLASH_MIN_GAP_MS = 120;

/** So sánh bằng Decimal (không so chuỗi). Bằng nhau hoặc thiếu số thì null. */
export function flashDirection(prev: string | undefined, next: string | undefined): FlashDir {
  const a = dec(prev), b = dec(next);
  if (!a || !b || a.eq(b)) return null;
  return b.gt(a) ? "up" : "down";
}

/** Hướng chớp của một giá trị: "up" khi tăng, "down" khi giảm, giữ 600 ms rồi về null. Lần render đầu luôn null.
 *  `disabled` (dữ liệu cũ, đang kết nối lại, chưa có ảnh chụp đầu) thì không chớp nhưng vẫn nhớ giá mới nhất để lần sau so đúng. */
export function useFlashDirection(value: string | undefined, opts: { disabled?: boolean; holdMs?: number } = {}): FlashDir {
  const { disabled = false, holdMs = FLASH_HOLD_MS } = opts;
  const [dir, setDir] = useState<FlashDir>(null);
  const prev = useRef<string | undefined>(undefined), lastStart = useRef(-Infinity), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const before = prev.current;
    if (value !== undefined) prev.current = value;
    if (before === undefined || disabled) return;
    const d = flashDirection(before, value);
    if (!d) return;
    const now = Date.now();
    if (now - lastStart.current < FLASH_MIN_GAP_MS) return;
    lastStart.current = now;
    setDir(d);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDir(null), holdMs);
  }, [value, disabled, holdMs]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return dir;
}
