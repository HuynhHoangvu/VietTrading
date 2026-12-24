"use client";
import { useTranslations } from "next-intl";
import { MIN_LEN, type Rule } from "./password";

/** Nhãn quy tắc và độ mạnh mật khẩu theo ngôn ngữ hiện tại (logic kiểm vẫn ở password.ts). */
export function usePasswordText() {
  const t = useTranslations("auth.password");
  return { rule: (r: Rule) => t(`rules.${r.id}`, { n: MIN_LEN }), strength: (n: number) => (n < 1 ? "" : t(`strength.${n}`)), ok: t("ok"), notOk: t("notOk"), requirements: t("requirements"), strengthLabel: t("strengthLabel") };
}
