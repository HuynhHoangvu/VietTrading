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
import { friendly } from "@/lib/api/problem";
import { useApprovePeriod, useCancelPeriod, useCreatePeriod, usePeriod, usePeriods, type CommissionPeriod } from "@/lib/api/policy";
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { useAccount } from "@/lib/account";
import { Pager, StaffPage, Stat } from "./shared";
import { tr } from "@/i18n/runtime";

const STATUS: Record<CommissionPeriod["status"], [string, "warn" | "up" | "neutral"]> = { pending: ["ui.staff.payouts.status.pending", "warn"], paid: ["ui.staff.payouts.status.paid", "up"], cancelled: ["ui.staff.payouts.status.cancelled", "neutral"] };
const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => `${today().slice(0, 8)}01`;

export function Payouts() {
  const [page, setPage] = useState(1), [open, setOpen] = useState<number | null>(null);
  const q = usePeriods(page);
  return (
    <StaffPage title={tr("ui.staff.payouts.chiTraHoaHong")} hint={tr("ui.staff.payouts.hoaHongDuocGhi")} actions={<CreatePeriod />}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={tr("ui.staff.payouts.daGhiNhanChua")} value={q.data ? fmtMoney(q.data.unassigned_amount) : "…"} sub={q.data ? tr("ui.staff.payouts.dongHoaHong", { unassigned_count: q.data.unassigned_count }) : undefined} tone={q.data && q.data.unassigned_count > 0 ? "warn" : undefined} />
        <Stat label={tr("ui.staff.payouts.kyDangChoDuyet")} value={q.data ? q.data.items.filter((p) => p.status === "pending").length : "…"} />
        <Stat label={tr("ui.staff.payouts.tongDaChiTra")} value={q.data ? fmtMoney(q.data.items.filter((p) => p.status === "paid").reduce((a, p) => a + Number(p.total_amount), 0).toFixed(2)) : "…"} tone="up" />
      </div>
      <Card>
        <QueryView q={q} rows={4} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.payouts.chuaCoKyChi"), hint: tr("ui.staff.payouts.bamChotKyDe") }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption={tr("ui.staff.payouts.cacKyChiTra")} rowKey={(p) => p.id} rows={d.items} cols={[
              { key: "id", label: tr("ui.staff.payouts.ky"), primary: true, render: (p) => <button className="font-medium text-brand-text hover:underline" onClick={() => setOpen(p.id)}>{tr("ui.staff.payouts.den", { id: p.id, from: fmtDate(p.from), to: fmtDate(p.to) })}</button> },
              { key: "total", label: tr("ui.staff.payouts.tong"), align: "right", render: (p) => <span className="font-semibold tabular-nums">{fmtMoney(p.total_amount)}</span> },
              { key: "ib", label: tr("ui.staff.payouts.soIb"), align: "right", render: (p) => p.ib_count },
              { key: "st", label: tr("ui.staff.payouts.trangThai"), render: (p) => <Badge tone={STATUS[p.status][1]}>{tr(STATUS[p.status][0])}</Badge> },
              { key: "by", label: tr("ui.staff.payouts.chotBoi"), render: (p) => <span className="text-muted">{p.created_by_name}</span>, hideCard: true },
              { key: "dec", label: tr("ui.staff.payouts.duyetBoi"), render: (p) => p.decided_by_name ? <span className="text-muted">{p.decided_by_name} · {fmtDateTime(p.decided_at ?? "")}</span> : <span className="text-muted">—</span>, hideCard: true },
              { key: "act", label: "", align: "right", render: (p) => <Button variant="outline" size="sm" onClick={() => setOpen(p.id)}>{p.status === "pending" ? tr("ui.staff.payouts.xemVaDuyet") : tr("ui.staff.payouts.chiTiet")}</Button> },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>
      <PeriodDetail id={open} onClose={() => setOpen(null)} />
    </StaffPage>
  );
}

