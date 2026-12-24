"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { DOC_KEY, KYC_KEY } from "@/features/staff/compliance";
import { CAT_KEY, SLA_KEY, SLA_TONE, TICKET_KEY } from "@/features/staff/support";
import { useMyKyc, useSubmitKyc, type DocType } from "@/lib/api/compliance";
import { friendly } from "@/lib/api/problem";
import { useCreateTicket, useKb, useMyReply, useMyTicket, useMyTickets, type Category } from "@/lib/api/support";
import { fmtDateTime } from "@/lib/format";
import { runtimeLocale, tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
const PROFILE_KEY = { none: "ui.support.kyc.none", pending: "ui.support.kyc.pending", verified: "ui.support.kyc.verified", rejected: "ui.support.kyc.rejected" } as const;

export function SupportPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 md:p-6">
      <div><h1 className="text-xl font-bold">{tr("ui.support.title")}</h1><p className="mt-0.5 text-sm text-muted">{tr("ui.support.hint")}</p></div>
      <Kyc />
      <Tickets />
      <Help />
    </div>
  );
}

function Kyc() {
  const q = useMyKyc(), m = useSubmitKyc(), toast = useToast();
  const [type, setType] = useState<DocType>("id_card"), [file, setFile] = useState(""), [docs, setDocs] = useState<{ doc_type: DocType; file_name: string }[]>([]), [err, setErr] = useState("");
  const add = () => { if (!file.trim()) { setErr(tr("ui.support.kyc.fileNeeded")); return; } setDocs([...docs, { doc_type: type, file_name: file.trim() }]); setFile(""); setErr(""); };
  const send = () => m.mutate(docs, { onSuccess: () => { toast({ title: tr("ui.support.kyc.sent") }); setDocs([]); }, onError: (e) => setErr(friendly(e).message) });
  return (
    <Card className="space-y-3">
      <div><h2 className="text-base font-semibold">{tr("ui.support.kyc.title")}</h2><p className="text-sm text-muted">{tr("ui.support.kyc.hint")}</p></div>
      <QueryView q={q} rows={2} render={(k) => (
        <div className="space-y-3">
          <p className="text-sm">{tr("ui.support.kyc.status")}: <Badge tone={k.kyc_status === "verified" ? "up" : k.kyc_status === "rejected" ? "down" : k.kyc_status === "pending" ? "warn" : "neutral"}>{tr(PROFILE_KEY[k.kyc_status])}</Badge></p>
          {k.request?.review_note && <p className="text-sm text-muted">{tr("ui.support.kyc.note", { note: k.request.review_note })}</p>}
          {k.request && <p className="text-xs text-muted">{tr(KYC_KEY[k.request.status])} · {k.request.documents.map((d) => `${tr(DOC_KEY[d.doc_type])}: ${d.file_name}`).join(", ")}</p>}
          {k.kyc_status !== "verified" && k.request?.status !== "pending" && (
            <div className="space-y-2 rounded-md border border-line p-3">
              <p className="text-xs text-muted">{tr("ui.support.kyc.simNote")}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label={tr("ui.support.kyc.docType")} htmlFor="kc-type"><select id="kc-type" value={type} onChange={(e) => setType(e.target.value as DocType)} className={SELECT}>{(Object.keys(DOC_KEY) as DocType[]).map((d) => <option key={d} value={d}>{tr(DOC_KEY[d])}</option>)}</select></Field>
                <Field label={tr("ui.support.kyc.fileName")} htmlFor="kc-file"><Input id="kc-file" value={file} maxLength={120} autoComplete="off" onChange={(e) => { setFile(e.target.value); setErr(""); }} /></Field>
              </div>
              <ul className="text-sm">{docs.map((d, i) => <li key={i}>{tr(DOC_KEY[d.doc_type])}: {d.file_name}</li>)}</ul>
              {err && <p role="alert" className="text-sm text-down">{err}</p>}
              <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={add}>{tr("ui.support.kyc.addDoc")}</Button><Button loading={m.isPending} disabled={docs.length === 0} onClick={send}>{tr("ui.support.kyc.submit")}</Button></div>
            </div>
          )}
        </div>
      )} />
    </Card>
  );
}

