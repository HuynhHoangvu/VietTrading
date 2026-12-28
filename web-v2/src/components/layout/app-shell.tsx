"use client";
import { ArrowLeftRight, BarChart3, ChartColumn, ClipboardList, Ellipsis, Home, LogOut, Network, ScrollText, Shield, User, Users, Wallet, X, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { isLiveAccount, useAccount } from "@/lib/account";
import { useSession } from "@/lib/auth/session";
import { logout } from "@/lib/auth/session";
import { APP_NAME } from "@/lib/config";
import { useFeedStatus } from "@/lib/feed/hooks";
import { setNotice, useNotice } from "@/lib/notice";
import { isStaff, navFor, roleLabel } from "@/lib/permissions";
import { AREA_OF, areaLabel, navForWorkspace, WORKSPACE_IDS, workspaceLabel, workspacesOf, type Area, type WorkspaceId } from "@/lib/permissions/workspaces";
import { LanguageToggle } from "@/components/ui/language-toggle";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = { home: Home, chart: BarChart3, swap: ArrowLeftRight, wallet: Wallet, user: User, users: Users, shield: Shield, list: ClipboardList, tree: Network, bars: ChartColumn, log: ScrollText };

function FeedDot() {
  const s = useFeedStatus(), t = useTranslations("shell.feed");
  const m = { open: ["bg-up", t("open")], connecting: ["bg-ref", t("connecting")], retrying: ["bg-down", t("retrying")], idle: ["bg-muted", t("idle")], paused: ["bg-muted", t("paused")] }[s];
  return <span role="img" aria-label={m[1]} title={m[1]} className="inline-flex size-11 items-center justify-center md:size-8"><span className={cn("size-2.5 rounded-full", m[0])} /></span>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname(), router = useRouter(), { role, roles, user, accounts, account, setAccountId } = useAccount(), t = useTranslations("shell");
  const wss = workspacesOf(roles), [pick, setPick] = useState<string | null>(() => { try { return localStorage.getItem("workspace"); } catch { return null; } });
  const ws = (wss.find((w) => w === pick) ?? wss[0]) as WorkspaceId | undefined;
  const notice = useNotice();
  const [more, setMore] = useState(false);
  const items = ws && wss.length > 1 ? navForWorkspace(roles, ws) : navFor(roles), trade = /^\/trade\/[^/]+/.test(path);
  // Mục khớp đường dẫn dài nhất mới sáng (/staff không sáng khi đang ở /staff/queue).
  const best = items.map((n) => n.href).filter((h) => path === h || path.startsWith(h + "/")).sort((a, b) => b.length - a.length)[0];
  const active = (h: string) => h === best;
  const { status } = useSession(), bar = status === "authenticated" && isLiveAccount(account); // thanh Live chỉ có với tài khoản live: không chừa chỗ trống khi không có
  return (
    <div style={{ "--bar-h": bar ? "2.25rem" : "0rem" } as React.CSSProperties} className={cn("flex flex-1 flex-col lg:flex-row", trade && "lg:h-below-demo lg:flex-none lg:flex-col lg:overflow-hidden")}>
      <nav aria-label={t("mainMenu")} className={cn("sticky top-[var(--bar-h)] hidden h-below-demo w-[72px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-line bg-bg-alt py-3", !trade && "lg:flex")}>
        <Link href="/" aria-label={APP_NAME} className="mb-2 flex size-10 items-center justify-center rounded-lg bg-brand text-sm font-bold text-on-brand">{APP_NAME.slice(0, 1)}</Link>
        {items.map((n) => { const I = ICONS[n.icon] ?? Home; return (
          <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined} className={cn("flex min-h-11 w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-md text-[11px] font-medium", active(n.href) ? "bg-brand-soft text-brand-text" : "text-muted hover:bg-brand-soft")}>
            <I className="size-5 shrink-0" aria-hidden />{n.label}
          </Link>); })}
      </nav>
      <div className={cn("flex min-w-0 flex-1 flex-col pb-16 lg:pb-0", trade && "lg:min-h-0")}>
        <header className={cn("flex min-h-12 items-center justify-between gap-2 border-b border-line bg-bg px-3", trade && "lg:min-h-10")}>
          <span className={cn("truncate text-sm font-semibold text-brand-text lg:hidden", wss.length > 1 && "max-sm:invisible max-sm:w-0")}>{APP_NAME}</span>
          {trade
            ? <nav aria-label={t("mainMenuTop")} className="hidden items-center gap-1 lg:flex"><span className="mr-2 text-sm font-semibold text-brand-text">{APP_NAME}</span>{items.map((n) => <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined} className={cn("rounded-sm px-2 py-1 text-xs font-medium", active(n.href) ? "bg-brand-soft text-brand-text" : "text-muted hover:text-fg")}>{n.label}</Link>)}</nav>
            : isStaff(role) ? <span className="hidden text-sm text-muted lg:inline">{t("roleHint", { name: user?.full_name ?? "", role: role ? roleLabel(role) : "" })}</span> : <span aria-hidden />}
          <div className="flex min-w-0 items-center gap-1">
            {accounts.length > 1 && (
              <select aria-label={t("tradingAccount")} value={account?.id} onChange={(e) => setAccountId(Number(e.target.value))} className="min-h-11 min-w-0 max-w-[6.5rem] rounded-md border border-line bg-bg px-2 text-sm sm:max-w-none md:min-h-8">
                {accounts.map((a) => <option key={a.id} value={a.id}>{isLiveAccount(a) ? t("live") : t("demo")} #{a.id} ({a.currency})</option>)}
              </select>
            )}
            {account && accounts.length === 1 && <span className="hidden px-2 text-xs text-muted sm:inline">{isLiveAccount(account) ? t("liveAccount") : t("demoAccount")} #{account.id}</span>}
            {ws && wss.length > 1 && (
              <select aria-label={t("workspace")} value={ws} onChange={(e) => { const w = e.target.value as WorkspaceId; setPick(w); try { localStorage.setItem("workspace", w); } catch { /* bỏ qua */ } const first = navForWorkspace(roles, w)[0]; if (first) router.push(first.href); }}
                className="min-h-11 min-w-0 max-w-40 rounded-md border border-line bg-bg px-2 text-sm md:min-h-8">
                {(["portal", "backoffice", "system"] as Area[]).map((a) => { const list = WORKSPACE_IDS.filter((w) => AREA_OF[w] === a && wss.includes(w)); return list.length ? <optgroup key={a} label={areaLabel(a)}>{list.map((w) => <option key={w} value={w}>{workspaceLabel(w)}</option>)}</optgroup> : null; })}
              </select>
            )}
            <FeedDot />
            <LanguageToggle />
            <ThemeToggle />
            <button onClick={() => void logout()} aria-label={t("logout")} title={t("logout")} className="inline-flex size-11 items-center justify-center rounded-md hover:bg-brand-soft md:size-8"><LogOut className="size-4" aria-hidden /></button>
          </div>
        </header>
        {notice && (
          <p role="status" className="flex items-start justify-between gap-2 border-b border-line bg-brand-soft px-3 py-2 text-sm">
            <span>{notice}</span>
            <button onClick={() => setNotice(null)} aria-label={t("closeNotice")} className="-my-2 -mr-2 inline-flex size-11 shrink-0 items-center justify-center"><X className="size-4" aria-hidden /></button>
          </p>
        )}
        <main id="main" className={cn("min-w-0 flex-1", trade && "lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden")}>{children}</main>
        {!trade && <footer data-testid="sim-footer" className="border-t border-line px-3 py-2 text-center text-[11px] text-muted"><span className="font-semibold text-fg">{APP_NAME}</span> · {t("simNotice")}</footer>}
      </div>
      <nav aria-label={t("quickNav")} className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-bg pb-[env(safe-area-inset-bottom)] lg:hidden">
        {(items.length > 5 ? items.slice(0, 4) : items).map((n) => { const I = ICONS[n.icon] ?? Home, main = n.href === "/trade"; return (
          <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined} className={cn("flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium", active(n.href) ? "text-brand-text" : "text-muted")}>
            {main ? <span className="-mt-5 flex size-12 items-center justify-center rounded-full border-4 border-bg bg-brand text-on-brand"><I className="size-5" aria-hidden /></span> : <I className="size-5" aria-hidden />}{n.label}
          </Link>); })}
        {items.length > 5 && (
          <button type="button" aria-haspopup="dialog" onClick={() => setMore(true)} className={cn("flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium", items.slice(4).some((n) => active(n.href)) ? "text-brand-text" : "text-muted")}>
            <Ellipsis className="size-5" aria-hidden />{t("more")}
          </button>
        )}
      </nav>
      <Dialog open={more} onOpenChange={setMore}>
        <DialogContent title={t("more")} side="bottom">
          <nav aria-label={t("moreMenu")} className="grid grid-cols-3 gap-2">
            {items.slice(4).map((n) => { const I = ICONS[n.icon] ?? Home; return (
              <Link key={n.href} href={n.href} onClick={() => setMore(false)} aria-current={active(n.href) ? "page" : undefined} className={cn("flex min-h-20 flex-col items-center justify-center gap-1 rounded-md border border-line text-sm", active(n.href) && "bg-brand-soft text-brand-text")}>
                <I className="size-5" aria-hidden />{n.label}
              </Link>); })}
          </nav>
        </DialogContent>
      </Dialog>
    </div>
  );
}
