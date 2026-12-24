"use client";
import { Hint } from "@/components/ui/hint";
import { useRef, useState } from "react";
import { AccountCard } from "@/features/account/summary-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NumberField } from "@/components/ui/number-field";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { LivePanel } from "@/features/payments/live-panel";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { accountMode, isLiveAccount, useAccount } from "@/lib/account";
import { useCreateFunding, useFunding, useLedger } from "@/lib/api/hooks";
import { friendly } from "@/lib/api/problem";
import type { components } from "@/lib/api/schema";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { dec } from "@/lib/money";
import { denyReason } from "@/lib/permissions";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { pnlClass } from "@/features/account/summary-card";
import { tr, trMap } from "@/i18n/runtime";

const STATUS: Record<components["schemas"]["FundingStatus"], [string, "warn" | "up" | "down" | "neutral"]> = { pending: ["ui.wallet.page.status.pending", "warn"], approved: ["ui.wallet.page.status.approved", "up"], completed: ["ui.wallet.page.status.completed", "up"], rejected: ["ui.wallet.page.status.rejected", "down"], cancelled: ["ui.wallet.page.status.cancelled", "neutral"] };
const KIND_LABEL: Record<string, string> = trMap({ deposit: "ui.wallet.page.kind.deposit", withdrawal: "ui.wallet.page.kind.withdrawal", pnl_settle: "ui.wallet.page.kind.pnl_settle", fee: "ui.wallet.page.kind.fee", commission_payout: "ui.wallet.page.kind.commission_payout", adjustment: "ui.wallet.page.kind.adjustment" });

export default function Wallet() {
  const { account, accounts, role, setAccountId } = useAccount();
  const why = denyReason(role, "portal.wallet");
  if (why) return <div className="p-4"><p role="alert" className="rounded-md border border-line p-4 text-sm">{why}</p></div>;
  const live = isLiveAccount(account), hasLive = accounts.some(isLiveAccount) && accounts.some((a) => !isLiveAccount(a));  // chỉ có một loại tài khoản thì không cần chuyển
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 md:p-6">
      <h1 className="text-xl font-bold">{live ? tr("ui.wallet.page.viLiveThanhToan") : tr("ui.wallet.page.viDemo")}</h1>
      {hasLive && (
        <Tabs value={accountMode(account)} onValueChange={(m) => { const a = accounts.find((x) => accountMode(x) === m); if (a) setAccountId(a.id); }}>
          <TabsList aria-label={tr("ui.wallet.page.loaiTaiKhoan")}><TabsTrigger value="demo">Demo</TabsTrigger><TabsTrigger value="live">Live</TabsTrigger></TabsList>
        </Tabs>
      )}
      {live ? <LivePanel /> : <AccountCard title={tr("ui.wallet.page.taiKhoanDemo", { p1: account?.id ?? "" })} />}
      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <FundingForm live={live} />
        <Card><h2 className="mb-3 text-sm font-semibold">{tr("ui.wallet.page.yeuCauNapRut")}</h2><Requests /></Card>
      </div>
      <Card><h2 className="mb-3 text-sm font-semibold">{tr("ui.wallet.page.saoKe")}</h2><Statement /></Card>
    </div>
  );
}

