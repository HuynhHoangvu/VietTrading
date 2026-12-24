"use client";
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { CheckSquare, GripVertical, ListTodo, Plus } from "lucide-react";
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
  STAGES, useActivities, useAddActivity, useAddTask, useCreateLead, useDoneTask, useMoveLead, useOwners, usePipelineBoard, useSetLeadOwner, useTasks,
  type Board, type PCard, type Stage,
} from "@/lib/api/pipeline";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
export const STAGE_KEY: Record<Stage, string> = {
  new_lead: "ui.staff.pipeline.stage.new_lead", contacted: "ui.staff.pipeline.stage.contacted", interested: "ui.staff.pipeline.stage.interested", registered: "ui.staff.pipeline.stage.registered",
  verified: "ui.staff.pipeline.stage.verified", funded: "ui.staff.pipeline.stage.funded", active: "ui.staff.pipeline.stage.active", inactive: "ui.staff.pipeline.stage.inactive",
};
const KIND_KEY = { note: "ui.staff.pipeline.kind.note", call: "ui.staff.pipeline.kind.call", meeting: "ui.staff.pipeline.kind.meeting", stage_change: "ui.staff.pipeline.kind.stage_change", assign: "ui.staff.pipeline.kind.assign" } as const;

export function Pipeline() {
  const { roles: role } = useAccount(), edit = can(role, "pipeline.edit"), assign = can(role, "pipeline.assign");
  const q = usePipelineBoard(), move = useMoveLead(), toast = useToast();
  const [openId, setOpenId] = useState<number | null>(null), [adding, setAdding] = useState(false), [drag, setDrag] = useState<PCard | null>(null);
  // Chuột kéo sau 6px (để bấm vẫn mở được), cảm ứng nhấn giữ 250ms (để vuốt cuộn ngang không bị bắt), bàn phím qua tay nắm.
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }), useSensor(KeyboardSensor));
  const cardOf = (b: Board, id: number) => b.stages.flatMap((c) => c.cards).find((c) => c.id === id);
  const go = (id: number, stage: Stage) => move.mutate({ id, stage }, { onError: (e) => toast({ title: tr("ui.staff.pipeline.moveFailed"), description: friendly(e).message }) });
  const onEnd = (e: DragEndEvent) => {
    setDrag(null);
    const stage = e.over?.id as Stage | undefined, card = q.data && cardOf(q.data, Number(e.active.id));
    if (stage && card && card.stage !== stage) go(card.id, stage);
  };
  const onStart = (e: DragStartEvent) => setDrag(q.data ? cardOf(q.data, Number(e.active.id)) ?? null : null);
  return (
    <StaffPage title={tr("ui.staff.pipeline.title")} hint={tr("ui.staff.pipeline.hint")}
      actions={edit && <Button onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden />{tr("ui.staff.pipeline.addLead")}</Button>}>
      <QueryView q={q} rows={4} empty={{ when: (d) => d.total === 0, title: tr("ui.staff.pipeline.empty"), hint: tr("ui.staff.pipeline.emptyHint") }} render={(d) => (
        <DndContext sensors={sensors} onDragStart={onStart} onDragEnd={onEnd} onDragCancel={() => setDrag(null)}>
          <div className="relative -mx-3 flex snap-x gap-3 overflow-x-auto px-3 pb-3 md:mx-0 md:px-0" aria-label={tr("ui.staff.pipeline.board")}>
            {d.stages.map((c) => <Column key={c.stage} stage={c.stage} cards={c.cards} edit={edit} onOpen={setOpenId} onMove={go} />)}
          </div>
          <DragOverlay>{drag && <CardBody c={drag} />}</DragOverlay>
        </DndContext>
      )} />
      <TaskList onOpen={setOpenId} />
      {adding && <AddLead onClose={() => setAdding(false)} />}
      {openId !== null && q.data && cardOf(q.data, openId) && <LeadDialog key={openId} c={cardOf(q.data, openId)!} edit={edit} assign={assign} onMove={go} onClose={() => setOpenId(null)} />}
    </StaffPage>
  );
}

