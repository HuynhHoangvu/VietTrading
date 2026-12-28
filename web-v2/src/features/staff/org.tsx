"use client";
import { ArrowRightLeft, Building2, History, Plus } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account";
import {
  useCreateUnit, useOrgTree, usePatchUnit, usePlaceStaff, useSetManager, useStaffHistory,
  type OrgMember, type OrgStatus, type OrgTree, type UnitKind,
} from "@/lib/api/org";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
const roleName = (r: string) => tr(`role.${r}`);
const KIND: Record<UnitKind, string> = { branches: "ui.staff.org.kind.branches", departments: "ui.staff.org.kind.departments", teams: "ui.staff.org.kind.teams" };

/** Nhân viên kèm vị trí hiện tại, làm phẳng từ cây để dựng ô chọn và tra tên. */
type Person = OrgMember & { branch_id: number | null; department_id: number | null; team_id: number | null };
function flatten(d: OrgTree): Person[] {
  const out: Person[] = [];
  for (const b of d.branches) {
    for (const m of b.members) out.push({ ...m, branch_id: b.id, department_id: null, team_id: null });
    for (const p of b.departments) {
      for (const m of p.members) out.push({ ...m, branch_id: b.id, department_id: p.id, team_id: null });
      for (const t of p.teams) for (const m of t.members) out.push({ ...m, branch_id: b.id, department_id: p.id, team_id: t.id });
    }
  }
  return out;
}

type Target = { user_id: number; full_name: string; branch_id: number | null; department_id: number | null; team_id: number | null; job_title: string | null; manager_user_id: number | null };

export function Org() {
  const { roles: role } = useAccount(), manage = can(role, "org.manage");
  const q = useOrgTree();
  const [unit, setUnit] = useState<{ kind: UnitKind; parentId?: number } | null>(null);
  return (
    <StaffPage title={tr("ui.staff.org.title")} hint={tr("ui.staff.org.hint")}
      actions={manage && <Button onClick={() => setUnit({ kind: "branches" })}><Plus className="size-4" aria-hidden />{tr("ui.staff.org.addBranch")}</Button>}>
      <QueryView q={q} rows={4} empty={{ when: (d) => d.branches.length === 0 && d.unplaced.length === 0, title: tr("ui.staff.org.empty") }}
        render={(d) => <Body d={d} manage={manage} unit={unit} setUnit={setUnit} />} />
    </StaffPage>
  );
}

function Body({ d, manage, unit, setUnit }: { d: OrgTree; manage: boolean; unit: { kind: UnitKind; parentId?: number } | null; setUnit: (u: { kind: UnitKind; parentId?: number } | null) => void }) {
  const [target, setTarget] = useState<Target | null>(null), [hist, setHist] = useState<{ id: number; name: string } | null>(null);
  const people = flatten(d), nameOf = (id: number | null) => people.find((p) => p.user_id === id)?.full_name ?? "—";
  const row = (m: OrgMember, b: number, dep: number | null, t: number | null) => (
    <MemberRow key={m.user_id} m={m} manager={m.manager_user_id ? nameOf(m.manager_user_id) : null} manage={manage}
      onMove={() => setTarget({ ...m, branch_id: b, department_id: dep, team_id: t })} onHistory={() => setHist({ id: m.user_id, name: m.full_name })} />
  );
  return (
    <div className="space-y-4">
      {d.branches.map((b) => (
        <Card key={b.id} className="space-y-3">
          <UnitHeader kind="branches" u={b} manage={manage} icon onAdd={() => setUnit({ kind: "departments", parentId: b.id })} addLabel={tr("ui.staff.org.addDepartment")} />
          <Members>{b.members.map((m) => row(m, b.id, null, null))}</Members>
          {b.departments.map((p) => (
            <div key={p.id} className="space-y-2 border-l-2 border-line pl-3">
              <UnitHeader kind="departments" u={p} manage={manage} onAdd={() => setUnit({ kind: "teams", parentId: p.id })} addLabel={tr("ui.staff.org.addTeam")} />
              <Members>{p.members.map((m) => row(m, b.id, p.id, null))}</Members>
              {p.teams.map((t) => (
                <div key={t.id} className="space-y-1 border-l-2 border-line pl-3">
                  <UnitHeader kind="teams" u={t} manage={manage} />
                  <Members>{t.members.map((m) => row(m, b.id, p.id, t.id))}</Members>
                </div>
              ))}
            </div>
          ))}
        </Card>
      ))}
      {d.unplaced.length > 0 && (
        <Card className="space-y-2">
          <div><h2 className="text-base font-semibold">{tr("ui.staff.org.unplacedTitle")}</h2><p className="text-sm text-muted">{tr("ui.staff.org.unplacedHint")}</p></div>
          <Members>{d.unplaced.map((u) => (
            <MemberRow key={u.user_id} m={{ ...u, job_title: null, manager_user_id: null }} manager={null} manage={manage} placeLabel
              onMove={() => setTarget({ user_id: u.user_id, full_name: u.full_name, branch_id: null, department_id: null, team_id: null, job_title: null, manager_user_id: null })} />
          ))}</Members>
        </Card>
      )}
      {unit && <UnitDialog key={`${unit.kind}-${unit.parentId ?? 0}`} kind={unit.kind} parentId={unit.parentId} onClose={() => setUnit(null)} />}
      {target && <MemberDialog key={target.user_id} d={d} people={people} target={target} onClose={() => setTarget(null)} />}
      {hist && <HistoryDialog d={d} id={hist.id} name={hist.name} nameOf={nameOf} onClose={() => setHist(null)} />}
    </div>
  );
}

