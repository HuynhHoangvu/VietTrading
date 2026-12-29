"use client";
import { Card } from "@/components/ui/card";
import { Hint, HINTS, type HintId } from "@/components/ui/hint";
import { QueryView } from "@/components/ui/states";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { isLiveAccount, useAccount } from "@/lib/account";
import { useSummary } from "@/lib/api/hooks";
import { dec } from "@/lib/money";
import { fmtMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MarginBar } from "./margin-bar";
import { FundButton } from "./fund-button";
import { tr } from "@/i18n/runtime";

export const pnlClass = (v: string | null | undefined) => { const d = dec(v); return !d || d.isZero() ? "" : d.gt(0) ? "text-up" : "text-down"; };
export const signed = (v: string | null | undefined) => { const d = dec(v); return d && d.gt(0) ? `+${fmtMoney(v)}` : fmtMoney(v); };

export function Stat({ label, value, className, row, hint }: { label: string; value: string; className?: string; row?: boolean; hint?: HintId }) {
  if (row) return <div className="flex items-baseline justify-between gap-2"><dt className="text-xs text-muted">{label}{hint && <Hint text={HINTS[hint]} className="ml-1" />}</dt><dd className={cn("text-xs font-semibold tabular-nums", className)}>{value}</dd></div>;
  return <div><dt className="text-xs text-muted">{label}{hint && <Hint text={HINTS[hint]} className="ml-1" />}</dt><dd className={cn("text-sm font-semibold tabular-nums", className)}>{value}</dd></div>;
}

/** Số dư, equity, ký quỹ và mức ký quỹ của tài khoản đang chọn. */
export function SummaryCard({ poll = false, compact = false }: { poll?: boolean; compact?: boolean }) {
  const { account } = useAccount();
  const q = useSummary(account?.id, poll);
  return (
    <QueryView q={q} rows={2} render={(s) => (
      <div className={compact ? "space-y-2" : "space-y-4"}>
        {!compact && (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><p className="text-xs text-muted">{isLiveAccount(account) ? tr("ui.account.summaryCard.soDuThanhToan") : tr("ui.account.summaryCard.soDuTienAo")}</p><p className="text-3xl font-bold tabular-nums" data-testid="balance">{fmtMoney(s.balance, s.currency)}</p></div>
            {isLiveAccount(account) ? <Button asChild><Link href="/wallet">{tr("ui.account.summaryCard.napTien")}</Link></Button> : <FundButton />}
          </div>
        )}
        <dl className={compact ? "space-y-1.5" : "grid grid-cols-2 gap-3 sm:grid-cols-4"}>
          {compact && <Stat row label={tr("ui.account.summaryCard.soDu")} value={fmtMoney(s.balance, s.currency)} />}
          <Stat row={compact} hint="Equity" label={tr("ui.account.summaryCard.vonThuc")} value={fmtMoney(s.equity, s.currency)} />
          <Stat row={compact} label={tr("ui.account.summaryCard.laiLoChuaChot")} value={signed(s.unrealized_pnl)} className={pnlClass(s.unrealized_pnl)} />
          <Stat row={compact} hint="marginUsed" label={tr("ui.account.summaryCard.kyQuyDangDung")} value={fmtMoney(s.margin_used, s.currency)} />
          <Stat row={compact} hint="freeMargin" label={tr("ui.account.summaryCard.kyQuyKhaDung")} value={fmtMoney(s.free_margin, s.currency)} />
        </dl>
        {s.prices_complete === false && <p className="text-xs text-ref">{tr("ui.account.summaryCard.motSoViThe")}</p>}
        <MarginBar compact={compact} level={s.margin_level} callLevel={s.margin_call_level} stopOut={s.stop_out_level} />
      </div>
    )} />
  );
}

export const AccountCard = ({ title = tr("ui.account.summaryCard.taiKhoanDemo"), ...p }: { title?: string; poll?: boolean; compact?: boolean }) => (
  <Card><h2 className="mb-3 text-sm font-semibold">{title}</h2><SummaryCard {...p} /></Card>
);
