import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import type { Locale } from "@/i18n/config";
import { LocaleSync } from "@/i18n/locale-sync";
import { AccountProvider } from "@/lib/account";
import { DemoBar } from "@/components/layout/demo-bar";
import { APP_NAME } from "@/lib/config";
import { THEME_SCRIPT } from "@/lib/theme";
import { THEME_COLOR } from "@/styles/theme-color";
import "@/styles/globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("shell");
  return { title: { default: APP_NAME, template: `%s | ${APP_NAME}` }, description: t("metaDescription") };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark }, { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light }] };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  return (
    <html lang={locale} className="dark" suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col">
        {/* Đặt trong body, không đặt trong head: webpack gỡ thẻ script khỏi head lúc React đang gắn vào, đôi khi gây lỗi #418 và vẽ lại cả trang. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <NextIntlClientProvider locale={locale} messages={messages}>
          <LocaleSync locale={locale as Locale} />
          <Providers>
            <AccountProvider>
              <DemoBar />
              {children}
            </AccountProvider>
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