function StatusBadge({ s }: { s: OrgStatus }) {
  return <Badge tone={s === "active" ? "up" : "neutral"}>{s === "active" ? tr("ui.staff.org.active") : tr("ui.staff.org.closed")}</Badge>;
}

function UnitHeader({ kind, u, manage, icon, onAdd, addLabel }: { kind: UnitKind; u: { id: number; code: string; name: string; status: OrgStatus }; manage: boolean; icon?: boolean; onAdd?: () => void; addLabel?: string }) {
  const patch = usePatchUnit(), toast = useToast();
  const toggle = () => {
    const status: OrgStatus = u.status === "active" ? "closed" : "active";
    patch.mutate({ kind, id: u.id, body: { status } }, {
      onSuccess: () => toast({ title: status === "closed" ? tr("ui.staff.org.closedOk") : tr("ui.staff.org.reopenOk") }),
      onError: (e) => toast({ title: tr("ui.staff.org.notChanged"), description: friendly(e).message }),
    });
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {icon && <Building2 className="size-4 text-muted" aria-hidden />}
        <h2 className={icon ? "text-base font-semibold" : "text-sm font-semibold"}>{u.name}</h2>
        <span className="text-xs text-muted">{tr(KIND[kind])} · {u.code}</span>
        <StatusBadge s={u.status} />
      </div>
      {manage && (
        <div className="flex flex-wrap gap-2">
          {onAdd && u.status === "active" && <Button variant="outline" size="sm" onClick={onAdd}><Plus className="size-3.5" aria-hidden />{addLabel}</Button>}
          <Button variant="ghost" size="sm" loading={patch.isPending} onClick={toggle}>{u.status === "active" ? tr("ui.staff.org.closeUnit") : tr("ui.staff.org.reopen")}</Button>
        </div>
      )}
    </div>
  );
}

const Members = ({ children }: { children: React.ReactNode[] }) =>
  children.length === 0 ? null : <ul className="divide-y divide-line rounded-md border border-line px-3">{children}</ul>;

