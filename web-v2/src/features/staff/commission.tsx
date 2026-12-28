"use client";
import { Plus, Trash2 } from "lucide-react";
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
  useActivatePlan, useArchivePlan, useAssignPlan, useCreatePlan, useEntries, useNewVersion, usePlans, useReverseEntry, useReviewEntry,
  type CalcType, type EntryDto, type EntryStatus, type PlanDto, type PlanInput, type PlanStatus,
} from "@/lib/api/commission";
import { useApplications } from "@/lib/api/partner";
import { friendly } from "@/lib/api/problem";
import { can, selfApprovalReason } from "@/lib/permissions";
import { Pager, StaffPage } from "./shared";
import { fmtMoney, fmtQty } from "@/lib/format";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
const CALC_KEY: Record<CalcType, string> = { per_lot: "ui.staff.commission.calc.per_lot", tiered: "ui.staff.commission.calc.tiered", revenue_share: "ui.staff.commission.calc.revenue_share", cpa: "ui.staff.commission.calc.cpa" };
const PLAN_KEY: Record<PlanStatus, string> = { draft: "ui.staff.commission.status.draft", active: "ui.staff.commission.status.active", archived: "ui.staff.commission.status.archived" };
export const ENTRY_KEY: Record<EntryStatus, string> = {
  pending: "ui.staff.commission.entry.pending", under_review: "ui.staff.commission.entry.under_review", approved: "ui.staff.commission.entry.approved", accrued: "ui.staff.commission.entry.accrued",
  paid: "ui.staff.commission.entry.paid", rejected: "ui.staff.commission.entry.rejected", reversed: "ui.staff.commission.entry.reversed",
};
const ENTRY_TONE: Record<EntryStatus, "neutral" | "warn" | "up" | "down"> = { pending: "warn", under_review: "warn", approved: "neutral", accrued: "up", paid: "up", rejected: "down", reversed: "down" };

export function Commission() {
  const { roles: role, user } = useAccount(), edit = can(role, "commission.plans.edit"), activate = can(role, "commission.plans.activate");
  const q = usePlans(), toast = useToast(), act = useActivatePlan(), ver = useNewVersion(), arch = useArchivePlan();
  const [creating, setCreating] = useState(false);
  const run = (m: { mutate: (v: number, o: object) => void }, id: number, ok: string) => m.mutate(id, { onSuccess: () => toast({ title: ok }), onError: (e: unknown) => toast({ title: tr("ui.staff.commission.failed"), description: friendly(e).message }) });
  return (
    <StaffPage title={tr("ui.staff.commission.title")} hint={tr("ui.staff.commission.hint")} actions={edit && <Button onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden />{tr("ui.staff.commission.newPlan")}</Button>}>
      <QueryView q={q} rows={3} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.commission.noPlans"), hint: tr("ui.staff.commission.noPlansHint") }} render={(plans) => (
        <div className="grid gap-3 md:grid-cols-2">{plans.map((p) => {
          const own = p.created_by === user?.id;
          return (
            <Card key={p.id} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{p.name} <span className="text-sm font-normal text-muted">{p.plan_key} v{p.version}</span></h2><Badge tone={p.status === "active" ? "up" : p.status === "draft" ? "warn" : "neutral"}>{tr(PLAN_KEY[p.status])}</Badge></div>
              <p className="text-sm text-muted">{tr(CALC_KEY[p.calc_type])} · {tr("ui.staff.commission.budget", { v: fmtQty(p.budget_per_lot, 2) })}{p.instrument_group ? ` · ${p.instrument_group}` : ""}</p>
              <ul className="text-sm">{p.rules.map((r, i) => <li key={i}>{tr("ui.staff.commission.ruleLine", { level: r.level, rate: fmtQty(r.rate, 2) })}{Number(r.tier_min_lots) > 0 ? ` · ${tr("ui.staff.commission.fromLots", { lots: fmtQty(r.tier_min_lots) })}` : ""}</li>)}</ul>
              <p className="text-xs text-muted">{p.used ? tr("ui.staff.commission.usedYes") : tr("ui.staff.commission.usedNo")} · {tr("ui.staff.commission.assigned", { n: p.assigned })}</p>
              <div className="flex flex-wrap gap-2">
                {activate && p.status === "draft" && <Button size="sm" disabled={own} title={own ? selfApprovalReason() : undefined} loading={act.isPending} onClick={() => run(act, p.id, tr("ui.staff.commission.activated"))}>{tr("ui.staff.commission.activate")}</Button>}
                {edit && <Button size="sm" variant="outline" loading={ver.isPending} onClick={() => run(ver, p.id, tr("ui.staff.commission.versionCreated"))}>{tr("ui.staff.commission.newVersion")}</Button>}
                {activate && p.status === "active" && <Button size="sm" variant="ghost" loading={arch.isPending} onClick={() => run(arch, p.id, tr("ui.staff.commission.archived"))}>{tr("ui.staff.commission.archive")}</Button>}
              </div>
              {p.status !== "draft" && <p className="text-xs text-muted">{tr("ui.staff.commission.locked")}</p>}
            </Card>
          );
        })}</div>
      )} />
      {edit && <Assign plans={q.data ?? []} />}
      <Entries />
      {creating && <PlanDialog onClose={() => setCreating(false)} />}
    </StaffPage>
  );
}

