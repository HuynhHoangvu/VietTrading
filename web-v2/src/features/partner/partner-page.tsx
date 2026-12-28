"use client";
import { Copy } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useMyEntries } from "@/lib/api/commission";
import { type IbStatus, useApply, usePartnerMe } from "@/lib/api/partner";
import { ENTRY_KEY } from "@/features/staff/commission";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime, fmtMoney, fmtQty } from "@/lib/format";
import { tr } from "@/i18n/runtime";

export const IB_STATUS_KEY: Record<IbStatus, string> = {
  not_applied: "ui.partner.status.not_applied", pending: "ui.partner.status.pending", active: "ui.partner.status.active",
  suspended: "ui.partner.status.suspended", rejected: "ui.partner.status.rejected", terminated: "ui.partner.status.terminated",
};
const TONE: Record<IbStatus, "neutral" | "warn" | "up" | "down"> = { not_applied: "neutral", pending: "warn", active: "up", suspended: "warn", rejected: "down", terminated: "down" };
const REF_TONE = { registered: "neutral", qualified: "warn", rewarded: "up", void: "down" } as const;
const REF_KEY = { registered: "ui.partner.ref.registered", qualified: "ui.partner.ref.qualified", rewarded: "ui.partner.ref.rewarded", void: "ui.partner.ref.void" } as const;

export function PartnerPage() {
  const q = usePartnerMe();
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 md:p-6">
      <div><h1 className="text-xl font-bold">{tr("ui.partner.title")}</h1><p className="mt-0.5 text-sm text-muted">{tr("ui.partner.hint")}</p></div>
      <QueryView q={q} rows={3} render={(d) => (
        <>
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{tr("ui.partner.ibTitle")}</h2><Badge tone={TONE[d.ib_status]}>{tr(IB_STATUS_KEY[d.ib_status])}</Badge></div>
            <IbBody d={d} />
          </Card>
          {d.ib && <MyCommission />}
          <Card className="space-y-3">
            <div><h2 className="text-base font-semibold">{tr("ui.partner.traderTitle")}</h2><p className="text-sm text-muted">{tr("ui.partner.traderHint")}</p></div>
            <CodeRow label={tr("ui.partner.traderCode")} code={d.trader_code} />
            {d.referrals.length === 0 ? <p className="text-sm text-muted">{tr("ui.partner.noReferrals")}</p> : (
              <ul className="divide-y divide-line rounded-md border border-line px-3">{d.referrals.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span>{r.name}</span><span className="flex items-center gap-2"><span className="text-xs text-muted">{fmtDateTime(r.created_at)}</span><Badge tone={REF_TONE[r.status]}>{tr(REF_KEY[r.status])}</Badge></span></li>
              ))}</ul>
            )}
          </Card>
        </>
      )} />
    </div>
  );
}

function CodeRow({ label, code }: { label: string; code: string }) {
  const toast = useToast();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted">{label}</span><code className="rounded-md bg-bg-alt px-2 py-1 text-sm font-semibold tracking-wider">{code}</code>
      <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard?.writeText(code); toast({ title: tr("ui.partner.copied") }); }}><Copy className="size-3.5" aria-hidden />{tr("ui.partner.copy")}</Button>
    </div>
  );
}

function IbBody({ d }: { d: NonNullable<ReturnType<typeof usePartnerMe>["data"]> }) {
  const apply = useApply(), toast = useToast();
  const [msg, setMsg] = useState(""), [err, setErr] = useState("");
  const send = () => apply.mutate(msg.trim(), { onSuccess: () => { setMsg(""); toast({ title: tr("ui.partner.sent") }); }, onError: (e) => setErr(friendly(e).message) });
  if (d.ib_status === "active" && d.ib) return (
    <div className="space-y-2"><p className="text-sm">{tr("ui.partner.activeText")}</p><CodeRow label={tr("ui.partner.ibCode")} code={d.ib.referral_code} /><p className="text-sm text-muted">{tr("ui.partner.rebate", { rebate: d.ib.rebate_per_lot })}</p></div>
  );
  if (d.ib_status === "pending") return <p className="text-sm text-muted">{tr("ui.partner.pendingText", { at: fmtDateTime(d.applied_at) })}</p>;
  if (d.ib_status === "suspended") return <p className="text-sm text-muted">{tr("ui.partner.suspendedText")}</p>;
  if (d.ib_status === "terminated") return <p className="text-sm text-muted">{tr("ui.partner.terminatedText")}</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{d.ib_status === "rejected" ? tr("ui.partner.rejectedText", { reason: d.decision_reason ?? "—" }) : tr("ui.partner.applyText")}</p>
      <Field label={tr("ui.partner.message")} htmlFor="p-msg" error={err}><Input id="p-msg" value={msg} maxLength={500} onChange={(e) => { setMsg(e.target.value); setErr(""); }} autoComplete="off" /></Field>
      <Button loading={apply.isPending} onClick={send}>{tr("ui.partner.apply")}</Button>
    </div>
  );
}

function MyCommission() {
  const q = useMyEntries(true);
  return (
    <Card className="space-y-2">
      <h2 className="text-base font-semibold">{tr("ui.partner.commissionTitle")}</h2>
      <QueryView q={q} rows={2} empty={{ when: (d) => d.items.length === 0, title: tr("ui.partner.noCommission") }} render={(d) => (
        <ul className="divide-y divide-line rounded-md border border-line px-3">{d.items.slice(0, 20).map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span>#{e.trade_id} · {fmtQty(e.lots)} lots</span><span className="flex items-center gap-2 font-medium">{fmtMoney(e.amount, e.currency)}<Badge>{tr(ENTRY_KEY[e.status])}</Badge></span></li>
        ))}</ul>
      )} />
    </Card>
  );
}
