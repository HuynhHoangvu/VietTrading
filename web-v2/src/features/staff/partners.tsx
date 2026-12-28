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
  useApplications, useDecideApplication, useDecideChange, useRequestChange, useSetIbStatus, useTreeChanges,
  type Application, type TreeChange,
} from "@/lib/api/partner";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime, fmtQty } from "@/lib/format";
import { can, selfApprovalReason } from "@/lib/permissions";
import { IB_STATUS_KEY } from "@/features/partner/partner-page";
import { StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
const TONE = { pending: "warn", active: "up", suspended: "warn", rejected: "down", terminated: "down" } as const;
const CHANGE_KEY = { pending: "ui.staff.partners.change.pending", approved: "ui.staff.partners.change.approved", rejected: "ui.staff.partners.change.rejected", applied: "ui.staff.partners.change.applied", cancelled: "ui.staff.partners.change.cancelled" } as const;
type Mode = "approve" | "reject" | "suspend" | "terminate" | "reactivate";
const MODE_KEY: Record<Mode, string> = { approve: "ui.staff.partners.act.approve", reject: "ui.staff.partners.act.reject", suspend: "ui.staff.partners.act.suspend", terminate: "ui.staff.partners.act.terminate", reactivate: "ui.staff.partners.act.reactivate" };

export function Partners() {
  const { roles: role } = useAccount(), decide = can(role, "partner.decide");
  const [filter, setFilter] = useState(""), [act, setAct] = useState<{ mode: Mode; app: Application } | null>(null), [creating, setCreating] = useState(false);
  const apps = useApplications(""), changes = useTreeChanges();
  const nodes = (apps.data ?? []).filter((a) => a.status === "active" || a.status === "suspended");
  return (
    <StaffPage title={tr("ui.staff.partners.title")} hint={tr("ui.staff.partners.hint")}>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{tr("ui.staff.partners.apps")}</h2>
          <select aria-label={tr("ui.staff.partners.filter")} value={filter} onChange={(e) => setFilter(e.target.value)} className={`${SELECT} sm:w-48`}>
            <option value="">{tr("ui.staff.partners.all")}</option>
            {(["pending", "active", "suspended", "rejected", "terminated"] as const).map((s) => <option key={s} value={s}>{tr(IB_STATUS_KEY[s])}</option>)}
          </select>
        </div>
        <QueryView q={apps} rows={4} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.partners.empty") }} render={(all) => {
          const rows = filter ? all.filter((a) => a.status === filter) : all;
          return rows.length === 0 ? <p className="text-sm text-muted">{tr("ui.staff.partners.empty")}</p> : (
            <DataTable caption={tr("ui.staff.partners.apps")} rowKey={(a) => a.user_id} rows={rows} cols={[
              { key: "n", label: tr("ui.staff.partners.person"), primary: true, render: (a) => <div><p className="font-medium">{a.full_name}</p><p className="text-xs text-muted">{a.email}</p></div> },
              { key: "s", label: tr("ui.staff.partners.status"), render: (a) => <Badge tone={TONE[a.status]}>{tr(IB_STATUS_KEY[a.status])}</Badge> },
              { key: "r", label: tr("ui.staff.partners.rebate"), render: (a) => fmtQty(a.rebate_per_lot, 2) },
              { key: "c", label: tr("ui.staff.partners.clients"), render: (a) => a.client_count },
              { key: "m", label: tr("ui.staff.partners.message"), hideCard: true, render: (a) => <span className="text-muted">{a.message ?? a.decision_reason ?? "—"}</span> },
              { key: "a", label: "", align: "right", render: (a) => !decide ? null : (
                <div className="flex flex-wrap justify-end gap-2">
                  {a.status === "pending" && <><Button size="sm" onClick={() => setAct({ mode: "approve", app: a })}>{tr(MODE_KEY.approve)}</Button><Button size="sm" variant="outline" onClick={() => setAct({ mode: "reject", app: a })}>{tr(MODE_KEY.reject)}</Button></>}
                  {a.status === "active" && <><Button size="sm" variant="outline" onClick={() => setAct({ mode: "suspend", app: a })}>{tr(MODE_KEY.suspend)}</Button><Button size="sm" variant="ghost" onClick={() => setAct({ mode: "terminate", app: a })}>{tr(MODE_KEY.terminate)}</Button></>}
                  {a.status === "suspended" && <><Button size="sm" variant="outline" onClick={() => setAct({ mode: "reactivate", app: a })}>{tr(MODE_KEY.reactivate)}</Button><Button size="sm" variant="ghost" onClick={() => setAct({ mode: "terminate", app: a })}>{tr(MODE_KEY.terminate)}</Button></>}
                </div>) },
            ]} />
          );
        }} />
        <p className="text-xs text-muted">{tr("ui.staff.partners.rule")}</p>
      </Card>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="text-base font-semibold">{tr("ui.staff.partners.changes")}</h2><p className="text-sm text-muted">{tr("ui.staff.partners.changesHint")}</p></div>
          {decide && <Button variant="outline" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden />{tr("ui.staff.partners.newChange")}</Button>}
        </div>
        <QueryView q={changes} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.partners.noChanges") }} render={(list) => <ChangeList list={list} decide={decide} />} />
      </Card>
      {act && <ActionDialog key={`${act.mode}-${act.app.user_id}`} mode={act.mode} app={act.app} nodes={nodes} onClose={() => setAct(null)} />}
      {creating && <ChangeDialog nodes={nodes} onClose={() => setCreating(false)} />}
    </StaffPage>
  );
}

