"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account";
import {
  useAdjustments, useDecideAdjustment, useOverview, useReconciliation, useRequestAdjustment, useTx, useTxs,
  type Adjustment, type Tx, type TxKind,
} from "@/lib/api/finance";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { can, selfApprovalReason } from "@/lib/permissions";
import { StaffPage, Stat } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
const ACC_KEY = {
  client_cash: "ui.staff.finance.acc.client_cash", client_cash_demo: "ui.staff.finance.acc.client_cash_demo", ib_wallet: "ui.staff.finance.acc.ib_wallet",
  demo_fund: "ui.staff.finance.acc.demo_fund", platform_clearing: "ui.staff.finance.acc.platform_clearing", platform_fees: "ui.staff.finance.acc.platform_fees", platform_pnl: "ui.staff.finance.acc.platform_pnl",
} as const;
const TX_KEY: Record<TxKind, string> = {
  deposit: "ui.staff.finance.tx.deposit", withdrawal: "ui.staff.finance.tx.withdrawal", pnl_settle: "ui.staff.finance.tx.pnl_settle",
  fee: "ui.staff.finance.tx.fee", commission_payout: "ui.staff.finance.tx.commission_payout", adjustment: "ui.staff.finance.tx.adjustment",
};
const CHECK_KEY = {
  unbalanced_transaction: "ui.staff.finance.check.unbalanced_transaction", funding_without_ledger: "ui.staff.finance.check.funding_without_ledger",
  funding_amount_mismatch: "ui.staff.finance.check.funding_amount_mismatch", period_without_ledger: "ui.staff.finance.check.period_without_ledger",
  period_amount_mismatch: "ui.staff.finance.check.period_amount_mismatch", negative_balance: "ui.staff.finance.check.negative_balance", payment: "ui.staff.finance.check.payment",
} as const;
const ADJ_KEY = { pending: "ui.staff.finance.adj.pending", posted: "ui.staff.finance.adj.posted", rejected: "ui.staff.finance.adj.rejected" } as const;
const accName = (k: string) => (k in ACC_KEY ? tr(ACC_KEY[k as keyof typeof ACC_KEY]) : k);
const checkName = (k: string) => (k in CHECK_KEY ? tr(CHECK_KEY[k as keyof typeof CHECK_KEY]) : k);

export function Finance() {
  const { roles: role } = useAccount(), request = can(role, "ledger.adjust.request");
  const ov = useOverview(), [kind, setKind] = useState<TxKind | "">(""), [open, setOpen] = useState<number | null>(null);
  const txs = useTxs(kind);
  return (
    <StaffPage title={tr("ui.staff.finance.title")} hint={tr("ui.staff.finance.hint")}>
      <QueryView q={ov} rows={3} render={(o) => (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Stat label={tr("ui.staff.finance.stat.tx")} value={o.transactions} />
            <Stat label={tr("ui.staff.finance.stat.unbalanced")} value={o.unbalanced} tone={o.unbalanced ? "down" : "up"} />
            <Stat label={tr("ui.staff.finance.stat.pending")} value={o.pending_adjustments} tone={o.pending_adjustments ? "warn" : undefined} />
          </div>
          <Card className="space-y-3">
            <div><h2 className="text-base font-semibold">{tr("ui.staff.finance.trial")}</h2><p className="text-sm text-muted">{tr("ui.staff.finance.trialHint")}</p></div>
            {Object.entries(o.zero_sum_broken).map(([c, v]) => <p key={c} role="alert" className="text-sm text-down">{tr("ui.staff.finance.broken", { currency: c, amount: v })}</p>)}
            {Object.keys(o.zero_sum_broken).length === 0 && <p className="text-sm text-up">{tr("ui.staff.finance.balancedOk")}</p>}
            <DataTable caption={tr("ui.staff.finance.trial")} rowKey={(r) => `${r.kind}-${r.currency}`} rows={o.trial_balance} cols={[
              { key: "k", label: tr("ui.staff.finance.colAccount"), primary: true, render: (r) => accName(r.kind) },
              { key: "c", label: tr("ui.staff.finance.colCurrency"), render: (r) => r.currency },
              { key: "n", label: tr("ui.staff.finance.colAccounts"), align: "right", render: (r) => r.accounts },
              { key: "b", label: tr("ui.staff.finance.colBalance"), align: "right", render: (r) => fmtMoney(r.balance, r.currency) },
            ]} />
          </Card>
        </div>
      )} />
      <Recon />
      <Card className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div><h2 className="text-base font-semibold">{tr("ui.staff.finance.txTitle")}</h2><p className="text-sm text-muted">{tr("ui.staff.finance.txHint")}</p></div>
          <Field label={tr("ui.staff.finance.filter")} htmlFor="fin-kind">
            <select id="fin-kind" value={kind} onChange={(e) => setKind(e.target.value as TxKind | "")} className={SELECT}>
              <option value="">{tr("ui.staff.finance.all")}</option>
              {(Object.keys(TX_KEY) as TxKind[]).map((k) => <option key={k} value={k}>{tr(TX_KEY[k])}</option>)}
            </select>
          </Field>
        </div>
        <QueryView q={txs} rows={4} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.finance.noTx") }} render={(list) => (
          <DataTable caption={tr("ui.staff.finance.txTitle")} rowKey={(t: Tx) => t.id} rows={list} cols={[
            { key: "i", label: tr("ui.staff.finance.colId"), primary: true, render: (t) => <button type="button" className="inline-flex min-h-11 items-center font-medium text-brand-text underline-offset-2 hover:underline md:min-h-0" onClick={() => setOpen(t.id)}>#{t.id} · {tr(TX_KEY[t.kind])}</button> },
            { key: "d", label: tr("ui.staff.finance.colDesc"), hideCard: true, render: (t) => t.description ?? refText(t) },
            { key: "v", label: tr("ui.staff.finance.colVolume"), align: "right", render: (t) => fmtMoney(t.volume, t.currency ?? "USD") },
            { key: "t", label: tr("ui.staff.finance.colTime"), render: (t) => fmtDateTime(t.created_at) },
          ]} />
        )} />
      </Card>
      <Adjustments request={request} />
      {open !== null && <TxDialog id={open} onClose={() => setOpen(null)} />}
    </StaffPage>
  );
}

