"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account";
import { decisionBlock, filterFromSearch, filterToSearch, FOUR_EYES_USD, useDecideFunding, useFundingList, type FundingFilter, type FundingRequest } from "@/lib/api/crm";
import { friendly } from "@/lib/api/problem";
import { can, selfApprovalReason } from "@/lib/permissions";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { FundingStatusBadge, KindLabel, Pager, StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const TABS: [NonNullable<FundingFilter["status"]> | "all", string][] = [["pending", "ui.staff.queue.tab.pending"], ["completed", "ui.staff.queue.tab.completed"], ["rejected", "ui.staff.queue.tab.rejected"], ["all", "ui.staff.queue.tab.all"]];

/** Hàng đợi nạp/rút. Bộ lọc nằm trên URL nên báo cáo có thể dẫn xuống đúng danh sách (drill-down) và chia sẻ được đường dẫn. */
export function Queue() {
  const sp = useSearchParams(), router = useRouter(), path = usePathname();
  const f = filterFromSearch(new URLSearchParams(sp.toString()));
  const hasUrlFilter = sp.has("status") || sp.has("from") || sp.has("ib_user_id") || sp.has("user_id") || sp.has("kind");
  const filter: FundingFilter = hasUrlFilter ? f : { status: "pending" };
  const [page, setPage] = useState(1);
  const q = useFundingList({ ...filter, page }, { poll: filter.status === "pending" });
  const set = (next: FundingFilter) => { setPage(1); router.replace(`${path}?${filterToSearch(next)}`); };
  const tab = filter.status ?? "all";
  const extra = [filter.from && tr("ui.staff.queue.tu", { from: fmtDate(filter.from) }), filter.to && tr("ui.staff.queue.den", { to: fmtDate(filter.to) }), filter.ib_user_id && tr("ui.staff.queue.nhanhIb", { ib_user_id: filter.ib_user_id }), filter.user_id && tr("ui.staff.queue.khach", { user_id: filter.user_id }), filter.kind && (filter.kind === "deposit" ? tr("ui.staff.queue.chiNap") : tr("ui.staff.queue.chiRut"))].filter(Boolean);
  return (
    <StaffPage title={tr("ui.staff.queue.hangDoiNapRut")} hint={tr("ui.staff.queue.duyetSeGhiBut", { p1: fmtMoney(FOUR_EYES_USD, "USD", 0) })}>
      <Tabs value={tab} onValueChange={(v) => set({ ...filter, status: v === "all" ? undefined : (v as FundingFilter["status"]) })}>
        <TabsList aria-label={tr("ui.staff.queue.trangThai")}>{TABS.map(([v, l]) => <TabsTrigger key={v} value={v}>{tr(l)}</TabsTrigger>)}</TabsList>
      </Tabs>
      {extra.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-sm" role="status">
          <span className="text-muted">{tr("ui.staff.queue.dangLoc")}</span>{extra.map((e) => <span key={String(e)} className="rounded-sm bg-bg-alt px-1.5 py-0.5 ring-1 ring-line">{e}</span>)}
          <button className="min-h-11 text-brand-text hover:underline md:min-h-0" onClick={() => set({ status: filter.status })}>{tr("ui.staff.queue.boLoc")}</button>
        </p>
      )}
      <Card>
        <QueryView q={q} rows={5} empty={{ when: (d) => d.items.length === 0, title: tab === "pending" ? tr("ui.staff.queue.khongCoYeuCau") : tr("ui.staff.queue.khongCoYeuCau2") }} render={(d) => (
          <div className="space-y-3">
            <FundingTable rows={d.items} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>
    </StaffPage>
  );
}

export function FundingTable({ rows, compact }: { rows: FundingRequest[]; compact?: boolean }) {
  const { roles: role, user } = useAccount();
  return (
    <DataTable caption={tr("ui.staff.queue.yeuCauNapRut")} rowKey={(r) => r.id} rows={rows} cols={[
      { key: "id", label: tr("ui.staff.queue.ma"), render: (r) => <span className="text-muted">#{r.id}</span>, hideCard: true },
      { key: "who", label: tr("ui.staff.queue.khachHang"), primary: true, render: (r) => { const name = r.user_name ?? tr("ui.staff.queue.khach2", { user_id: r.user_id }); return can(role, "customers.view") ? <Link className="inline-flex min-h-11 items-center md:min-h-0 font-medium text-brand-text hover:underline" href={`/staff/customers/${r.user_id}`}>{name}</Link> : <span className="font-medium">{name}</span>; } },
      { key: "kind", label: tr("ui.staff.queue.loai"), render: (r) => <KindLabel k={r.kind} /> },
      { key: "amount", label: tr("ui.staff.queue.soTien"), align: "right", render: (r) => <span className="font-semibold">{fmtMoney(r.amount, r.currency ?? "USD")}</span> },
      { key: "at", label: tr("ui.staff.queue.guiLuc"), render: (r) => fmtDateTime(r.requested_at) },
      { key: "st", label: tr("ui.staff.queue.trangThai"), render: (r) => <FundingStatusBadge s={r.status} /> },
      ...(compact ? [] : [{ key: "by", label: tr("ui.staff.queue.xuLy"), render: (r: FundingRequest) => r.decided_by_name ? <span title={r.reject_reason ?? undefined}>{r.decided_by_name}{r.ledger_transaction_id ? <span className="text-muted"> · GD #{r.ledger_transaction_id}</span> : null}</span> : <span className="text-muted">—</span> }]),
      { key: "act", label: tr("ui.staff.queue.thaoTac"), render: (r) => <DecideButtons fr={r} block={decisionBlock(role, user?.id, r)} /> },
    ]} />
  );
}

/** Nhãn ngắn trong bảng; câu đầy đủ nằm ở title (di chuột) và ở ForbiddenState nếu API từ chối. */
const shortBlock = (b: string) => (b === selfApprovalReason() ? tr("ui.staff.queue.khongTuDuyet") : b === tr("perm.why.funding_decide_large") ? tr("ui.staff.queue.canQuanLyDuyet") : tr("ui.staff.queue.khongCoQuyenDuyet"));

function DecideButtons({ fr, block }: { fr: FundingRequest; block: string | null }) {
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  if (fr.status !== "pending") return fr.reject_reason ? <span className="text-xs text-muted" title={fr.reject_reason}>{tr("ui.staff.queue.lyDo", { reject_reason: fr.reject_reason })}</span> : <span className="text-muted">—</span>;
  if (block) return <span className="text-xs text-muted" title={block}>{shortBlock(block)}</span>;
  return (
    <div className="flex gap-1">
      <Button size="sm" onClick={() => setOpen("approve")}>{tr("ui.staff.queue.duyet")}</Button>
      <Button size="sm" variant="outline" onClick={() => setOpen("reject")}>{tr("ui.staff.queue.tuChoi")}</Button>
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        {open && <DecideDialog fr={fr} decision={open} onDone={() => setOpen(null)} />}
      </Dialog>
    </div>
  );
}

function DecideDialog({ fr, decision, onDone }: { fr: FundingRequest; decision: "approve" | "reject"; onDone: () => void }) {
  const m = useDecideFunding(), toast = useToast(), op = useRef(new IdempotentOp());
  const [reason, setReason] = useState(""), [err, setErr] = useState<string | null>(null);
  const approve = decision === "approve", amount = fmtMoney(fr.amount, fr.currency ?? "USD");
  const submit = () => {
    if (!approve && reason.trim().length < 3) { setErr(tr("ui.staff.queue.nhapLyDoTu")); return; }
    const body = approve ? { decision } : { decision, reason: reason.trim() };
    m.mutate({ id: fr.id, body, key: op.current.keyFor({ id: fr.id, ...body }) }, {
      onSuccess: () => { op.current.settle(); toast({ title: approve ? tr("ui.staff.queue.daDuyetVaGhi", { amount }) : tr("ui.staff.queue.daTuChoiYeu"), description: tr("ui.staff.queue.cua", { p1: fr.kind === "deposit" ? tr("ui.staff.queue.nap") : tr("ui.staff.queue.rut"), id: fr.id, p3: fr.user_name ?? tr("ui.staff.queue.khach3") }) }); onDone(); },
      onError: (e) => { op.current.settle(e); setErr(friendly(e).message); },
    });
  };
  return (
    <DialogContent title={approve ? tr("ui.staff.queue.duyet2", { p1: fr.kind === "deposit" ? tr("ui.staff.queue.nap2") : tr("ui.staff.queue.rut2"), amount }) : tr("ui.staff.queue.tuChoiYeuCau", { id: fr.id })}
      description={approve ? tr("ui.staff.queue.approveDesc", { name: fr.user_name ?? `#${fr.user_id}` }) : tr("ui.staff.queue.lyDoDuocLuu")}>
      {!approve && (
        <Field label={tr("ui.staff.queue.lyDoTuChoi")} htmlFor="reject-reason" error={err ?? undefined}>
          <Input id="reject-reason" value={reason} onChange={(e) => { setReason(e.target.value); setErr(null); }} maxLength={200} placeholder={tr("ui.staff.queue.viDuChungTu")} invalid={!!err} autoFocus />
        </Field>
      )}
      {approve && err && <p role="alert" className="text-sm text-down">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <DialogClose asChild><Button variant="outline">{tr("ui.staff.queue.huy")}</Button></DialogClose>
        <Button variant={approve ? "primary" : "sell"} loading={m.isPending} onClick={submit}>{approve ? tr("ui.staff.queue.duyetVaGhiSo") : tr("ui.staff.queue.tuChoi")}</Button>
      </div>
    </DialogContent>
  );
}