function ChangeList({ list, decide }: { list: TreeChange[]; decide: boolean }) {
  const { user } = useAccount(), m = useDecideChange(), toast = useToast();
  const go = (id: number, decision: "approve" | "reject") => m.mutate({ id, decision }, { onSuccess: () => toast({ title: tr("ui.staff.partners.decided") }), onError: (e) => toast({ title: tr("ui.staff.partners.failed"), description: friendly(e).message }) });
  return (
    <ul className="space-y-2">{list.map((c) => {
      const own = c.requested_by === user?.id;
      return (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-2 text-sm">
          <div className="min-w-0">
            <p className="font-medium">{tr("ui.staff.partners.moveLine", { name: c.full_name, parent: c.new_parent_name ?? tr("ui.staff.partners.root") })}</p>
            <p className="text-xs text-muted">{fmtDateTime(c.effective_at)} · {c.move_subtree ? tr("ui.staff.partners.withSubtree") : tr("ui.staff.partners.withoutSubtree")}{c.reason ? ` · ${c.reason}` : ""}</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={c.status === "applied" ? "up" : c.status === "rejected" || c.status === "cancelled" ? "down" : "warn"}>{tr(CHANGE_KEY[c.status])}</Badge>
            {decide && c.status === "pending" && (
              <>
                <Button size="sm" disabled={own} title={own ? selfApprovalReason() : undefined} loading={m.isPending} onClick={() => go(c.id, "approve")}>{tr("ui.staff.partners.act.approve")}</Button>
                <Button size="sm" variant="outline" disabled={own} title={own ? selfApprovalReason() : undefined} onClick={() => go(c.id, "reject")}>{tr("ui.staff.partners.act.reject")}</Button>
              </>
            )}
          </div>
        </li>
      );
    })}</ul>
  );
}

