"use client";
import { Plus } from "lucide-react";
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
  EDITABLE, useDecideParamChange, useParamChanges, useProducts, useRequestParamChange, useRiskLimits, useSetRiskLimit,
  type ParamChange, type Product, type RiskLimit,
} from "@/lib/api/products";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime, fmtQty, fmtRate } from "@/lib/format";
import { can, selfApprovalReason } from "@/lib/permissions";
import { StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
const FIELD_KEY: Record<(typeof EDITABLE)[number], string> = {
  margin_rate: "ui.staff.products.f.margin_rate", maintenance_rate: "ui.staff.products.f.maintenance_rate", min_qty: "ui.staff.products.f.min_qty",
  max_qty: "ui.staff.products.f.max_qty", qty_step: "ui.staff.products.f.qty_step", status: "ui.staff.products.f.status",
};
const STATUS_KEY = { active: "ui.staff.products.status.active", halted: "ui.staff.products.status.halted", delisted: "ui.staff.products.status.delisted" } as const;
const CH_KEY = { pending: "ui.staff.products.change.pending", applied: "ui.staff.products.change.applied", rejected: "ui.staff.products.change.rejected" } as const;
const SCOPE_KEY = { global: "ui.staff.products.scope.global", group: "ui.staff.products.scope.group", instrument: "ui.staff.products.scope.instrument" } as const;
const fieldName = (k: string) => (k in FIELD_KEY ? tr(FIELD_KEY[k as keyof typeof FIELD_KEY]) : k);
const fieldValue = (k: string, v: unknown) => (k === "status" ? (String(v) in STATUS_KEY ? tr(STATUS_KEY[v as keyof typeof STATUS_KEY]) : String(v)) : k.endsWith("_rate") ? fmtRate(String(v)) : fmtQty(String(v)));

export function Products() {
  const { roles: role } = useAccount(), edit = can(role, "catalog.edit"), limitsView = can(role, "risk.limits.view");
  const q = useProducts(), [target, setTarget] = useState<Product | null>(null);
  return (
    <StaffPage title={tr("ui.staff.products.title")} hint={tr("ui.staff.products.hint")}>
      <Changes />
      <Card className="space-y-3">
        <QueryView q={q} rows={5} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.products.empty") }} render={(items) => (
          <DataTable caption={tr("ui.staff.products.title")} rowKey={(p: Product) => p.id} rows={items} cols={[
            { key: "s", label: tr("ui.staff.products.symbol"), primary: true, render: (p) => <div><p className="font-medium">{p.symbol}</p><p className="text-xs text-muted">{p.name} · {p.grp}</p></div> },
            { key: "st", label: tr("ui.staff.products.f.status"), render: (p) => <Badge tone={p.status === "active" ? "up" : p.status === "halted" ? "warn" : "neutral"}>{tr(STATUS_KEY[p.status])}</Badge> },
            { key: "m", label: tr("ui.staff.products.f.margin_rate"), align: "right", render: (p) => fmtRate(p.margin_rate) },
            { key: "mt", label: tr("ui.staff.products.f.maintenance_rate"), align: "right", hideCard: true, render: (p) => fmtRate(p.maintenance_rate) },
            { key: "q", label: tr("ui.staff.products.qtyRange"), align: "right", hideCard: true, render: (p) => `${fmtQty(String(p.min_qty))} – ${fmtQty(String(p.max_qty))}` },
            { key: "a", label: "", align: "right", render: (p) => edit ? <Button size="sm" variant="outline" disabled={p.has_pending || p.status === "delisted"} title={p.has_pending ? tr("ui.staff.products.pendingNote") : undefined} onClick={() => setTarget(p)}>{tr("ui.staff.products.changeBtn")}</Button> : null },
          ]} />
        )} />
      </Card>
      {limitsView && <Limits products={q.data ?? []} />}
      {target && <ChangeDialog p={target} onClose={() => setTarget(null)} />}
    </StaffPage>
  );
}

