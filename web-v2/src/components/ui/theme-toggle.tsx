"use client";
import { Moon, Sun } from "lucide-react";
import { setTheme, useTheme } from "@/lib/theme";
import { tr } from "@/i18n/runtime";

/** Nút đổi sáng/tối dùng chung (thanh trên và trang đăng nhập). */
export function ThemeToggle() {
  const theme = useTheme();
  return (
    <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={theme === "dark" ? tr("ui.ui.themeToggle.chuyenSangGiaoDien") : tr("ui.ui.themeToggle.chuyenSangGiaoDien2")} className="inline-flex size-11 items-center justify-center rounded-md text-fg hover:bg-brand-soft md:size-8">
      {theme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
    </button>
  );
}
