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
import { useAssignTicket, usePatchTicket, useStaffReply, useTicket, useTickets, type Category, type Priority, type Sla, type Ticket, type TicketStatus } from "@/lib/api/support";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
export const TICKET_KEY: Record<TicketStatus, string> = { open: "ui.staff.support.st.open", pending: "ui.staff.support.st.pending", resolved: "ui.staff.support.st.resolved", closed: "ui.staff.support.st.closed" };
export const PRIO_KEY: Record<Priority, string> = { low: "ui.staff.support.prio.low", normal: "ui.staff.support.prio.normal", high: "ui.staff.support.prio.high", urgent: "ui.staff.support.prio.urgent" };
export const CAT_KEY: Record<Category, string> = { account: "ui.staff.support.cat.account", funding: "ui.staff.support.cat.funding", trading: "ui.staff.support.cat.trading", kyc: "ui.staff.support.cat.kyc", other: "ui.staff.support.cat.other" };
export const SLA_KEY: Record<Sla, string> = { ok: "ui.staff.support.sla.ok", at_risk: "ui.staff.support.sla.at_risk", breached: "ui.staff.support.sla.breached", met: "ui.staff.support.sla.met" };
export const SLA_TONE: Record<Sla, "up" | "warn" | "down" | "neutral"> = { ok: "neutral", at_risk: "warn", breached: "down", met: "up" };
const NEXT: Record<TicketStatus, TicketStatus[]> = { open: ["pending", "resolved", "closed"], pending: ["open", "resolved", "closed"], resolved: ["open", "closed"], closed: [] };

export function SupportDesk() {
  const [status, setStatus] = useState<TicketStatus | "">("open"), [assigned, setAssigned] = useState<"" | "me" | "none">(""), q = useTickets(status, assigned), [open, setOpen] = useState<number | null>(null);
  return (
    <StaffPage title={tr("ui.staff.support.title")} hint={tr("ui.staff.support.hint")}>
      <Card className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={tr("ui.staff.support.filterStatus")} htmlFor="tk-status"><select id="tk-status" value={status} onChange={(e) => setStatus(e.target.value as TicketStatus | "")} className={SELECT}><option value="">{tr("ui.staff.support.all")}</option>{(Object.keys(TICKET_KEY) as TicketStatus[]).map((k) => <option key={k} value={k}>{tr(TICKET_KEY[k])}</option>)}</select></Field>
          <Field label={tr("ui.staff.support.filterOwner")} htmlFor="tk-owner"><select id="tk-owner" value={assigned} onChange={(e) => setAssigned(e.target.value as "" | "me" | "none")} className={SELECT}><option value="">{tr("ui.staff.support.all")}</option><option value="me">{tr("ui.staff.support.mine")}</option><option value="none">{tr("ui.staff.support.unassigned")}</option></select></Field>
        </div>
        <QueryView q={q} rows={4} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.support.none") }} render={(list) => (
          <DataTable caption={tr("ui.staff.support.title")} rowKey={(t: Ticket) => t.id} rows={list} cols={[
            { key: "s", label: tr("ui.staff.support.colSubject"), primary: true, render: (t) => <button type="button" className="min-h-10 text-left font-medium text-brand md:min-h-0 underline-offset-2 hover:underline" onClick={() => setOpen(t.id)}>#{t.id} · {t.subject}</button> },
            { key: "u", label: tr("ui.staff.support.colCustomer"), hideCard: true, render: (t) => t.email ?? "—" },
            { key: "p", label: tr("ui.staff.support.colPriority"), render: (t) => tr(PRIO_KEY[t.priority]) },
            { key: "st", label: tr("ui.staff.support.colStatus"), render: (t) => <Badge tone={t.status === "closed" || t.status === "resolved" ? "up" : "warn"}>{tr(TICKET_KEY[t.status])}</Badge> },
            { key: "sla", label: tr("ui.staff.support.colSla"), render: (t) => <Badge tone={SLA_TONE[t.sla]}>{tr(SLA_KEY[t.sla])}</Badge> },
            { key: "a", label: tr("ui.staff.support.colAssignee"), hideCard: true, render: (t) => t.assignee_name ?? "—" },
          ]} />
        )} />
      </Card>
      {open !== null && <TicketDialog id={open} onClose={() => setOpen(null)} />}
    </StaffPage>
  );
}

function TicketDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { roles, user } = useAccount(), assignAny = can(roles, "support.tickets.assign"), toast = useToast();
  const q = useTicket(id), reply = useStaffReply(), patch = usePatchTicket(), assign = useAssignTicket();
  const [body, setBody] = useState(""), [internal, setInternal] = useState(false), [uid, setUid] = useState(""), [err, setErr] = useState("");
  const fail = (e: unknown) => setErr(friendly(e).message);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.support.ticketTitle", { id })} description={tr("ui.staff.support.ticketHint")} className="max-h-[90dvh] overflow-y-auto">
        <QueryView q={q} rows={3} render={(t) => (
          <div className="space-y-3 text-sm">
            <p className="font-medium">{t.subject}</p>
            <p className="text-xs text-muted">{t.email} · {tr(CAT_KEY[t.category])} · {tr(PRIO_KEY[t.priority])} · {tr("ui.staff.support.due", { time: fmtDateTime(t.sla_due_at) })}</p>
            <ul className="space-y-1">{t.messages.map((m) => (
              <li key={m.id} className={m.is_internal ? "rounded-md border border-dashed border-ref p-2 text-xs" : "rounded-md bg-bg-alt p-2 text-xs"}>
                <span className="font-medium">{m.author_name}</span> · {fmtDateTime(m.created_at)}{m.is_internal && <Badge tone="warn" className="ml-2">{tr("ui.staff.support.internal")}</Badge>}<br />{m.body}
              </li>))}</ul>
            {t.status !== "closed" && (
              <div className="space-y-2">
                <Field label={tr("ui.staff.support.reply")} htmlFor="tk-reply"><textarea id="tk-reply" value={body} maxLength={2000} rows={3} onChange={(e) => { setBody(e.target.value); setErr(""); }} className="w-full rounded-md border border-line bg-bg p-2 text-base md:text-sm" /></Field>
                <label className="flex min-h-11 items-center gap-2 text-sm md:min-h-0"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} className="size-4" />{tr("ui.staff.support.internalNote")}</label>
                <Button loading={reply.isPending} disabled={!body.trim()} onClick={() => reply.mutate({ id, body: body.trim(), internal }, { onSuccess: () => { setBody(""); toast({ title: tr("ui.staff.support.sent") }); }, onError: fail })}>{tr("ui.staff.support.send")}</Button>
              </div>
            )}
            <div className="space-y-2 border-t border-line pt-3">
              <div className="flex flex-wrap gap-2">{NEXT[t.status].map((s) => <Button key={s} size="sm" variant="outline" onClick={() => patch.mutate({ id, status: s }, { onError: fail })}>{tr("ui.staff.support.moveTo", { status: tr(TICKET_KEY[s]) })}</Button>)}</div>
              <Field label={tr("ui.staff.support.colPriority")} htmlFor="tk-prio"><select id="tk-prio" value={t.priority} onChange={(e) => patch.mutate({ id, priority: e.target.value as Priority }, { onError: fail })} className={SELECT}>{(Object.keys(PRIO_KEY) as Priority[]).map((k) => <option key={k} value={k}>{tr(PRIO_KEY[k])}</option>)}</select></Field>
              <div className="flex flex-wrap items-end gap-2">
                <Button size="sm" variant="outline" disabled={t.assigned_to === user?.id} onClick={() => assign.mutate({ id, user_id: user?.id ?? null }, { onError: fail })}>{tr("ui.staff.support.takeIt")}</Button>
                {assignAny && <><Field label={tr("ui.staff.support.assignTo")} htmlFor="tk-assign"><Input id="tk-assign" inputMode="numeric" value={uid} onChange={(e) => setUid(e.target.value)} /></Field><Button size="sm" disabled={!/^\d+$/.test(uid)} onClick={() => assign.mutate({ id, user_id: Number(uid) }, { onSuccess: () => setUid(""), onError: fail })}>{tr("ui.staff.support.assign")}</Button></>}
              </div>
              {err && <p role="alert" className="text-sm text-down">{err}</p>}
            </div>
          </div>
        )} />
        <div className="mt-4 flex justify-end"><DialogClose asChild><Button variant="outline">{tr("ui.staff.support.close")}</Button></DialogClose></div>
      </DialogContent>
    </Dialog>
  );
}