function Column({ stage, cards, edit, onOpen, onMove }: { stage: Stage; cards: PCard[]; edit: boolean; onOpen: (id: number) => void; onMove: (id: number, s: Stage) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  return (
    <section ref={setNodeRef} aria-label={tr(STAGE_KEY[stage])} className={cn("w-[82vw] max-w-72 shrink-0 snap-start rounded-lg border border-line bg-bg-alt p-2 sm:w-72", isOver && "ring-2 ring-brand")}>
      <h2 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold">{tr(STAGE_KEY[stage])}<Badge>{cards.length}</Badge></h2>
      <ul className="min-h-16 space-y-2">{cards.map((c) => <li key={c.id}><DraggableCard c={c} edit={edit} onOpen={() => onOpen(c.id)} onMove={(s) => onMove(c.id, s)} /></li>)}</ul>
    </section>
  );
}

function DraggableCard({ c, edit, onOpen, onMove }: { c: PCard; edit: boolean; onOpen: () => void; onMove: (s: Stage) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: c.id, disabled: !edit });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform) }} className={cn(isDragging && "opacity-40")}>
      <div className="flex items-stretch gap-1 rounded-md border border-line bg-bg">
        {edit && <button type="button" aria-label={tr("ui.staff.pipeline.dragHandle", { name: c.full_name })} className="inline-flex min-w-11 touch-none items-center justify-center rounded-l-md text-muted hover:bg-brand-soft" {...listeners} {...attributes}><GripVertical className="size-4" aria-hidden /></button>}
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 p-2 text-left"><CardBody c={c} bare /></button>
      </div>
      {edit && (
        <label className="mt-1 block"><span className="sr-only">{tr("ui.staff.pipeline.moveTo")}</span>
          <select value={c.stage} onChange={(e) => onMove(e.target.value as Stage)} className="min-h-11 w-full rounded-md border border-line bg-bg px-2 text-xs md:min-h-8">
            {STAGES.map((s) => <option key={s} value={s}>{tr("ui.staff.pipeline.moveToStage", { stage: tr(STAGE_KEY[s]) })}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

function CardBody({ c, bare }: { c: PCard; bare?: boolean }) {
  return (
    <div className={cn("min-w-0 space-y-0.5", !bare && "rounded-md border border-line bg-bg p-2 shadow-lg")}>
      <p className="truncate text-sm font-medium">{c.full_name}</p>
      <p className="truncate text-xs text-muted">{c.email ?? c.phone ?? "—"}</p>
      <p className="flex flex-wrap items-center gap-1 text-xs text-muted"><span className="truncate">{c.owner_name ?? tr("ui.staff.pipeline.unowned")}</span>{c.open_tasks > 0 && <Badge tone="warn">{tr("ui.staff.pipeline.tasksOpen", { n: c.open_tasks })}</Badge>}</p>
    </div>
  );
}

function TaskList({ onOpen }: { onOpen: (id: number) => void }) {
  const q = useTasks(), done = useDoneTask();
  return (
    <Card className="space-y-2">
      <h2 className="flex items-center gap-2 text-base font-semibold"><ListTodo className="size-4" aria-hidden />{tr("ui.staff.pipeline.tasks")}</h2>
      <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.pipeline.noTasks") }} render={(ts) => (
        <ul className="divide-y divide-line">
          {ts.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0"><p className="truncate text-sm font-medium">{t.title}</p><p className="truncate text-xs text-muted">{t.lead_name} · {t.due_at ? fmtDateTime(t.due_at) : tr("ui.staff.pipeline.noDue")}</p></div>
              <div className="flex gap-2"><Button variant="ghost" size="sm" onClick={() => onOpen(t.lead_id)}>{tr("ui.staff.pipeline.open")}</Button><Button variant="outline" size="sm" loading={done.isPending} onClick={() => done.mutate({ id: t.id, done: true })}><CheckSquare className="size-3.5" aria-hidden />{tr("ui.staff.pipeline.markDone")}</Button></div>
            </li>
          ))}
        </ul>
      )} />
    </Card>
  );
}

