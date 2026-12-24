"use client";
import { useLocale, useTranslations } from "next-intl";
import { LOCALES, LOCALE_COOKIE, type Locale } from "@/i18n/config";

/** Nút đổi ngôn ngữ Việt/Anh: ghi cookie rồi tải lại trang (không đổi URL). */
export function LanguageToggle() {
  const locale = useLocale() as Locale, t = useTranslations("language");
  const pick = (l: Locale) => {
    if (l === locale) return;
    document.cookie = `${LOCALE_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
    location.reload(); // mã ngoài React (tr, định dạng số) cần nạp lại để đổi cùng lúc
  };
  return (
    <div role="group" aria-label={t("label")} className="inline-flex h-11 items-stretch rounded-md text-xs font-semibold ring-1 ring-inset ring-line md:h-8">
      {LOCALES.map((l) => (
        <button key={l} type="button" onClick={() => pick(l)} aria-pressed={l === locale} lang={l} title={t(l)}
          className={`min-w-11 px-2 py-2 md:min-w-0 md:py-1 ${l === locale ? "bg-brand-soft text-brand-text" : "text-muted hover:text-fg"}`}>{l.toUpperCase()}</button>
      ))}
    </div>
  );
}
