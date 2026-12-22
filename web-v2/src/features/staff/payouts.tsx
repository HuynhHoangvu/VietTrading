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
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { useAccount } from "@/lib/account";
import { Pager, StaffPage, Stat } from "./shared";

const STATUS: Record<CommissionPeriod["status"], [string, "warn" | "up" | "neutral"]> = { pending: ["Chờ duyệt", "warn"], paid: ["Đã chi trả", "up"], cancelled: ["Đã hủy", "neutral"] };
const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => `${today().slice(0, 8)}01`;

export function Payouts() {
  const [page, setPage] = useState(1), [open, setOpen] = useState<number | null>(null);
  const q = usePeriods(page);
  return (
    <StaffPage title="Chi trả hoa hồng IB" hint="Hoa hồng được ghi nhận khi khách đóng lệnh (không tính tài khoản demo, không vượt phí thực thu). Một người chốt kỳ, một người khác duyệt thì mới ghi sổ vào ví IB." actions={<CreatePeriod />}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Đã ghi nhận, chưa chốt kỳ" value={q.data ? fmtMoney(q.data.unassigned_amount) : "…"} sub={q.data ? `${q.data.unassigned_count} dòng hoa hồng` : undefined} tone={q.data && q.data.unassigned_count > 0 ? "warn" : undefined} />
        <Stat label="Kỳ đang chờ duyệt" value={q.data ? q.data.items.filter((p) => p.status === "pending").length : "…"} />
        <Stat label="Tổng đã chi trả (trang này)" value={q.data ? fmtMoney(q.data.items.filter((p) => p.status === "paid").reduce((a, p) => a + Number(p.total_amount), 0).toFixed(2)) : "…"} tone="up" />
      </div>
      <Card>
        <QueryView q={q} rows={4} empty={{ when: (d) => d.items.length === 0, title: "Chưa có kỳ chi trả nào", hint: "Bấm Chốt kỳ để gom hoa hồng đã ghi nhận trong một khoảng ngày." }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption="Các kỳ chi trả hoa hồng" rowKey={(p) => p.id} rows={d.items} cols={[
              { key: "id", label: "Kỳ", primary: true, render: (p) => <button className="font-medium text-brand-text hover:underline" onClick={() => setOpen(p.id)}>#{p.id} · {p.from} đến {p.to}</button> },
              { key: "total", label: "Tổng", align: "right", render: (p) => <span className="font-semibold tabular-nums">{fmtMoney(p.total_amount)}</span> },
              { key: "ib", label: "Số IB", align: "right", render: (p) => p.ib_count },
              { key: "st", label: "Trạng thái", render: (p) => <Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge> },
              { key: "by", label: "Chốt bởi", render: (p) => <span className="text-muted">{p.created_by_name}</span>, hideCard: true },
              { key: "dec", label: "Duyệt bởi", render: (p) => p.decided_by_name ? <span className="text-muted">{p.decided_by_name} · {fmtDateTime(p.decided_at ?? "")}</span> : <span className="text-muted">—</span>, hideCard: true },
              { key: "act", label: "", align: "right", render: (p) => <Button variant="outline" size="sm" onClick={() => setOpen(p.id)}>{p.status === "pending" ? "Xem và duyệt" : "Chi tiết"}</Button> },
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
    onSuccess: (p) => { toast({ title: `Đã chốt kỳ #${p.id}`, description: "Cần một người khác duyệt để ghi sổ vào ví IB." }); setOpen(false); setErr(null); },
    onError: (e) => setErr(friendly(e).message),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setErr(null); }}>
      <Button onClick={() => setOpen(true)}>Chốt kỳ</Button>
      <DialogContent title="Chốt kỳ chi trả" description="Gom mọi hoa hồng đã ghi nhận, chưa chốt, phát sinh trong khoảng ngày (giờ UTC). Chốt xong chưa trả tiền, cần người khác duyệt.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Từ ngày" htmlFor="pp-from"><Input id="pp-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Đến ngày" htmlFor="pp-to"><Input id="pp-to" type="date" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        {err && <p role="alert" className="mt-2 text-sm text-down">{err}</p>}
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">Huỷ</Button></DialogClose><Button loading={m.isPending} onClick={go}>Chốt kỳ</Button></div>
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
      <DialogContent title={p ? `Kỳ #${p.id}: ${p.from} đến ${p.to}` : "Kỳ chi trả"} description={p ? `${STATUS[p.status][0]} · tổng ${fmtMoney(p.total_amount)} cho ${p.ib_count} IB` : undefined}>
        <QueryView q={q} rows={3} render={(d) => (
          <div className="space-y-3">
            <DataTable caption="Chi tiết theo IB" rowKey={(l) => l.ib_user_id} rows={d.lines ?? []} cols={[
              { key: "n", label: "IB", primary: true, render: (l) => <span className="font-medium">{l.full_name}</span> },
              { key: "t", label: "Lệnh", align: "right", render: (l) => l.trades },
              { key: "l", label: "Lot", align: "right", render: (l) => fmtNumber(l.lots, 2) },
              { key: "a", label: "Hoa hồng", align: "right", render: (l) => <span className="font-semibold tabular-nums">{fmtMoney(l.amount)}</span> },
            ]} />
            {mine && <p className="text-sm text-muted">Bạn là người chốt kỳ này nên không tự duyệt được. Hãy nhờ quản lý hoặc quản trị khác.</p>}
            {err && <p role="alert" className="text-sm text-down">{err}</p>}
            {d.status === "pending" && (
              <div className="flex justify-end gap-2">
                <Button variant="outline" loading={cancel.isPending} onClick={() => run(cancel, "Đã hủy kỳ")}>Hủy kỳ</Button>
                <Button loading={approve.isPending} disabled={mine} title={mine ? "Không tự duyệt kỳ do chính mình chốt" : undefined} onClick={() => run(approve, "Đã duyệt và ghi sổ vào ví IB")}>Duyệt và chi trả</Button>
              </div>
            )}
          </div>
        )} />
      </DialogContent>
    </Dialog>
  );
}
