"use client";
import { setRuntimeLocale } from "./runtime";
import type { Locale } from "./config";

/** Báo ngôn ngữ hiện tại cho mã ngoài React (tr(), format). Đặt ngay lúc render để con của nó thấy giá trị đúng. */
export function LocaleSync({ locale }: { locale: Locale }) { setRuntimeLocale(locale); return null; }
