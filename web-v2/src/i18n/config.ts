export const LOCALES = ["vi", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "vi";
export const LOCALE_COOKIE = "vt.locale";
export const isLocale = (v: unknown): v is Locale => (LOCALES as readonly unknown[]).includes(v);