function Changes() {
  const { roles: role, user } = useAccount(), approve = can(role, "catalog.approve");
  const q = useParamChanges(), m = useDecideParamChange(), toast = useToast();
  const go = (id: number, decision: "approve" | "reject") => m.mutate({ id, decision }, { onSuccess: () => toast({ title: tr("ui.staff.products.decided") }), onError: (e) => toast({ title: tr("ui.staff.products.failed"), description: friendly(e).message }) });
  return (
    <Card className="space-y-3">
      <div><h2 className="text-base font-semibold">{tr("ui.staff.products.changes")}</h2><p className="text-sm text-muted">{tr("ui.staff.products.changesHint")}</p></div>
      <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.products.noChanges") }} render={(list: ParamChange[]) => (
        <ul className="space-y-2">{list.map((c) => {
          const own = c.requested_by === user?.id;
          return (
            <li key={c.id} className="space-y-1 rounded-md border border-line p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{c.symbol}</p><Badge tone={c.status === "applied" ? "up" : c.status === "rejected" ? "down" : "warn"}>{tr(CH_KEY[c.status])}</Badge></div>
              <ul className="text-muted">{Object.entries(c.new_values).map(([k, v]) => <li key={k}>{fieldName(k)}: {fieldValue(k, c.old_values[k])} → <span className="font-medium text-fg">{fieldValue(k, v)}</span></li>)}</ul>
              <p className="text-xs text-muted">{c.reason} · {fmtDateTime(c.requested_at)}</p>
              {approve && c.status === "pending" && (
                <div className="flex gap-2">
                  <Button size="sm" disabled={own} title={own ? selfApprovalReason() : undefined} loading={m.isPending} onClick={() => go(c.id, "approve")}>{tr("ui.staff.products.approve")}</Button>
                  <Button size="sm" variant="outline" disabled={own} title={own ? selfApprovalReason() : undefined} onClick={() => go(c.id, "reject")}>{tr("ui.staff.products.reject")}</Button>
                </div>
              )}
            </li>
          );
        })}</ul>
      )} />
    </Card>
  );
}

