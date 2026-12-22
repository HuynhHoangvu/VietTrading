import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import { AccountProvider } from "@/lib/account";
import { DemoBar } from "@/components/layout/demo-bar";
import { APP_NAME, APP_TAGLINE } from "@/lib/config";
import { THEME_SCRIPT } from "@/lib/theme";
import { THEME_COLOR } from "@/styles/theme-color";
import "@/styles/globals.css";

export const metadata: Metadata = { title: { default: APP_NAME, template: `%s | ${APP_NAME}` }, description: `${APP_TAGLINE}. Mọi số liệu là mô phỏng.` };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark }, { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light }] };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className="dark" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body className="flex min-h-dvh flex-col">
        <Providers>
          <AccountProvider>
            <DemoBar />
            {children}
          </AccountProvider>
        </Providers>
      </body>
    </html>
  );
}