function FundingForm({ live }: { live: boolean }) {
  const { account } = useAccount(), toast = useToast();
  const [kind0, setKind] = useState<"deposit" | "withdrawal">("deposit"), [amount, setAmount] = useState("");
  const op = useRef(new IdempotentOp());
  const m = useCreateFunding(account?.id ?? 0);
  const kind = live ? "withdrawal" : kind0; // tài khoản Live nạp qua cổng, chỉ tạo yêu cầu rút ở đây
  const amt = dec(amount), bad = !amt || amt.lte(0);
  const submit = () => {
    const body = { account_id: account!.id, kind, amount: amt!.toFixed(2) };
    m.mutate({ body, key: op.current.keyFor(body) }, {
      onSuccess: () => { op.current.settle(); setAmount(""); toast({ title: tr("ui.wallet.page.daGuiYeuCau"), description: tr("ui.wallet.page.nhanVienSeDuyet") }); },
      onError: (e) => { op.current.settle(e); toast({ title: tr("ui.wallet.page.chuaGuiDuocYeu"), description: friendly(e).message, tone: "error" }); },
    });
  };
  const fe = friendly(m.error).fields;
  return (
    <Card>
      <h2 className="mb-1 text-sm font-semibold">{live ? tr("ui.wallet.page.taoYeuCauRut") : tr("ui.wallet.page.taoYeuCauNap")} <Hint text={tr("ui.wallet.page.yeuCauDiVao")} /></h2>
      <p className="mb-3 text-xs text-muted">{live ? tr("ui.wallet.page.coNhanVienDuyet") : tr("ui.wallet.page.coNhanVienDuyet2")}</p>
      {!live && <div role="radiogroup" aria-label={tr("ui.wallet.page.loaiYeuCau")} className="mb-3 grid grid-cols-2 gap-1 rounded-md bg-bg-alt p-1">
        {(["deposit", "withdrawal"] as const).map((k) => <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={`min-h-11 rounded text-sm font-medium md:min-h-9 ${kind === k ? "bg-bg text-brand-text shadow-sm ring-1 ring-line" : "text-muted"}`}>{k === "deposit" ? tr("ui.wallet.page.nap") : tr("ui.wallet.page.rut")}</button>)}
      </div>}
      <NumberField id="funding-amount" label={tr("ui.wallet.page.soTienUsd")} value={amount} onChange={setAmount} step="100" min="100" error={fe.amount} placeholder="0.00" />
      <Button className="mt-3 w-full" onClick={submit} loading={m.isPending} disabled={bad || !account}>{tr("ui.wallet.page.guiYeuCau")} {kind === "deposit" ? tr("ui.wallet.page.nap2") : tr("ui.wallet.page.rut2")}</Button>
      {bad && <p className="mt-1 text-xs text-muted">{tr("ui.wallet.page.nhapSoTienLon")}</p>}
    </Card>
  );
}

function Requests() {
  const q = useFunding();
  return <QueryView q={q} empty={{ when: (d) => d.items.length === 0, title: tr("ui.wallet.page.chuaCoYeuCau"), hint: tr("ui.wallet.page.yeuCauNapRut2") }} render={(d) => (
    <ul className="divide-y divide-line">
      {d.items.map((f) => { const [label, tone] = STATUS[f.status]; return (
        <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <div><p className="font-medium">{f.kind === "deposit" ? tr("ui.wallet.page.nap") : tr("ui.wallet.page.rut")} {fmtMoney(f.amount, f.currency ?? "USD")}</p><p className="text-xs text-muted">{fmtDateTime(f.requested_at)}{f.decided_by_name ? ` · ${f.decided_by_name}` : ""}</p>{f.reject_reason && <p className="text-xs text-down">{tr("ui.wallet.page.lyDoTuChoi", { reject_reason: f.reject_reason })}</p>}</div>
          <Badge tone={tone}>{tr(label)}</Badge>
        </li>); })}
    </ul>
  )} />;
}

function Statement() {
  const { account } = useAccount();
  const q = useLedger(account?.id), live = isLiveAccount(account);
  return <QueryView q={q} empty={{ when: (d) => d.items.length === 0, title: tr("ui.wallet.page.chuaCoButToan"), hint: live ? tr("ui.wallet.page.butToanNapTien") : tr("ui.wallet.page.bamNhanTienAo") }} render={(d) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-2 font-medium">{tr("ui.wallet.page.thoiGian")}</th><th className="pr-2 font-medium">{tr("ui.wallet.page.loai")}</th><th className="pr-2 font-medium">{tr("ui.wallet.page.moTa")}</th><th className="text-right font-medium">{tr("ui.wallet.page.soTien")}</th></tr></thead>
        <tbody className="divide-y divide-line">
          {d.items.map((e) => <tr key={e.id}><td className="whitespace-nowrap py-2 pr-2 text-xs text-muted">{fmtDateTime(e.created_at)}</td><td className="pr-2">{KIND_LABEL[e.kind] ?? e.kind}</td><td className="pr-2 text-muted">{e.description}</td><td className={`text-right tabular-nums ${pnlClass(e.amount)}`}>{fmtMoney(e.amount)}</td></tr>)}
        </tbody>
      </table>
    </div>
  )} />;
}
