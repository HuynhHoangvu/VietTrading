"use client";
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
  useAddCaseNote, useCase, useCases, useDecideKyc, useKycQueue, useOpenCase, usePatchCase,
  type CaseKind, type CaseStatus, type DocType, type KycStatus, type Severity,
} from "@/lib/api/compliance";
import { friendly } from "@/lib/api/problem";
import { fmtDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const SELECT = "min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";
export const KYC_KEY: Record<KycStatus, string> = { pending: "ui.staff.compliance.kyc.pending", needs_info: "ui.staff.compliance.kyc.needs_info", approved: "ui.staff.compliance.kyc.approved", rejected: "ui.staff.compliance.kyc.rejected" };
export const DOC_KEY: Record<DocType, string> = { id_card: "ui.staff.compliance.doc.id_card", passport: "ui.staff.compliance.doc.passport", address_proof: "ui.staff.compliance.doc.address_proof", selfie: "ui.staff.compliance.doc.selfie" };
const CASE_KEY: Record<CaseStatus, string> = { open: "ui.staff.compliance.case.open", in_review: "ui.staff.compliance.case.in_review", escalated: "ui.staff.compliance.case.escalated", closed: "ui.staff.compliance.case.closed" };
const KIND_KEY: Record<CaseKind, string> = { kyc_review: "ui.staff.compliance.kind.kyc_review", suspicious_activity: "ui.staff.compliance.kind.suspicious_activity", sanction_screening: "ui.staff.compliance.kind.sanction_screening", other: "ui.staff.compliance.kind.other" };
const SEV_KEY: Record<Severity, string> = { low: "ui.staff.compliance.sev.low", medium: "ui.staff.compliance.sev.medium", high: "ui.staff.compliance.sev.high" };
const KYC_TONE: Record<KycStatus, "warn" | "up" | "down" | "neutral"> = { pending: "warn", needs_info: "neutral", approved: "up", rejected: "down" };
const CASE_NEXT: Record<CaseStatus, CaseStatus[]> = { open: ["in_review", "escalated", "closed"], in_review: ["open", "escalated", "closed"], escalated: ["in_review", "closed"], closed: [] };

export function Compliance() {
  return (
    <StaffPage title={tr("ui.staff.compliance.title")} hint={tr("ui.staff.compliance.hint")}>
      <Kyc />
      <Cases />
    </StaffPage>
  );
}

function Kyc() {
  const { roles } = useAccount(), review = can(roles, "kyc.review"), toast = useToast();
  const [status, setStatus] = useState<KycStatus | "">("pending"), [note, setNote] = useState(""), q = useKycQueue(status), m = useDecideKyc();
  const go = (id: number, decision: "approve" | "reject" | "needs_info") => {
    if (decision !== "approve" && note.trim().length < 3) { toast({ title: tr("ui.staff.compliance.noteNeeded") }); return; }
    m.mutate({ id, decision, note: note.trim() || undefined }, { onSuccess: () => { toast({ title: tr("ui.staff.compliance.decided") }); setNote(""); }, onError: (e) => toast({ title: tr("ui.staff.compliance.failed"), description: friendly(e).message }) });
  };
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h2 className="text-base font-semibold">{tr("ui.staff.compliance.kycTitle")}</h2><p className="text-sm text-muted">{tr("ui.staff.compliance.kycHint")}</p></div>
        <Field label={tr("ui.staff.compliance.filter")} htmlFor="kyc-status">
          <select id="kyc-status" value={status} onChange={(e) => setStatus(e.target.value as KycStatus | "")} className={SELECT}>
            <option value="">{tr("ui.staff.compliance.all")}</option>
            {(Object.keys(KYC_KEY) as KycStatus[]).map((k) => <option key={k} value={k}>{tr(KYC_KEY[k])}</option>)}
          </select>
        </Field>
      </div>
      {review && <Field label={tr("ui.staff.compliance.note")} htmlFor="kyc-note"><Input id="kyc-note" value={note} maxLength={255} autoComplete="off" onChange={(e) => setNote(e.target.value)} /></Field>}
      <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.compliance.noKyc") }} render={(list) => (
        <ul className="space-y-2">{list.map((k) => (
          <li key={k.id} className="space-y-1 rounded-md border border-line p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{k.full_name} · <span className="text-muted">{k.email}</span></p><Badge tone={KYC_TONE[k.status]}>{tr(KYC_KEY[k.status])}</Badge></div>
            <p className="text-xs text-muted">{tr("ui.staff.compliance.submitted", { time: fmtDateTime(k.submitted_at) })}</p>
            <ul className="text-xs">{k.documents.map((d, i) => <li key={i}>{tr(DOC_KEY[d.doc_type])}: {d.file_name}</li>)}</ul>
            {k.review_note && <p className="text-xs text-muted">{k.review_note}</p>}
            {review && k.status === "pending" && (
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" loading={m.isPending} onClick={() => go(k.id, "approve")}>{tr("ui.staff.compliance.approve")}</Button>
                <Button size="sm" variant="outline" onClick={() => go(k.id, "needs_info")}>{tr("ui.staff.compliance.needsInfo")}</Button>
                <Button size="sm" variant="outline" onClick={() => go(k.id, "reject")}>{tr("ui.staff.compliance.reject")}</Button>
              </div>
            )}
          </li>))}</ul>
      )} />
    </Card>
  );
}

