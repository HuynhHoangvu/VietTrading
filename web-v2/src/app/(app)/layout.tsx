"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { LoadingState } from "@/components/ui/states";
import { bootstrap, reloadMe, useSession } from "@/lib/auth/session";
import { setNotice } from "@/lib/notice";
import { useAccount } from "@/lib/account";
import { checkRoute } from "@/lib/permissions";

/** Cổng vào: chưa đăng nhập thì về /login; sai vai trò thì chuyển hướng kèm giải thích (bản đồ quyền một nơi). */
export default function AppLayout({ children }: { children: ReactNode }) {
  const s = useSession(), path = usePathname(), router = useRouter();
  const { roles, rolesReady } = useAccount();
  const decision = s.status === "authenticated" && rolesReady ? checkRoute(roles, path) : null;
  useEffect(() => { void bootstrap(); }, []);
  // Vai trò lấy từ /me, làm mới định kỳ (không tin dữ liệu lưu phía máy).
  useEffect(() => { const t = setInterval(() => void reloadMe(), 5 * 60_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (s.status === "anonymous") router.replace(`/login?next=${encodeURIComponent(path)}`);
    if (decision && !decision.allowed) { setNotice(decision.message); router.replace(decision.redirectTo); }
  }, [s.status, decision, path, router]);
  if (s.status !== "authenticated" || !decision?.allowed) return <main className="p-4"><LoadingState rows={3} /></main>;
  return <AppShell>{children}</AppShell>;
}