function Tickets() {
  const q = useMyTickets(), create = useCreateTicket(), toast = useToast(), [open, setOpen] = useState<number | null>(null);
  const [f, setF] = useState({ subject: "", category: "other" as Category, body: "" }), [err, setErr] = useState("");
  const send = () => {
    if (f.subject.trim().length < 3 || !f.body.trim()) { setErr(tr("ui.support.tk.needed")); return; }
    create.mutate({ ...f, subject: f.subject.trim(), body: f.body.trim() }, { onSuccess: () => { toast({ title: tr("ui.support.tk.created") }); setF({ ...f, subject: "", body: "" }); setErr(""); }, onError: (e) => setErr(friendly(e).message) });
  };
  return (
    <Card className="space-y-3">
      <div><h2 className="text-base font-semibold">{tr("ui.support.tk.title")}</h2><p className="text-sm text-muted">{tr("ui.support.tk.hint")}</p></div>
      <div className="space-y-2 rounded-md border border-line p-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={tr("ui.support.tk.subject")} htmlFor="tk-subject"><Input id="tk-subject" value={f.subject} maxLength={160} autoComplete="off" onChange={(e) => { setF({ ...f, subject: e.target.value }); setErr(""); }} /></Field>
          <Field label={tr("ui.support.tk.category")} htmlFor="tk-cat"><select id="tk-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as Category })} className={SELECT}>{(Object.keys(CAT_KEY) as Category[]).map((k) => <option key={k} value={k}>{tr(CAT_KEY[k])}</option>)}</select></Field>
        </div>
        <Field label={tr("ui.support.tk.body")} htmlFor="tk-body"><textarea id="tk-body" value={f.body} maxLength={2000} rows={3} onChange={(e) => { setF({ ...f, body: e.target.value }); setErr(""); }} className="w-full rounded-md border border-line bg-bg p-2 text-base md:text-sm" /></Field>
        {err && <p role="alert" className="text-sm text-down">{err}</p>}
        <Button loading={create.isPending} onClick={send}>{tr("ui.support.tk.create")}</Button>
      </div>
      <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.support.tk.none") }} render={(list) => (
        <ul className="space-y-2">{list.map((t) => (
          <li key={t.id}><button type="button" onClick={() => setOpen(t.id)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-md border border-line p-3 text-left text-sm hover:bg-bg-alt">
            <span className="font-medium">#{t.id} · {t.subject}</span><span className="flex gap-1"><Badge tone={SLA_TONE[t.sla]}>{tr(SLA_KEY[t.sla])}</Badge><Badge tone={t.status === "resolved" || t.status === "closed" ? "up" : "warn"}>{tr(TICKET_KEY[t.status])}</Badge></span>
          </button></li>))}</ul>
      )} />
      {open !== null && <Thread id={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function Thread({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useMyTicket(id), reply = useMyReply(), [body, setBody] = useState(""), [err, setErr] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.support.tk.thread", { id })} description={tr("ui.support.tk.threadHint")} className="max-h-[90dvh] overflow-y-auto">
        <QueryView q={q} rows={3} render={(t) => (
          <div className="space-y-3 text-sm">
            <p className="font-medium">{t.subject}</p>
            <ul className="space-y-1">{t.messages.map((m) => <li key={m.id} className={m.author_user_id === t.user_id ? "rounded-md bg-bg-alt p-2 text-xs" : "rounded-md border border-line p-2 text-xs"}><span className="font-medium">{m.author_name}</span> · {fmtDateTime(m.created_at)}<br />{m.body}</li>)}</ul>
            {t.status === "closed" ? <p className="text-xs text-muted">{tr("ui.support.tk.closedNote")}</p> : (
              <div className="space-y-2">
                <Field label={tr("ui.support.tk.reply")} htmlFor="mt-reply"><textarea id="mt-reply" value={body} maxLength={2000} rows={3} onChange={(e) => { setBody(e.target.value); setErr(""); }} className="w-full rounded-md border border-line bg-bg p-2 text-base md:text-sm" /></Field>
                {err && <p role="alert" className="text-sm text-down">{err}</p>}
                <Button loading={reply.isPending} disabled={!body.trim()} onClick={() => reply.mutate({ id, body: body.trim() }, { onSuccess: () => setBody(""), onError: (e) => setErr(friendly(e).message) })}>{tr("ui.support.tk.send")}</Button>
              </div>
            )}
          </div>
        )} />
        <div className="mt-4 flex justify-end"><DialogClose asChild><Button variant="outline">{tr("ui.support.tk.close")}</Button></DialogClose></div>
      </DialogContent>
    </Dialog>
  );
}

function Help() {
  const q = useKb(), en = runtimeLocale() === "en";
  return (
    <Card className="space-y-3">
      <h2 className="text-base font-semibold">{tr("ui.support.kb.title")}</h2>
      <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.support.kb.none") }} render={(list) => (
        <ul className="space-y-2">{list.map((a) => (
          <li key={a.slug}><details className="rounded-md border border-line p-3 text-sm"><summary className="min-h-6 cursor-pointer font-medium">{en ? a.title_en : a.title_vi}</summary><p className="mt-2 whitespace-pre-line text-muted">{en ? a.body_en : a.body_vi}</p></details></li>))}</ul>
      )} />
    </Card>
  );
}