function ChangeDialog({ p, onClose }: { p: Product; onClose: () => void }) {
  const m = useRequestParamChange(), toast = useToast();
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(EDITABLE.map((k) => [k, String(p[k])]))), [reason, setReason] = useState(""), [err, setErr] = useState("");
  const submit = () => {
    const changes = Object.fromEntries(EDITABLE.filter((k) => (k === "status" ? v[k] !== p.status : Number(v[k]) !== Number(p[k]))).map((k) => [k, v[k]!]));
    if (Object.keys(changes).length === 0) { setErr(tr("ui.staff.products.nothing")); return; }
    if (reason.trim().length < 3) { setErr(tr("ui.staff.products.reasonNeeded")); return; }
    m.mutate({ id: p.id, changes, reason: reason.trim() }, { onSuccess: () => { toast({ title: tr("ui.staff.products.requested") }); onClose(); }, onError: (e) => setErr(friendly(e).message) });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.products.changeTitle", { symbol: p.symbol })} description={tr("ui.staff.products.changeHint")} className="max-h-[90dvh]">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {EDITABLE.filter((k) => k !== "status").map((k) => <Field key={k} label={tr(FIELD_KEY[k])} htmlFor={`pc-${k}`}><Input id={`pc-${k}`} inputMode="decimal" value={v[k]} onChange={(e) => { setV({ ...v, [k]: e.target.value }); setErr(""); }} /></Field>)}
            <Field label={tr(FIELD_KEY.status)} htmlFor="pc-status"><select id="pc-status" value={v.status} onChange={(e) => setV({ ...v, status: e.target.value })} className={SELECT}><option value="active">{tr(STATUS_KEY.active)}</option><option value="halted">{tr(STATUS_KEY.halted)}</option></select></Field>
          </div>
          <Field label={tr("ui.staff.products.reason")} htmlFor="pc-reason"><Input id="pc-reason" value={reason} maxLength={255} onChange={(e) => { setReason(e.target.value); setErr(""); }} autoComplete="off" /></Field>
          {err && <p role="alert" className="text-sm text-down">{err}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.products.cancel")}</Button></DialogClose><Button loading={m.isPending} onClick={submit}>{tr("ui.staff.products.send")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function Limits({ products }: { products: Product[] }) {
  const { roles: role } = useAccount(), edit = can(role, "risk.limits.edit");
  const q = useRiskLimits(true), m = useSetRiskLimit(), toast = useToast();
  const [kind, setKind] = useState<RiskLimit["scope_kind"]>("global"), [value, setValue] = useState(""), [lots, setLots] = useState(""), [reason, setReason] = useState(""), [err, setErr] = useState("");
  const groups = [...new Set(products.map((p) => p.grp))];
  const send = (max: string | null, k = kind, v = value) => {
    if (reason.trim().length < 3) { setErr(tr("ui.staff.products.reasonNeeded")); return; }
    if (max !== null && !/^\d+(\.\d+)?$/.test(max)) { setErr(tr("ui.staff.products.lotsHint")); return; }
    m.mutate({ scope_kind: k, scope_value: k === "global" ? "" : v, max_open_lots: max, reason: reason.trim() }, { onSuccess: () => { toast({ title: tr("ui.staff.products.limitSaved") }); setLots(""); setErr(""); }, onError: (e) => setErr(friendly(e).message) });
  };
  return (
    <Card className="space-y-3">
      <div><h2 className="text-base font-semibold">{tr("ui.staff.products.limits")}</h2><p className="text-sm text-muted">{tr("ui.staff.products.limitsHint")}</p></div>
      <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.products.noLimits") }} render={(list) => (
        <ul className="divide-y divide-line rounded-md border border-line px-3">{list.map((l) => (
          <li key={`${l.scope_kind}-${l.scope_value}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>{tr(SCOPE_KEY[l.scope_kind])}{l.scope_value ? `: ${l.scope_value}` : ""}</span>
            <span className="flex items-center gap-2 font-medium">{tr("ui.staff.products.maxLots", { n: fmtQty(String(l.max_open_lots)) })}{edit && <Button size="sm" variant="ghost" onClick={() => send(null, l.scope_kind, l.scope_value)}>{tr("ui.staff.products.removeLimit")}</Button>}</span>
          </li>))}</ul>
      )} />
      {edit && (
        <div className="space-y-2 rounded-md border border-line p-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label={tr("ui.staff.products.scopeLabel")} htmlFor="lm-kind"><select id="lm-kind" value={kind} onChange={(e) => { setKind(e.target.value as RiskLimit["scope_kind"]); setValue(""); }} className={SELECT}><option value="global">{tr(SCOPE_KEY.global)}</option><option value="group">{tr(SCOPE_KEY.group)}</option><option value="instrument">{tr(SCOPE_KEY.instrument)}</option></select></Field>
            <Field label={tr("ui.staff.products.scopeValue")} htmlFor="lm-val"><select id="lm-val" disabled={kind === "global"} value={value} onChange={(e) => setValue(e.target.value)} className={SELECT}><option value="">{tr("ui.staff.products.choose")}</option>{(kind === "group" ? groups : products.map((p) => p.symbol)).map((x) => <option key={x} value={x}>{x}</option>)}</select></Field>
            <Field label={tr("ui.staff.products.maxLotsLabel")} htmlFor="lm-lots"><Input id="lm-lots" inputMode="decimal" value={lots} onChange={(e) => { setLots(e.target.value); setErr(""); }} /></Field>
          </div>
          <Field label={tr("ui.staff.products.reason")} htmlFor="lm-reason"><Input id="lm-reason" value={reason} maxLength={255} onChange={(e) => { setReason(e.target.value); setErr(""); }} autoComplete="off" /></Field>
          {err && <p role="alert" className="text-sm text-down">{err}</p>}
          <Button disabled={!lots || (kind !== "global" && !value)} loading={m.isPending} onClick={() => send(lots)}><Plus className="size-4" aria-hidden />{tr("ui.staff.products.setLimit")}</Button>
        </div>
      )}
    </Card>
  );
}
