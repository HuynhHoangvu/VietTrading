import { CandlestickChart, LineChart, ShieldCheck, Wallet } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { LanguageToggle } from "@/components/ui/language-toggle";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { APP_NAME } from "@/lib/config";

const POINTS = [
  { icon: CandlestickChart, key: "contracts" },
  { icon: LineChart, key: "charts" },
  { icon: Wallet, key: "wallet" },
  { icon: ShieldCheck, key: "ledger" },
] as const;

/** Khung dùng chung cho đăng nhập và đăng ký: bên trái giới thiệu (ẩn trên điện thoại), bên phải là biểu mẫu. */
export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  const t = useTranslations("auth.shell"), ts = useTranslations("shell");
  return (
    <main className="relative grid flex-1 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="fixed right-2 top-2 z-20 flex items-center gap-1"><LanguageToggle /><ThemeToggle /></div>
      <aside className="hidden flex-col justify-between border-r border-line bg-bg-alt p-10 md:flex" aria-label={t("intro")}>
        <div>
          <p className="text-2xl font-bold text-brand-text">{APP_NAME}</p>
          <p className="mt-1 text-sm text-muted">{ts("tagline")}</p>
          <ul className="mt-12 space-y-6">
            {POINTS.map(({ icon: Icon, key }) => (
              <li key={key} className="flex gap-3">
                <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand-text"><Icon className="size-5" aria-hidden /></span>
                <span><span className="block text-sm font-semibold">{t(`points.${key}.title`)}</span><span className="block text-sm text-muted">{t(`points.${key}.text`)}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-muted">{t("demoNote")}</p>
      </aside>
      <section className="flex flex-col justify-center px-4 py-10 md:px-12">
        <div className="mx-auto w-full max-w-sm">
          <p className="mb-6 text-center text-xl font-bold text-brand-text md:hidden">{APP_NAME}</p>
          <h1 className="text-2xl font-bold">{title}</h1>
          <p className="mt-1 text-sm text-muted">{subtitle}</p>
          <div className="mt-6 space-y-4">{children}</div>
          <div className="mt-6 text-center text-sm text-muted">{footer}</div>
          <p className="mt-8 text-center text-xs text-muted md:hidden">{t("demoNote")}</p>
        </div>
      </section>
    </main>
  );
}