function Assign({ plans }: { plans: PlanDto[] }) {
  const apps = useApplications(""), assign = useAssignPlan(), toast = useToast();
  const [ib, setIb] = useState(""), [plan, setPlan] = useState("");
  const ibs = (apps.data ?? []).filter((a) => a.status === "active" || a.status === "suspended");
  return (
    <Card className="space-y-3">
      <div><h2 className="text-base font-semibold">{tr("ui.staff.commission.assignTitle")}</h2><p className="text-sm text-muted">{tr("ui.staff.commission.assignHint")}</p></div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label={tr("ui.staff.commission.ib")} htmlFor="as-ib"><select id="as-ib" value={ib} onChange={(e) => setIb(e.target.value)} className={SELECT}><option value="">{tr("ui.staff.commission.choose")}</option>{ibs.map((a) => <option key={a.user_id} value={a.user_id}>{a.full_name}</option>)}</select></Field>
        <Field label={tr("ui.staff.commission.plan")} htmlFor="as-plan"><select id="as-plan" value={plan} onChange={(e) => setPlan(e.target.value)} className={SELECT}><option value="">{tr("ui.staff.commission.legacy")}</option>{plans.filter((p) => p.status === "active").map((p) => <option key={p.id} value={p.id}>{p.name} v{p.version}</option>)}</select></Field>
        <Button disabled={!ib} loading={assign.isPending} onClick={() => assign.mutate({ ibId: Number(ib), planId: plan ? Number(plan) : null }, { onSuccess: () => toast({ title: tr("ui.staff.commission.assigned2") }), onError: (e) => toast({ title: tr("ui.staff.commission.failed"), description: friendly(e).message }) })}>{tr("ui.staff.commission.assignBtn")}</Button>
      </div>
    </Card>
  );
}