/** Bút toán tự sinh không có mô tả thì ghi nguồn tạo ra nó. */
const REF_KEY: Record<string, string> = { trade: "ui.staff.finance.refTrade", position: "ui.staff.finance.refPosition", funding_request: "ui.staff.finance.refFunding" };
const refText = (t: Tx) => { const k = REF_KEY[t.ref_type ?? ""]; return k ? tr(k, { id: t.ref_id }) : "—"; };

function Recon() {
  const q = useReconciliation();
  return (
    <Card className="space-y-3">
      <div><h2 className="text-base font-semibold">{tr("ui.staff.finance.recon")}</h2><p className="text-sm text-muted">{tr("ui.staff.finance.reconHint")}</p></div>
      <QueryView q={q} rows={2} render={(r) => r.ok ? <p className="text-sm text-up">{tr("ui.staff.finance.reconOk")}</p> : (
        <div className="space-y-2">
          <p role="alert" className="text-sm font-medium text-down">{tr("ui.staff.finance.reconBad", { n: r.findings.length })}</p>
          <ul className="space-y-2">{r.findings.map((f, i) => (
            <li key={i} className="rounded-md border border-line p-2 text-sm"><p className="font-medium">{checkName(f.check)}{f.ref !== null ? ` · ${tr("ui.staff.finance.ref", { ref: f.ref })}` : ""}</p><p className="text-xs text-muted">{f.detail}</p></li>
          ))}</ul>
        </div>
      )} />
    </Card>
  );
}

function TxDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useTx(id);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.finance.txDetail", { id })} description={tr("ui.staff.finance.txDetailHint")} className="max-h-[90dvh] overflow-y-auto">
        <QueryView q={q} rows={3} render={(t) => (
          <div className="space-y-3">
            <p className="text-sm">{tr(TX_KEY[t.kind])}{t.description ? ` · ${t.description}` : ""}</p>
            <p className="break-all text-xs text-muted">{tr("ui.staff.finance.key")}: {t.idempotency_key}</p>
            <DataTable caption={tr("ui.staff.finance.txDetail", { id })} rowKey={(e) => e.id} rows={t.entries} cols={[
              { key: "a", label: tr("ui.staff.finance.colAccount"), primary: true, render: (e) => <span>{accName(e.account_kind)}{e.owner_email ? ` · ${e.owner_email}` : ""}</span> },
              { key: "m", label: tr("ui.staff.finance.colAmount"), align: "right", render: (e) => <span className={Number(e.amount) < 0 ? "text-down" : "text-up"}>{fmtMoney(e.amount, e.currency)}</span> },
            ]} />
          </div>
        )} />
        <div className="mt-4 flex justify-end"><DialogClose asChild><Button variant="outline">{tr("ui.staff.finance.close")}</Button></DialogClose></div>
      </DialogContent>
    </Dialog>
  );
}

