"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { MOCK_ENABLED } from "@/lib/config";

/** Cách đăng nhập máy chủ đang bật. Lỗi mạng hoặc chạy dữ liệu giả thì coi là Google chưa bật. */
export function useGoogleEnabled(): boolean {
  const q = useQuery({
    queryKey: ["auth-providers"], staleTime: 5 * 60_000, retry: false, enabled: !MOCK_ENABLED,
    queryFn: async () => { const r = await fetch("/v1/auth/providers"); return r.ok ? ((await r.json()) as { google: boolean }).google : false; },
  });
  return !MOCK_ENABLED && q.data === true;
}

// Logo chữ G giữ màu thương hiệu Google nên nằm ở public/ (mã nguồn không được có màu cứng).
// eslint-disable-next-line @next/next/no-img-element -- SVG 20px cố định, không cần tối ưu ảnh
const G = <img src="/google-g.svg" alt="" width={20} height={20} className="size-5" />;

const CLS = "inline-flex min-h-11 w-full items-center justify-center gap-3 rounded-md border border-line bg-bg px-4 text-sm font-medium text-fg md:min-h-10";

/** Nút "Tiếp tục với Google". Là liên kết điều hướng (không gọi fetch): máy chủ chuyển hướng sang Google rồi Google chuyển về trang callback. */
export function GoogleButton() {
  const on = useGoogleEnabled(), t = useTranslations("auth.google");
  if (!on) return <button type="button" disabled aria-disabled title={t("disabled")} className={`${CLS} cursor-not-allowed opacity-60`}>{G}{t("continue")}</button>;
  return <a href="/api/session/google/start" className={`${CLS} hover:bg-brand-soft`}>{G}{t("continue")}</a>;
}

export function OrDivider() {
  const t = useTranslations("auth.google");
  return <div className="flex items-center gap-3 text-xs text-muted" role="separator"><span className="h-px flex-1 bg-line" />{t("or")}<span className="h-px flex-1 bg-line" /></div>;
}