function Entries() {
  const { roles: role, user } = useAccount(), review = can(role, "commission.entries.review");
  const [status, setStatus] = useState(""), [page, setPage] = useState(1);
  const q = useEntries(status, page), rv = useReviewEntry(), rev = useReverseEntry(), toast = useToast();
  const done = { onSuccess: () => toast({ title: tr("ui.staff.commission.done") }), onError: (e: unknown) => toast({ title: tr("ui.staff.commission.failed"), description: friendly(e).message }) };
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{tr("ui.staff.commission.entries")}</h2>
        <select aria-label={tr("ui.staff.commission.filter")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={`${SELECT} sm:w-48`}>
          <option value="">{tr("ui.staff.commission.allStatus")}</option>{(Object.keys(ENTRY_KEY) as EntryStatus[]).map((s) => <option key={s} value={s}>{tr(ENTRY_KEY[s])}</option>)}
        </select>
      </div>
      <QueryView q={q} rows={4} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.commission.noEntries") }} render={(d) => (
        <div className="space-y-3">
          <DataTable caption={tr("ui.staff.commission.entries")} rowKey={(e: EntryDto) => e.id} rows={d.items} cols={[
            { key: "ib", label: tr("ui.staff.commission.ib"), primary: true, render: (e) => e.ib_name },
            { key: "tr", label: tr("ui.staff.commission.trade"), render: (e) => `#${e.trade_id}` },
            { key: "lv", label: tr("ui.staff.commission.level"), render: (e) => e.rule_level ?? tr("ui.staff.commission.legacyShort") },
            { key: "pl", label: tr("ui.staff.commission.plan"), hideCard: true, render: (e) => e.plan_id ? `#${e.plan_id} v${e.plan_version}` : "—" },
            { key: "lots", label: "Lots", align: "right", render: (e) => fmtQty(e.lots) },
            { key: "amt", label: tr("ui.staff.commission.amount"), align: "right", render: (e) => fmtMoney(e.amount, e.currency) },
            { key: "st", label: tr("ui.staff.commission.statusCol"), render: (e) => <Badge tone={ENTRY_TONE[e.status]}>{tr(ENTRY_KEY[e.status])}</Badge> },
            { key: "act", label: "", align: "right", render: (e) => !review ? null : (
              <div className="flex flex-wrap justify-end gap-2">
                {(e.status === "pending" || e.status === "under_review") && <><Button size="sm" disabled={e.ib_user_id === user?.id} title={e.ib_user_id === user?.id ? selfApprovalReason() : undefined} onClick={() => rv.mutate({ id: e.id, decision: "approve" }, done)}>{tr("ui.staff.commission.approve")}</Button><Button size="sm" variant="outline" onClick={() => rv.mutate({ id: e.id, decision: "reject" }, done)}>{tr("ui.staff.commission.reject")}</Button></>}
                {e.status === "accrued" && e.period_id === null && <Button size="sm" variant="ghost" onClick={() => rev.mutate({ id: e.id, reason: tr("ui.staff.commission.reverseReason") }, done)}>{tr("ui.staff.commission.reverse")}</Button>}
              </div>) },
          ]} />
          <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
        </div>
      )} />
    </Card>
  );
}