function CreatePeriod() {
  const m = useCreatePeriod(), toast = useToast();
  const [open, setOpen] = useState(false), [from, setFrom] = useState(monthStart()), [to, setTo] = useState(today()), [err, setErr] = useState<string | null>(null);
  const go = () => m.mutate({ from, to }, {
    onSuccess: (p) => { toast({ title: tr("ui.staff.payouts.daChotKy", { id: p.id }), description: tr("ui.staff.payouts.canMotNguoiKhac") }); setOpen(false); setErr(null); },
    onError: (e) => setErr(friendly(e).message),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setErr(null); }}>
      <Button onClick={() => setOpen(true)}>{tr("ui.staff.payouts.chotKy")}</Button>
      <DialogContent title={tr("ui.staff.payouts.chotKyChiTra")} description={tr("ui.staff.payouts.gomMoiHoaHong")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("ui.staff.payouts.tuNgay")} htmlFor="pp-from"><Input id="pp-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={tr("ui.staff.payouts.denNgay")} htmlFor="pp-to"><Input id="pp-to" type="date" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        {err && <p role="alert" className="mt-2 text-sm text-down">{err}</p>}
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">{tr("ui.staff.payouts.huy")}</Button></DialogClose><Button loading={m.isPending} onClick={go}>{tr("ui.staff.payouts.chotKy")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function PeriodDetail({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { user } = useAccount(), q = usePeriod(id), approve = useApprovePeriod(), cancel = useCancelPeriod(), toast = useToast();
  const [err, setErr] = useState<string | null>(null);
  const p = q.data, mine = !!p && p.status === "pending" && p.created_by_name === user?.full_name;
  const run = (fn: typeof approve | typeof cancel, ok: string) => { setErr(null); fn.mutate(id!, { onSuccess: () => { toast({ title: ok }); onClose(); }, onError: (e) => setErr(friendly(e).message) }); };
  return (
    <Dialog open={id != null} onOpenChange={(o) => { if (!o) { onClose(); setErr(null); } }}>
      <DialogContent title={p ? tr("ui.staff.payouts.kyDen", { id: p.id, from: fmtDate(p.from), to: fmtDate(p.to) }) : tr("ui.staff.payouts.kyChiTra")} description={p ? tr("ui.staff.payouts.tongChoIb", { p1: tr(STATUS[p.status][0]), p2: fmtMoney(p.total_amount), ib_count: p.ib_count }) : undefined}>
        <QueryView q={q} rows={3} render={(d) => (
          <div className="space-y-3">
            <DataTable caption={tr("ui.staff.payouts.chiTietTheoIb")} rowKey={(l) => l.ib_user_id} rows={d.lines ?? []} cols={[
              { key: "n", label: "IB", primary: true, render: (l) => <span className="font-medium">{l.full_name}</span> },
              { key: "t", label: tr("ui.staff.payouts.lenh"), align: "right", render: (l) => l.trades },
              { key: "l", label: "Lot", align: "right", render: (l) => fmtNumber(l.lots, 2) },
              { key: "a", label: tr("ui.staff.payouts.hoaHong"), align: "right", render: (l) => <span className="font-semibold tabular-nums">{fmtMoney(l.amount)}</span> },
            ]} />
            {mine && <p className="text-sm text-muted">{tr("ui.staff.payouts.banLaNguoiChot")}</p>}
            {err && <p role="alert" className="text-sm text-down">{err}</p>}
            {d.status === "pending" && (
              <div className="flex justify-end gap-2">
                <Button variant="outline" loading={cancel.isPending} onClick={() => run(cancel, tr("ui.staff.payouts.daHuyKy"))}>{tr("ui.staff.payouts.huyKy")}</Button>
                <Button loading={approve.isPending} disabled={mine} title={mine ? tr("ui.staff.payouts.khongTuDuyetKy") : undefined} onClick={() => run(approve, tr("ui.staff.payouts.daDuyetVaGhi"))}>{tr("ui.staff.payouts.duyetVaChiTra")}</Button>
              </div>
            )}
          </div>
        )} />
      </DialogContent>
    </Dialog>
  );
}