function ActionDialog({ mode, app, nodes, onClose }: { mode: Mode; app: Application; nodes: Application[]; onClose: () => void }) {
  const decide = useDecideApplication(), setStatus = useSetIbStatus(), toast = useToast();
  const [v, setV] = useState({ reason: "", rebate: "", parent: "" }), [errs, setErrs] = useState<Record<string, string>>({});
  const needReason = mode !== "approve" && mode !== "reactivate", busy = decide.isPending || setStatus.isPending;
  const submit = () => {
    const e: Record<string, string> = {};
    if (needReason && !v.reason.trim()) e.reason = tr("ui.staff.partners.reasonNeeded");
    if (mode === "approve" && !/^\d+(\.\d+)?$/.test(v.rebate)) e.rebate = tr("ui.staff.partners.rebateNeeded");
    if (Object.keys(e).length) { setErrs(e); return; }
    const done = { onSuccess: () => { toast({ title: tr("ui.staff.partners.decided") }); onClose(); }, onError: (err: unknown) => { const f = friendly(err); setErrs({ ...f.fields, form: f.message }); } };
    if (mode === "approve" || mode === "reject") decide.mutate({ userId: app.user_id, decision: mode, reason: v.reason.trim() || undefined, ...(mode === "approve" ? { rebate_per_lot: v.rebate, parent_user_id: v.parent ? Number(v.parent) : null } : {}) }, done);
    else setStatus.mutate({ userId: app.user_id, status: mode === "suspend" ? "suspended" : mode === "terminate" ? "terminated" : "active", reason: v.reason.trim() || undefined }, done);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${tr(MODE_KEY[mode])}: ${app.full_name}`} description={mode === "terminate" || mode === "suspend" ? tr("ui.staff.partners.stopNote") : undefined} className="max-h-[90dvh]">
        <div className="space-y-3">
          {mode === "approve" && <>
            <Field label={tr("ui.staff.partners.rebateLabel")} htmlFor="a-rebate" error={errs.rebate}><Input id="a-rebate" inputMode="decimal" value={v.rebate} onChange={(e) => { setV({ ...v, rebate: e.target.value }); setErrs({}); }} invalid={!!errs.rebate} /></Field>
            <Field label={tr("ui.staff.partners.parentLabel")} htmlFor="a-parent"><select id="a-parent" value={v.parent} onChange={(e) => setV({ ...v, parent: e.target.value })} className={SELECT}><option value="">{tr("ui.staff.partners.root")}</option>{nodes.map((n) => <option key={n.user_id} value={n.user_id}>{n.full_name}</option>)}</select></Field>
          </>}
          {mode !== "reactivate" && <Field label={tr("ui.staff.partners.reason")} htmlFor="a-reason" error={errs.reason}><Input id="a-reason" value={v.reason} maxLength={255} onChange={(e) => { setV({ ...v, reason: e.target.value }); setErrs({}); }} invalid={!!errs.reason} autoComplete="off" /></Field>}
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.partners.cancel")}</Button></DialogClose><Button loading={busy} onClick={submit}>{tr(MODE_KEY[mode])}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function ChangeDialog({ nodes, onClose }: { nodes: Application[]; onClose: () => void }) {
  const m = useRequestChange(), toast = useToast();
  const [v, setV] = useState({ user: "", parent: "", subtree: true, at: "", reason: "" }), [err, setErr] = useState("");
  const submit = () => {
    if (!v.user) { setErr(tr("ui.staff.partners.pickPerson")); return; }
    m.mutate({ user_id: Number(v.user), new_parent_user_id: v.parent ? Number(v.parent) : null, move_subtree: v.subtree, effective_at: v.at ? new Date(v.at).toISOString() : undefined, reason: v.reason.trim() || undefined }, {
      onSuccess: () => { toast({ title: tr("ui.staff.partners.requested") }); onClose(); }, onError: (e) => setErr(friendly(e).message),
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.partners.newChange")} description={tr("ui.staff.partners.changesHint")} className="max-h-[90dvh]">
        <div className="space-y-3">
          <Field label={tr("ui.staff.partners.person")} htmlFor="c-user"><select id="c-user" value={v.user} onChange={(e) => { setV({ ...v, user: e.target.value }); setErr(""); }} className={SELECT}><option value="">{tr("ui.staff.partners.choose")}</option>{nodes.map((n) => <option key={n.user_id} value={n.user_id}>{n.full_name}</option>)}</select></Field>
          <Field label={tr("ui.staff.partners.newParent")} htmlFor="c-parent"><select id="c-parent" value={v.parent} onChange={(e) => setV({ ...v, parent: e.target.value })} className={SELECT}><option value="">{tr("ui.staff.partners.root")}</option>{nodes.filter((n) => String(n.user_id) !== v.user).map((n) => <option key={n.user_id} value={n.user_id}>{n.full_name}</option>)}</select></Field>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={v.subtree} onChange={(e) => setV({ ...v, subtree: e.target.checked })} className="size-4" />{tr("ui.staff.partners.withSubtree")}</label>
          <Field label={tr("ui.staff.partners.effectiveAt")} htmlFor="c-at" hint={tr("ui.staff.partners.effectiveHint")}><Input id="c-at" type="datetime-local" value={v.at} onChange={(e) => setV({ ...v, at: e.target.value })} /></Field>
          <Field label={tr("ui.staff.partners.reason")} htmlFor="c-reason"><Input id="c-reason" value={v.reason} maxLength={255} onChange={(e) => setV({ ...v, reason: e.target.value })} autoComplete="off" /></Field>
          {err && <p role="alert" className="text-sm text-down">{err}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.partners.cancel")}</Button></DialogClose><Button loading={m.isPending} onClick={submit}>{tr("ui.staff.partners.send")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}
