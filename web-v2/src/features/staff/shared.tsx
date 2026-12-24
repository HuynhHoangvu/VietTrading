"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import type { Customer, FundingStatus } from "@/lib/api/crm";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

export function StaffPage({ title, hint, actions, children, back }: { title: string; hint?: string; actions?: ReactNode; children: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-3 md:p-6">
      {back && <Link href={back.href} className="inline-flex min-h-11 items-center text-sm text-brand-text hover:underline md:min-h-0">← {back.label}</Link>}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="text-xl font-bold">{title}</h1>{hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}</div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export const FUNDING_STATUS: Record<FundingStatus, [string, "warn" | "up" | "down" | "neutral"]> = {
  pending: ["ui.staff.shared.status.pending", "warn"], approved: ["ui.staff.shared.status.approved", "up"], completed: ["ui.staff.shared.status.completed", "up"], rejected: ["ui.staff.shared.status.rejected", "down"], cancelled: ["ui.staff.shared.status.cancelled", "neutral"],
};
export const FundingStatusBadge = ({ s }: { s: FundingStatus }) => <Badge tone={FUNDING_STATUS[s][1]}>{tr(FUNDING_STATUS[s][0])}</Badge>;
export const KindLabel = ({ k }: { k: "deposit" | "withdrawal" }) => <span className={k === "deposit" ? "text-up" : "text-down"}>{k === "deposit" ? tr("ui.staff.shared.nap") : tr("ui.staff.shared.rut")}</span>;

const KYC: Record<Customer["kyc_status"], [string, "warn" | "up" | "down" | "neutral"]> = { none: ["ui.staff.shared.kyc.none", "neutral"], pending: ["ui.staff.shared.kyc.pending", "warn"], verified: ["ui.staff.shared.kyc.verified", "up"], rejected: ["ui.staff.shared.kyc.rejected", "down"] };
export const KycBadge = ({ s }: { s: Customer["kyc_status"] }) => <Badge tone={KYC[s][1]}>{tr(KYC[s][0])}</Badge>;
const RISK: Record<NonNullable<Customer["risk_level"]>, [string, "up" | "warn" | "down"]> = { low: ["ui.staff.shared.risk.low", "up"], medium: ["ui.staff.shared.risk.medium", "warn"], high: ["ui.staff.shared.risk.high", "down"] };
export const RiskBadge = ({ s }: { s?: Customer["risk_level"] }) => (s ? <Badge tone={RISK[s][1]}>{tr(RISK[s][0])}</Badge> : <span className="text-muted">—</span>);

export function Stat({ label, value, sub, href, tone }: { label: string; value: ReactNode; sub?: ReactNode; href?: string; tone?: "warn" | "up" | "down" }) {
  const body = (
    <Card className={cn("h-full p-3", href && "transition-colors hover:border-brand")}>
      <p className="text-xs text-muted">{label}</p>
      <p className={cn("mt-1 text-xl font-bold tabular-nums", tone === "warn" && "text-ref", tone === "up" && "text-up", tone === "down" && "text-down")}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
    </Card>
  );
  return href ? <Link href={href} className="block rounded-lg focus-visible:outline-2">{body}</Link> : body;
}

/** Trang trong menu nhân viên mà hợp đồng API chưa có endpoint: nói thẳng, không dựng số giả. */
export function NotReady({ title, what, endpoint }: { title: string; what: string; endpoint: string }) {
  return (
    <StaffPage title={title}>
      <EmptyState title={tr("ui.staff.shared.chuaCoDuLieu", { title })} hint={tr("ui.staff.shared.hopDongApiContracts", { what, endpoint })} />
    </StaffPage>
  );
}

export function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <nav aria-label={tr("ui.staff.shared.phanTrang")} className="flex items-center justify-end gap-2 text-sm">
      <button className="min-h-11 rounded-md border border-line px-3 disabled:opacity-50 md:min-h-8" disabled={page <= 1} onClick={() => onPage(page - 1)}>{tr("ui.staff.shared.truoc")}</button>
      <span className="tabular-nums text-muted">{tr("ui.staff.shared.trangDong", { page, pages, total })}</span>
      <button className="min-h-11 rounded-md border border-line px-3 disabled:opacity-50 md:min-h-8" disabled={page >= pages} onClick={() => onPage(page + 1)}>Sau</button>
    </nav>
  );
}