function Cases() {
  const { roles } = useAccount(), manage = can(roles, "compliance.cases.manage"), toast = useToast();
  const [status, setStatus] = useState<CaseStatus | "">(""), q = useCases(status), [open, setOpen] = useState<number | null>(null), create = useOpenCase();
  const [f, setF] = useState({ summary: "", kind: "other" as CaseKind, severity: "medium" as Severity, user_id: "" }), [err, setErr] = useState("");
  const send = () => {
    if (f.summary.trim().length < 3) { setErr(tr("ui.staff.compliance.summaryNeeded")); return; }
    if (f.user_id && !/^\d+$/.test(f.user_id)) { setErr(tr("ui.staff.compliance.userInvalid")); return; }
    create.mutate({ kind: f.kind, severity: f.severity, summary: f.summary.trim(), ...(f.user_id ? { user_id: Number(f.user_id) } : {}) }, { onSuccess: () => { toast({ title: tr("ui.staff.compliance.opened") }); setF({ ...f, summary: "", user_id: "" }); setErr(""); }, onError: (e) => setErr(friendly(e).message) });
  };
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h2 className="text-base font-semibold">{tr("ui.staff.compliance.casesTitle")}</h2><p className="text-sm text-muted">{tr("ui.staff.compliance.casesHint")}</p></div>
        <Field label={tr("ui.staff.compliance.filter")} htmlFor="case-status">
          <select id="case-status" value={status} onChange={(e) => setStatus(e.target.value as CaseStatus | "")} className={SELECT}>
            <option value="">{tr("ui.staff.compliance.all")}</option>
            {(Object.keys(CASE_KEY) as CaseStatus[]).map((k) => <option key={k} value={k}>{tr(CASE_KEY[k])}</option>)}
          </select>
        </Field>
      </div>
      {manage && (
        <div className="space-y-2 rounded-md border border-line p-3">
          <Field label={tr("ui.staff.compliance.summary")} htmlFor="cs-summary"><Input id="cs-summary" value={f.summary} maxLength={255} autoComplete="off" onChange={(e) => { setF({ ...f, summary: e.target.value }); setErr(""); }} /></Field>
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label={tr("ui.staff.compliance.kindLabel")} htmlFor="cs-kind"><select id="cs-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as CaseKind })} className={SELECT}>{(Object.keys(KIND_KEY) as CaseKind[]).map((k) => <option key={k} value={k}>{tr(KIND_KEY[k])}</option>)}</select></Field>
            <Field label={tr("ui.staff.compliance.sevLabel")} htmlFor="cs-sev"><select id="cs-sev" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value as Severity })} className={SELECT}>{(Object.keys(SEV_KEY) as Severity[]).map((k) => <option key={k} value={k}>{tr(SEV_KEY[k])}</option>)}</select></Field>
            <Field label={tr("ui.staff.compliance.userId")} htmlFor="cs-user"><Input id="cs-user" inputMode="numeric" value={f.user_id} onChange={(e) => { setF({ ...f, user_id: e.target.value }); setErr(""); }} /></Field>
          </div>
          {err && <p role="alert" className="text-sm text-down">{err}</p>}
          <Button loading={create.isPending} onClick={send}>{tr("ui.staff.compliance.open")}</Button>
        </div>
      )}
      <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.compliance.noCases") }} render={(list) => (
        <ul className="space-y-2">{list.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => setOpen(c.id)} className="w-full rounded-md border border-line p-3 text-left text-sm hover:bg-bg-alt">
              <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">#{c.id} · {c.summary}</span><span className="flex gap-1"><Badge tone={c.severity === "high" ? "down" : c.severity === "medium" ? "warn" : "neutral"}>{tr(SEV_KEY[c.severity])}</Badge><Badge tone={c.status === "closed" ? "up" : "brand"}>{tr(CASE_KEY[c.status])}</Badge></span></span>
              <span className="mt-0.5 block text-xs text-muted">{tr(KIND_KEY[c.kind])}{c.email ? ` · ${c.email}` : ""} · {fmtDateTime(c.created_at)}</span>
            </button>
          </li>))}</ul>
      )} />
      {open !== null && <CaseDialog id={open} manage={manage} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function CaseDialog({ id, manage, onClose }: { id: number; manage: boolean; onClose: () => void }) {
  const q = useCase(id), patch = usePatchCase(), add = useAddCaseNote(), toast = useToast();
  const [note, setNote] = useState(""), [resolution, setResolution] = useState(""), [err, setErr] = useState("");
  const move = (status: CaseStatus) => {
    if (status === "closed" && resolution.trim().length < 3) { setErr(tr("ui.staff.compliance.resolutionNeeded")); return; }
    patch.mutate({ id, status, ...(status === "closed" ? { resolution: resolution.trim() } : {}) }, { onSuccess: () => { toast({ title: tr("ui.staff.compliance.updated") }); setErr(""); }, onError: (e) => setErr(friendly(e).message) });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={tr("ui.staff.compliance.caseTitle", { id })} description={tr("ui.staff.compliance.caseHint")} className="max-h-[90dvh] overflow-y-auto">
        <QueryView q={q} rows={3} render={(c) => (
          <div className="space-y-3 text-sm">
            <p className="font-medium">{c.summary}</p>
            <p className="text-xs text-muted">{tr(KIND_KEY[c.kind])} · {tr(SEV_KEY[c.severity])} · {tr(CASE_KEY[c.status])}{c.resolution ? ` · ${c.resolution}` : ""}</p>
            <ul className="space-y-1">{c.notes.map((n) => <li key={n.id} className="rounded-md bg-bg-alt p-2 text-xs"><span className="font-medium">{n.author_name}</span> · {fmtDateTime(n.created_at)}<br />{n.body}</li>)}</ul>
            {manage && c.status !== "closed" && (
              <div className="space-y-2">
                <div className="flex gap-2"><Input aria-label={tr("ui.staff.compliance.addNote")} placeholder={tr("ui.staff.compliance.addNote")} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /><Button size="sm" loading={add.isPending} disabled={!note.trim()} onClick={() => add.mutate({ id, body: note.trim() }, { onSuccess: () => setNote("") })}>{tr("ui.staff.compliance.send")}</Button></div>
                <Field label={tr("ui.staff.compliance.resolution")} htmlFor="cs-res"><Input id="cs-res" value={resolution} maxLength={255} autoComplete="off" onChange={(e) => { setResolution(e.target.value); setErr(""); }} /></Field>
                <div className="flex flex-wrap gap-2">
                  {CASE_NEXT[c.status].map((s) => <Button key={s} size="sm" variant="outline" loading={patch.isPending} onClick={() => move(s)}>{tr("ui.staff.compliance.moveTo", { status: tr(CASE_KEY[s]) })}</Button>)}
                  <Button size="sm" variant="ghost" onClick={() => patch.mutate({ id, assign_me: true })}>{tr("ui.staff.compliance.assignMe")}</Button>
                </div>
                {err && <p role="alert" className="text-sm text-down">{err}</p>}
              </div>
            )}
          </div>
        )} />
        <div className="mt-4 flex justify-end"><DialogClose asChild><Button variant="outline">{tr("ui.staff.compliance.close")}</Button></DialogClose></div>
      </DialogContent>
    </Dialog>
  );
}
