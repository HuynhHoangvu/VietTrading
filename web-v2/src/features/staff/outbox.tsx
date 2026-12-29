"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account";
import { useOutboxEvent, useOutboxEvents, useOutboxStats, useRetryEvent, useRunWorker, type OutboxEvent, type OutboxStatus } from "@/lib/api/outbox";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { StaffPage, Stat } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
const ST_KEY = { pending: "ui.staff.outbox.st.pending", done: "ui.staff.outbox.st.done", dead: "ui.staff.outbox.st.dead" } as const;
const TYPE_KEY = { "trade.closed": "ui.staff.outbox.type.trade_closed", "funding.completed": "ui.staff.outbox.type.funding_completed" } as const;
const typeName = (t: string) => (t in TYPE_KEY ? tr(TYPE_KEY[t as keyof typeof TYPE_KEY]) : t);
const tone = (e: OutboxEvent) => (e.status === "done" ? "up" : e.status === "dead" ? "down" : e.attempts > 0 ? "warn" : "neutral");

export function Outbox() {
  const { roles } = useAccount(), manage = can(roles, "outbox.manage"), toast = useToast();
  const stats = useOutboxStats(), [status, setStatus] = useState<OutboxStatus | "">(""), list = useOutboxEvents(status), [open, setOpen] = useState<number | null>(null);
  const run = useRunWorker(), retry = useRetryEvent();
  const doRun = () => run.mutate(undefined, { onSuccess: (r) => toast({ title: tr("ui.staff.outbox.ran", { done: r.done ?? 0, pending: r.pending ?? 0, dead: r.dead ?? 0 }) }), onError: (e) => toast({ title: tr("ui.staff.outbox.failed"), description: friendly(e).message }) });
  const doRetry = (id: number) => retry.mutate(id, { onSuccess: () => toast({ title: tr("ui.staff.outbox.requeued") }), onError: (e) => toast({ title: tr("ui.staff.outbox.failed"), description: friendly(e).message }) });
  return (
    <StaffPage title={tr("ui.staff.outbox.title")} hint={tr("ui.staff.outbox.hint")} actions={manage ? <Button loading={run.isPending} onClick={doRun}>{tr("ui.staff.outbox.run")}</Button> : undefined}>
      <QueryView q={stats} rows={2} render={(s) => (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={tr("ui.staff.outbox.stat.pending")} value={s.pending} sub={s.oldest_pending_seconds ? tr("ui.staff.outbox.oldest", { s: s.oldest_pending_seconds }) : undefined} />
          <Stat label={tr("ui.staff.outbox.stat.retrying")} value={s.retrying} tone={s.retrying ? "warn" : undefined} />
          <Stat label={tr("ui.staff.outbox.stat.dead")} value={s.dead} tone={s.dead ? "down" : "up"} />
          <Stat label={tr("ui.staff.outbox.stat.done")} value={s.done} />
        </div>
      )} />
      <Card className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div><h2 className="text-base font-semibold">{tr("ui.staff.outbox.events")}</h2><p className="text-sm text-muted">{tr("ui.staff.outbox.eventsHint")}</p></div>
          <Field label={tr("ui.staff.outbox.filter")} htmlFor="ob-status">
            <select id="ob-status" value={status} onChange={(e) => setStatus(e.target.value as OutboxStatus | "")} className={SELECT}>
              <option value="">{tr("ui.staff.outbox.all")}</option>
              {(Object.keys(ST_KEY) as OutboxStatus[]).map((k) => <option key={k} value={k}>{tr(ST_KEY[k])}</option>)}
            </select>
          </Field>
        </div>
        <QueryView q={list} rows={4} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.outbox.none") }} render={(items) => (
          <DataTable caption={tr("ui.staff.outbox.events")} rowKey={(e: OutboxEvent) => e.id} rows={items} cols={[
            { key: "i", label: tr("ui.staff.outbox.colEvent"), primary: true, render: (e) => <button type="button" className="inline-flex min-h-11 items-center md:min-h-0 font-medium text-brand-text underline-offset-2 hover:underline" onClick={() => setOpen(e.id)}>#{e.id} · {typeName(e.event_type)}</button> },
            { key: "s", label: tr("ui.staff.outbox.colStatus"), render: (e) => <Badge tone={tone(e)}>{tr(ST_KEY[e.status])}{e.attempts > 0 ? ` · ${e.attempts}/${e.max_attempts}` : ""}</Badge> },
            { key: "t", label: tr("ui.staff.outbox.colTime"), render: (e) => fmtDateTime(e.created_at) },
            { key: "e", label: tr("ui.staff.outbox.colError"), hideCard: true, render: (e) => <span className="block max-w-72 truncate" title={e.last_error ?? undefined}>{e.last_error ?? "—"}</span> },
            { key: "a", label: "", align: "right", render: (e) => manage && (e.status === "dead" || e.attempts > 0) && e.status !== "done" ? <Button size="sm" variant="outline" loading={retry.isPending} onClick={() => doRetry(e.id)}>{tr("ui.staff.outbox.retry")}</Button> : null },
          ]} />
        )} />
      </Card>
      {open !== null && <EventDialog id={open} onClose={() => setOpen(null)} />}
    </StaffPage>
  );
}

function EventDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useOutboxEvent(id);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.outbox.detail", { id })} description={tr("ui.staff.outbox.detailHint")} className="max-h-[90dvh] overflow-y-auto">
        <QueryView q={q} rows={3} render={(e) => (
          <div className="space-y-3 text-sm">
            <p><span className="text-muted">{tr("ui.staff.outbox.correlation")}: </span><span className="break-all font-mono text-xs">{e.correlation_id}</span></p>
            {e.last_error && <p role="alert" className="break-words text-down">{e.last_error}</p>}
            <p className="text-muted">{tr("ui.staff.outbox.consumersDone")}: {e.consumers_done.length ? e.consumers_done.join(", ") : "—"}</p>
            <pre className="max-h-32 overflow-auto rounded-md bg-bg-alt p-2 text-xs">{JSON.stringify(e.payload, null, 2)}</pre>
            <div>
              <p className="font-medium">{tr("ui.staff.outbox.audit")}</p>
              {e.audit.length === 0 ? <p className="text-xs text-muted">{tr("ui.staff.outbox.noAudit")}</p> : <ul className="space-y-1 text-xs">{e.audit.map((a) => <li key={a.id}>{fmtDateTime(a.created_at)} · {a.action} · {a.entity_type} {a.entity_id}</li>)}</ul>}
            </div>
          </div>
        )} />
        <div className="mt-4 flex justify-end"><DialogClose asChild><Button variant="outline">{tr("ui.staff.outbox.close")}</Button></DialogClose></div>
      </DialogContent>
    </Dialog>
  );
}