function MemberRow({ m, manager, manage, placeLabel, onMove, onHistory }: { m: OrgMember | (Pick<OrgMember, "user_id" | "full_name" | "email" | "role" | "status"> & { job_title: null; manager_user_id: null }); manager: string | null; manage: boolean; placeLabel?: boolean; onMove: () => void; onHistory?: () => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium"><span className="truncate">{m.full_name}</span><Badge tone="brand">{roleName(m.role)}</Badge>{m.status !== "active" && <Badge tone="down">{tr("ui.staff.org.locked")}</Badge>}</p>
        <p className="break-words text-xs text-muted">{[m.job_title ?? m.email, manager && `${tr("ui.staff.org.manager")}: ${manager}`].filter(Boolean).join(" · ")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {onHistory && <Button variant="ghost" size="sm" onClick={onHistory}><History className="size-3.5" aria-hidden />{tr("ui.staff.org.history")}</Button>}
        {manage && <Button variant="outline" size="sm" onClick={onMove}><ArrowRightLeft className="size-3.5" aria-hidden />{placeLabel ? tr("ui.staff.org.place") : tr("ui.staff.org.move")}</Button>}
      </div>
    </li>
  );
}

function UnitDialog({ kind, parentId, onClose }: { kind: UnitKind; parentId?: number; onClose: () => void }) {
  const create = useCreateUnit(), toast = useToast();
  const [v, setV] = useState({ code: "", name: "" }), [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => { setV({ ...v, [k]: e.target.value }); setErrs({}); };
  const submit = () => {
    const e: Record<string, string> = {};
    if (!/^[A-Za-z0-9_-]{2,32}$/.test(v.code.trim())) e.code = tr("ui.staff.org.codeHint");
    if (v.name.trim().length < 2) e.name = tr("ui.staff.org.nameHint");
    if (Object.keys(e).length) { setErrs(e); return; }
    create.mutate({ kind, parentId, code: v.code.trim(), name: v.name.trim() }, {
      onSuccess: () => { toast({ title: tr("ui.staff.org.created", { name: v.name.trim() }) }); onClose(); },
      onError: (err) => { const f = friendly(err); setErrs({ ...f.fields, form: f.message }); },
    });
  };
  const label = tr(KIND[kind]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.org.createTitle", { kind: label })} className="max-h-[90dvh]">
        <div className="space-y-3">
          <Field label={tr("ui.staff.org.code")} htmlFor="o-code" error={errs.code} hint={tr("ui.staff.org.codeHint")}><Input id="o-code" value={v.code} onChange={set("code")} invalid={!!errs.code} autoComplete="off" /></Field>
          <Field label={tr("ui.staff.org.name")} htmlFor="o-name" error={errs.name}><Input id="o-name" value={v.name} onChange={set("name")} invalid={!!errs.name} autoComplete="off" /></Field>
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.org.cancel")}</Button></DialogClose><Button loading={create.isPending} onClick={submit}>{tr("ui.staff.org.create")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function MemberDialog({ d, people, target, onClose }: { d: OrgTree; people: Person[]; target: Target; onClose: () => void }) {
  const place = usePlaceStaff(), setMgr = useSetManager(), toast = useToast();
  const [v, setV] = useState({
    branch: target.branch_id ? String(target.branch_id) : "", dept: target.department_id ? String(target.department_id) : "", team: target.team_id ? String(target.team_id) : "",
    title: target.job_title ?? "", reason: "", manager: target.manager_user_id ? String(target.manager_user_id) : "",
  });
  const [err, setErr] = useState("");
  const branch = d.branches.find((b) => String(b.id) === v.branch), dept = branch?.departments.find((p) => String(p.id) === v.dept);
  const usable = <T extends { status: OrgStatus }>(xs: T[] | undefined) => (xs ?? []).filter((x) => x.status === "active");
  const submit = async () => {
    if (!v.branch) { setErr(tr("ui.staff.org.pickBranch")); return; }
    try {
      await place.mutateAsync({ userId: target.user_id, body: { branch_id: Number(v.branch), department_id: v.dept ? Number(v.dept) : null, team_id: v.team ? Number(v.team) : null, job_title: v.title.trim() || null, reason: v.reason.trim() || null } });
      const mgr = v.manager ? Number(v.manager) : null;
      if (mgr !== target.manager_user_id) await setMgr.mutateAsync({ userId: target.user_id, managerId: mgr });
      toast({ title: tr("ui.staff.org.saved") });
      onClose();
    } catch (e) { setErr(friendly(e).message); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.org.memberTitle", { name: target.full_name })} description={tr("ui.staff.org.memberDesc")} className="max-h-[90dvh]">
        <div className="space-y-3">
          <Field label={tr("ui.staff.org.kind.branches")} htmlFor="m-branch">
            <select id="m-branch" value={v.branch} onChange={(e) => { setV({ ...v, branch: e.target.value, dept: "", team: "" }); setErr(""); }} className={SELECT}>
              <option value="">{tr("ui.staff.org.choose")}</option>
              {usable(d.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          <Field label={tr("ui.staff.org.deptOptional")} htmlFor="m-dept">
            <select id="m-dept" value={v.dept} disabled={!branch} onChange={(e) => setV({ ...v, dept: e.target.value, team: "" })} className={SELECT}>
              <option value="">{tr("ui.staff.org.none")}</option>
              {usable(branch?.departments).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={tr("ui.staff.org.teamOptional")} htmlFor="m-team">
            <select id="m-team" value={v.team} disabled={!dept} onChange={(e) => setV({ ...v, team: e.target.value })} className={SELECT}>
              <option value="">{tr("ui.staff.org.none")}</option>
              {usable(dept?.teams).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <Field label={tr("ui.staff.org.jobTitle")} htmlFor="m-title"><Input id="m-title" value={v.title} maxLength={80} onChange={(e) => setV({ ...v, title: e.target.value })} autoComplete="off" /></Field>
          <Field label={tr("ui.staff.org.manager")} htmlFor="m-mgr">
            <select id="m-mgr" value={v.manager} onChange={(e) => setV({ ...v, manager: e.target.value })} className={SELECT}>
              <option value="">{tr("ui.staff.org.none")}</option>
              {people.filter((p) => p.user_id !== target.user_id).map((p) => <option key={p.user_id} value={p.user_id}>{p.full_name} ({roleName(p.role)})</option>)}
            </select>
          </Field>
          <Field label={tr("ui.staff.org.reason")} htmlFor="m-reason"><Input id="m-reason" value={v.reason} maxLength={255} onChange={(e) => setV({ ...v, reason: e.target.value })} autoComplete="off" /></Field>
          {err && <p role="alert" className="text-sm text-down">{err}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.org.cancel")}</Button></DialogClose><Button loading={place.isPending || setMgr.isPending} onClick={() => void submit()}>{tr("ui.staff.org.save")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ d, id, name, nameOf, onClose }: { d: OrgTree; id: number; name: string; nameOf: (id: number | null) => string; onClose: () => void }) {
  const q = useStaffHistory(id);
  const bn = new Map(d.branches.map((b) => [b.id, b.name] as const)), dn = new Map(d.branches.flatMap((b) => b.departments.map((p) => [p.id, p.name] as const))), tn = new Map(d.branches.flatMap((b) => b.departments.flatMap((p) => p.teams.map((t) => [t.id, t.name] as const))));
  const range = (a: string, b: string | null) => tr("ui.staff.org.range", { from: fmtDateTime(a), to: b ? fmtDateTime(b) : tr("ui.staff.org.now") });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.org.historyTitle", { name })} className="max-h-[90dvh] md:max-w-xl">
        <QueryView q={q} rows={3} render={(h) => (
          <div className="space-y-4">
            <section><h3 className="mb-1 text-sm font-semibold">{tr("ui.staff.org.historyPlacements")}</h3>
              {h.placements.length === 0 ? <p className="text-sm text-muted">{tr("ui.staff.org.historyEmpty")}</p> : (
                <ul className="space-y-2">{h.placements.map((p) => (
                  <li key={p.id} className="rounded-md border border-line p-2 text-sm">
                    <p className="font-medium">{[bn.get(p.branch_id), p.department_id && dn.get(p.department_id), p.team_id && tn.get(p.team_id)].filter(Boolean).join(" / ")}{p.job_title ? ` · ${p.job_title}` : ""}</p>
                    <p className="text-xs text-muted">{range(p.effective_from, p.effective_to)}{p.reason ? ` · ${p.reason}` : ""}</p>
                  </li>))}</ul>)}
            </section>
            <section><h3 className="mb-1 text-sm font-semibold">{tr("ui.staff.org.historyLines")}</h3>
              {h.reporting_lines.length === 0 ? <p className="text-sm text-muted">{tr("ui.staff.org.historyEmpty")}</p> : (
                <ul className="space-y-2">{h.reporting_lines.map((l) => (
                  <li key={l.id} className="rounded-md border border-line p-2 text-sm"><p className="font-medium">{nameOf(l.manager_user_id)}</p><p className="text-xs text-muted">{range(l.effective_from, l.effective_to)}</p></li>))}</ul>)}
            </section>
          </div>
        )} />
      </DialogContent>
    </Dialog>
  );
}