interface RuleRow { level: string; rate: string; tier: string }
function PlanDialog({ onClose }: { onClose: () => void }) {
  const create = useCreatePlan(), toast = useToast();
  const [v, setV] = useState({ key: "", name: "", calc: "per_lot" as CalcType, budget: "5", review: false }), [rules, setRules] = useState<RuleRow[]>([{ level: "1", rate: "3.00", tier: "0" }, { level: "2", rate: "1.50", tier: "0" }]);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const upd = (i: number, k: keyof RuleRow, val: string) => setRules(rules.map((r, j) => (j === i ? { ...r, [k]: val } : r)));
  const submit = () => {
    const e: Record<string, string> = {};
    if (!/^[A-Za-z0-9_-]{2,32}$/.test(v.key.trim())) e.key = tr("ui.staff.commission.keyHint");
    if (v.name.trim().length < 2) e.name = tr("ui.staff.commission.nameHint");
    if (rules.some((r) => !/^\d+$/.test(r.level) || !/^\d+(\.\d+)?$/.test(r.rate) || !/^\d+(\.\d+)?$/.test(r.tier || "0"))) e.rules = tr("ui.staff.commission.rulesHint");
    if (Object.keys(e).length) { setErrs(e); return; }
    const body: PlanInput = { plan_key: v.key.trim(), name: v.name.trim(), calc_type: v.calc, budget_per_lot: v.budget || "0", requires_review: v.review, rules: rules.map((r) => ({ level: Number(r.level), rate: r.rate, tier_min_lots: r.tier || "0" })) };
    create.mutate(body, { onSuccess: () => { toast({ title: tr("ui.staff.commission.created") }); onClose(); }, onError: (err) => { const f = friendly(err); setErrs({ ...f.fields, form: f.message }); } });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.commission.newPlan")} description={tr("ui.staff.commission.newPlanHint")} className="max-h-[90dvh] md:max-w-xl">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("ui.staff.commission.key")} htmlFor="p-key" error={errs.key}><Input id="p-key" value={v.key} onChange={(e) => { setV({ ...v, key: e.target.value }); setErrs({}); }} invalid={!!errs.key} autoComplete="off" /></Field>
            <Field label={tr("ui.staff.commission.name")} htmlFor="p-name" error={errs.name}><Input id="p-name" value={v.name} onChange={(e) => { setV({ ...v, name: e.target.value }); setErrs({}); }} invalid={!!errs.name} autoComplete="off" /></Field>
            <Field label={tr("ui.staff.commission.calcType")} htmlFor="p-calc"><select id="p-calc" value={v.calc} onChange={(e) => setV({ ...v, calc: e.target.value as CalcType })} className={SELECT}>{(Object.keys(CALC_KEY) as CalcType[]).map((c) => <option key={c} value={c}>{tr(CALC_KEY[c])}</option>)}</select></Field>
            <Field label={tr("ui.staff.commission.budgetLabel")} htmlFor="p-budget"><Input id="p-budget" inputMode="decimal" value={v.budget} onChange={(e) => setV({ ...v, budget: e.target.value })} /></Field>
          </div>
          <fieldset className="space-y-2"><legend className="text-sm font-medium">{tr("ui.staff.commission.rules")}</legend>
            {rules.map((r, i) => (
              <div key={i} className="grid grid-cols-[4rem_1fr_1fr_auto] items-end gap-2">
                <Field label={tr("ui.staff.commission.level")} htmlFor={`r-l${i}`}><Input id={`r-l${i}`} inputMode="numeric" value={r.level} onChange={(e) => upd(i, "level", e.target.value)} /></Field>
                <Field label={v.calc === "revenue_share" ? tr("ui.staff.commission.share") : tr("ui.staff.commission.rate")} htmlFor={`r-r${i}`}><Input id={`r-r${i}`} inputMode="decimal" value={r.rate} onChange={(e) => upd(i, "rate", e.target.value)} /></Field>
                <Field label={v.calc === "tiered" ? tr("ui.staff.commission.fromLotsLabel") : tr("ui.staff.commission.tierOff")} htmlFor={`r-t${i}`}><Input id={`r-t${i}`} inputMode="decimal" disabled={v.calc !== "tiered"} value={r.tier} onChange={(e) => upd(i, "tier", e.target.value)} /></Field>
                <Button variant="ghost" size="icon" aria-label={tr("ui.staff.commission.removeRule")} disabled={rules.length === 1} onClick={() => setRules(rules.filter((_, j) => j !== i))}><Trash2 className="size-4" aria-hidden /></Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setRules([...rules, { level: String(rules.length + 1), rate: "0", tier: "0" }])}><Plus className="size-3.5" aria-hidden />{tr("ui.staff.commission.addRule")}</Button>
            {errs.rules && <p role="alert" className="text-sm text-down">{errs.rules}</p>}
          </fieldset>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={v.review} onChange={(e) => setV({ ...v, review: e.target.checked })} className="size-4" />{tr("ui.staff.commission.requiresReview")}</label>
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.commission.cancel")}</Button></DialogClose><Button loading={create.isPending} onClick={submit}>{tr("ui.staff.commission.create")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}