function Adjustments({ request }: { request: boolean }) {
  const { roles: role, user } = useAccount(), decide = can(role, "ledger.adjust.decide"), toast = useToast();
  const q = useAdjustments(), ask = useRequestAdjustment(), act = useDecideAdjustment();
  const [f, setF] = useState({ user_id: "", target_kind: "client_cash" as Adjustment["target_kind"], counter_kind: "platform_clearing" as Adjustment["counter_kind"], amount: "", reason: "" });
  const [why, setWhy] = useState(""), [err, setErr] = useState("");
  const send = () => {
    if (!/^\d+$/.test(f.user_id)) { setErr(tr("ui.staff.finance.userInvalid")); return; }
    if (!/^-?\d+(\.\d{1,8})?$/.test(f.amount) || Number(f.amount) === 0) { setErr(tr("ui.staff.finance.amountInvalid")); return; }
    if (f.reason.trim().length < 3) { setErr(tr("ui.staff.finance.reasonNeeded")); return; }
    ask.mutate({ ...f, user_id: Number(f.user_id), currency: "USD", reason: f.reason.trim() }, {
      onSuccess: () => { toast({ title: tr("ui.staff.finance.sent") }); setF({ ...f, amount: "", reason: "" }); setErr(""); },
      onError: (e) => setErr(friendly(e).message),
    });
  };
  const go = (id: number, decision: "approve" | "reject") => act.mutate({ id, decision, reject_reason: why.trim() || undefined }, {
    onSuccess: () => toast({ title: tr("ui.staff.finance.decided") }), onError: (e) => toast({ title: tr("ui.staff.finance.failed"), description: friendly(e).message }),
  });
  return (
    <Card className="space-y-3">
      <div><h2 className="text-base font-semibold">{tr("ui.staff.finance.adjTitle")}</h2><p className="text-sm text-muted">{tr("ui.staff.finance.adjHint")}</p></div>
      {request && (
        <div className="space-y-2 rounded-md border border-line p-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={tr("ui.staff.finance.userId")} htmlFor="fa-user"><Input id="fa-user" inputMode="numeric" value={f.user_id} onChange={(e) => { setF({ ...f, user_id: e.target.value }); setErr(""); }} /></Field>
            <Field label={tr("ui.staff.finance.target")} htmlFor="fa-target"><select id="fa-target" value={f.target_kind} onChange={(e) => setF({ ...f, target_kind: e.target.value as Adjustment["target_kind"] })} className={SELECT}><option value="client_cash">{tr(ACC_KEY.client_cash)}</option><option value="ib_wallet">{tr(ACC_KEY.ib_wallet)}</option></select></Field>
            <Field label={tr("ui.staff.finance.counter")} htmlFor="fa-counter"><select id="fa-counter" value={f.counter_kind} onChange={(e) => setF({ ...f, counter_kind: e.target.value as Adjustment["counter_kind"] })} className={SELECT}><option value="platform_clearing">{tr(ACC_KEY.platform_clearing)}</option><option value="platform_fees">{tr(ACC_KEY.platform_fees)}</option><option value="platform_pnl">{tr(ACC_KEY.platform_pnl)}</option></select></Field>
            <Field label={tr("ui.staff.finance.amount")} htmlFor="fa-amount"><Input id="fa-amount" inputMode="decimal" value={f.amount} onChange={(e) => { setF({ ...f, amount: e.target.value }); setErr(""); }} /></Field>
          </div>
          <Field label={tr("ui.staff.finance.reason")} htmlFor="fa-reason"><Input id="fa-reason" value={f.reason} maxLength={255} autoComplete="off" onChange={(e) => { setF({ ...f, reason: e.target.value }); setErr(""); }} /></Field>
          {err && <p role="alert" className="text-sm text-down">{err}</p>}
          <Button loading={ask.isPending} onClick={send}>{tr("ui.staff.finance.send")}</Button>
        </div>
      )}
      {decide && <Field label={tr("ui.staff.finance.rejectReason")} htmlFor="fa-why"><Input id="fa-why" value={why} maxLength={255} autoComplete="off" onChange={(e) => setWhy(e.target.value)} /></Field>}
      <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.finance.noAdj") }} render={(list) => (
        <ul className="space-y-2">{list.map((a) => {
          const own = a.requested_by === user?.id;
          return (
            <li key={a.id} className="space-y-1 rounded-md border border-line p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{a.email} · {accName(a.target_kind)} · <span className={Number(a.amount) < 0 ? "text-down" : "text-up"}>{fmtMoney(a.amount, a.currency)}</span></p>
                <Badge tone={a.status === "posted" ? "up" : a.status === "rejected" ? "down" : "warn"}>{tr(ADJ_KEY[a.status])}</Badge>
              </div>
              <p className="text-xs text-muted">{a.reason} · {fmtDateTime(a.requested_at)}{a.reject_reason ? ` · ${a.reject_reason}` : ""}</p>
              {decide && a.status === "pending" && (
                <div className="flex gap-2">
                  <Button size="sm" disabled={own} title={own ? selfApprovalReason() : undefined} loading={act.isPending} onClick={() => go(a.id, "approve")}>{tr("ui.staff.finance.approve")}</Button>
                  <Button size="sm" variant="outline" disabled={own || why.trim().length < 3} title={own ? selfApprovalReason() : undefined} onClick={() => go(a.id, "reject")}>{tr("ui.staff.finance.reject")}</Button>
                </div>
              )}
            </li>
          );
        })}</ul>
      )} />
    </Card>
  );
}
