"use client";
import { useSyncExternalStore } from "react";

/** Thông báo ngắn xuyên trang (ví dụ lý do bị chuyển hướng vì thiếu quyền). */
let msg: string | null = null;
const ls = new Set<() => void>();
export const setNotice = (m: string | null) => { msg = m; ls.forEach((l) => l()); };
export const useNotice = () => useSyncExternalStore((l) => { ls.add(l); return () => void ls.delete(l); }, () => msg, () => null);