function AddLead({ onClose }: { onClose: () => void }) {
  const m = useCreateLead(), toast = useToast();
  const [v, setV] = useState({ full_name: "", email: "", phone: "" }), [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => { setV({ ...v, [k]: e.target.value }); setErrs({}); };
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.full_name.trim().length < 2) e.full_name = tr("ui.staff.pipeline.nameHint");
    if (v.email && !/^\S+@\S+\.\S+$/.test(v.email.trim())) e.email = tr("ui.staff.pipeline.emailHint");
    if (Object.keys(e).length) { setErrs(e); return; }
    m.mutate({ full_name: v.full_name.trim(), email: v.email.trim() || undefined, phone: v.phone.trim() || undefined }, {
      onSuccess: () => { toast({ title: tr("ui.staff.pipeline.leadCreated") }); onClose(); },
      onError: (err) => { const f = friendly(err); setErrs({ ...f.fields, form: f.message }); },
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.pipeline.addLead")} className="max-h-[90dvh]">
        <div className="space-y-3">
          <Field label={tr("ui.staff.pipeline.fullName")} htmlFor="l-name" error={errs.full_name}><Input id="l-name" value={v.full_name} onChange={set("full_name")} invalid={!!errs.full_name} autoComplete="off" /></Field>
          <Field label="Email" htmlFor="l-email" error={errs.email}><Input id="l-email" type="email" value={v.email} onChange={set("email")} invalid={!!errs.email} autoComplete="off" /></Field>
          <Field label={tr("ui.staff.pipeline.phone")} htmlFor="l-phone"><Input id="l-phone" inputMode="tel" value={v.phone} onChange={set("phone")} autoComplete="off" /></Field>
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.pipeline.cancel")}</Button></DialogClose><Button loading={m.isPending} onClick={submit}>{tr("ui.staff.pipeline.create")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function LeadDialog({ c, edit, assign, onMove, onClose }: { c: PCard; edit: boolean; assign: boolean; onMove: (id: number, s: Stage) => void; onClose: () => void }) {
  const acts = useActivities(c.id), addAct = useAddActivity(), addTask = useAddTask(), owners = useOwners(assign), setOwner = useSetLeadOwner(), toast = useToast();
  const [note, setNote] = useState(""), [task, setTask] = useState(""), [due, setDue] = useState("");
  const fail = (e: unknown) => toast({ title: tr("ui.staff.pipeline.moveFailed"), description: friendly(e).message });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={c.full_name} description={[c.email, c.phone].filter(Boolean).join(" · ") || undefined} className="max-h-[90dvh] md:max-w-xl">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("ui.staff.pipeline.stage.label")} htmlFor="d-stage">
              <select id="d-stage" value={c.stage} disabled={!edit} onChange={(e) => onMove(c.id, e.target.value as Stage)} className={SELECT}>{STAGES.map((s) => <option key={s} value={s}>{tr(STAGE_KEY[s])}</option>)}</select>
            </Field>
            <Field label={tr("ui.staff.pipeline.owner")} htmlFor="d-owner">
              {assign ? (
                <select id="d-owner" value={c.owner_user_id ?? ""} onChange={(e) => setOwner.mutate({ id: c.id, owner: e.target.value ? Number(e.target.value) : null }, { onSuccess: () => toast({ title: tr("ui.staff.pipeline.ownerChanged") }), onError: fail })} className={SELECT}>
                  <option value="">{tr("ui.staff.pipeline.unowned")}</option>
                  {(owners.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.full_name} ({tr(`role.${o.role}`)})</option>)}
                </select>
              ) : <p className="min-h-11 py-2.5 text-sm md:min-h-10">{c.owner_name ?? tr("ui.staff.pipeline.unowned")}</p>}
            </Field>
          </div>
          {edit && (
            <div className="space-y-2">
              <Field label={tr("ui.staff.pipeline.addNote")} htmlFor="d-note"><Input id="d-note" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} autoComplete="off" /></Field>
              <Button variant="outline" size="sm" disabled={!note.trim()} loading={addAct.isPending} onClick={() => addAct.mutate({ id: c.id, kind: "note", body: note.trim() }, { onSuccess: () => setNote(""), onError: fail })}>{tr("ui.staff.pipeline.saveNote")}</Button>
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <Field label={tr("ui.staff.pipeline.addTask")} htmlFor="d-task"><Input id="d-task" value={task} maxLength={160} onChange={(e) => setTask(e.target.value)} autoComplete="off" /></Field>
                <Field label={tr("ui.staff.pipeline.dueAt")} htmlFor="d-due"><Input id="d-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
              </div>
              <Button variant="outline" size="sm" disabled={task.trim().length < 2} loading={addTask.isPending} onClick={() => addTask.mutate({ lead_id: c.id, title: task.trim(), due_at: due ? new Date(due).toISOString() : undefined }, { onSuccess: () => { setTask(""); setDue(""); }, onError: fail })}>{tr("ui.staff.pipeline.saveTask")}</Button>
            </div>
          )}
          <section><h3 className="mb-1 text-sm font-semibold">{tr("ui.staff.pipeline.activity")}</h3>
            <QueryView q={acts} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.pipeline.noActivity") }} render={(list) => (
              <ul className="max-h-56 space-y-2 overflow-auto">{list.map((a) => (
                <li key={a.id} className="rounded-md border border-line p-2 text-sm">
                  <p className="font-medium">{tr(KIND_KEY[a.kind])}{a.kind === "stage_change" && a.to_value ? `: ${a.from_value ? tr(STAGE_KEY[a.from_value as Stage]) : "—"} → ${tr(STAGE_KEY[a.to_value as Stage])}` : ""}</p>
                  {a.body && a.body !== "auto" && <p className="text-muted">{a.body}</p>}
                  <p className="text-xs text-muted">{fmtDateTime(a.created_at)} · {a.actor_name ?? tr("ui.staff.pipeline.system")}</p>
                </li>))}</ul>
            )} />
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
