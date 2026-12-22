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
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { FundingStatusBadge, KindLabel, Pager, StaffPage } from "./shared";

const TABS: [NonNullable<FundingFilter["status"]> | "all", string][] = [["pending", "Chờ duyệt"], ["completed", "Đã ghi sổ"], ["rejected", "Từ chối"], ["all", "Tất cả"]];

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
  const extra = [filter.from && `từ ${filter.from}`, filter.to && `đến ${filter.to}`, filter.ib_user_id && `nhánh IB #${filter.ib_user_id}`, filter.user_id && `khách #${filter.user_id}`, filter.kind && (filter.kind === "deposit" ? "chỉ nạp" : "chỉ rút")].filter(Boolean);
  return (
    <StaffPage title="Hàng đợi nạp/rút" hint={`Duyệt sẽ ghi bút toán kép ngay trong cùng giao dịch. Không ai được tự duyệt yêu cầu của mình. Khoản trên ${fmtMoney(FOUR_EYES_USD, "USD", 0)} cần quản lý hoặc quản trị (bốn mắt).`}>
      <Tabs value={tab} onValueChange={(v) => set({ ...filter, status: v === "all" ? undefined : (v as FundingFilter["status"]) })}>
        <TabsList aria-label="Trạng thái">{TABS.map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}</TabsList>
      </Tabs>
      {extra.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-sm" role="status">
          <span className="text-muted">Đang lọc:</span>{extra.map((e) => <span key={String(e)} className="rounded-sm bg-bg-alt px-1.5 py-0.5 ring-1 ring-line">{e}</span>)}
          <button className="min-h-11 text-brand-text hover:underline md:min-h-0" onClick={() => set({ status: filter.status })}>Bỏ lọc</button>
        </p>
      )}
      <Card>
        <QueryView q={q} rows={5} empty={{ when: (d) => d.items.length === 0, title: tab === "pending" ? "Không có yêu cầu nào đang chờ" : "Không có yêu cầu nào khớp bộ lọc" }} render={(d) => (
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
  const { role, user } = useAccount();
  return (
    <DataTable caption="Yêu cầu nạp/rút" rowKey={(r) => r.id} rows={rows} cols={[
      { key: "id", label: "Mã", render: (r) => <span className="text-muted">#{r.id}</span>, hideCard: true },
      { key: "who", label: "Khách hàng", primary: true, render: (r) => <Link className="font-medium text-brand-text hover:underline" href={`/staff/customers/${r.user_id}`}>{r.user_name ?? `Khách #${r.user_id}`}</Link> },
      { key: "kind", label: "Loại", render: (r) => <KindLabel k={r.kind} /> },
      { key: "amount", label: "Số tiền", align: "right", render: (r) => <span className="font-semibold">{fmtMoney(r.amount, r.currency ?? "USD")}</span> },
      { key: "at", label: "Gửi lúc", render: (r) => fmtDateTime(r.requested_at) },
      { key: "st", label: "Trạng thái", render: (r) => <FundingStatusBadge s={r.status} /> },
      ...(compact ? [] : [{ key: "by", label: "Xử lý", render: (r: FundingRequest) => r.decided_by_name ? <span title={r.reject_reason ?? undefined}>{r.decided_by_name}{r.ledger_transaction_id ? <span className="text-muted"> · GD #{r.ledger_transaction_id}</span> : null}</span> : <span className="text-muted">—</span> }]),
      { key: "act", label: "Thao tác", render: (r) => <DecideButtons fr={r} block={decisionBlock(role, user?.id, r)} /> },
    ]} />
  );
}

/** Nhãn ngắn trong bảng; câu đầy đủ nằm ở title (di chuột) và ở ForbiddenState nếu API từ chối. */
const shortBlock = (b: string) => (b.includes("chính mình") ? "Không tự duyệt" : b.includes("bốn mắt") ? "Cần quản lý duyệt" : "Không có quyền duyệt");

function DecideButtons({ fr, block }: { fr: FundingRequest; block: string | null }) {
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  if (fr.status !== "pending") return fr.reject_reason ? <span className="text-xs text-muted" title={fr.reject_reason}>Lý do: {fr.reject_reason}</span> : <span className="text-muted">—</span>;
  if (block) return <span className="text-xs text-muted" title={block}>{shortBlock(block)}</span>;
  return (
    <div className="flex gap-1">
      <Button size="sm" onClick={() => setOpen("approve")}>Duyệt</Button>
      <Button size="sm" variant="outline" onClick={() => setOpen("reject")}>Từ chối</Button>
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
    if (!approve && reason.trim().length < 3) { setErr("Nhập lý do từ chối (ít nhất 3 ký tự). Khách sẽ thấy lý do này."); return; }
    const body = approve ? { decision } : { decision, reason: reason.trim() };
    m.mutate({ id: fr.id, body, key: op.current.keyFor({ id: fr.id, ...body }) }, {
      onSuccess: () => { op.current.settle(); toast({ title: approve ? `Đã duyệt và ghi sổ ${amount}` : "Đã từ chối yêu cầu", description: `${fr.kind === "deposit" ? "Nạp" : "Rút"} #${fr.id} của ${fr.user_name ?? "khách"}.` }); onDone(); },
      onError: (e) => { op.current.settle(e); setErr(friendly(e).message); },
    });
  };
  return (
    <DialogContent title={approve ? `Duyệt ${fr.kind === "deposit" ? "nạp" : "rút"} ${amount}?` : `Từ chối yêu cầu #${fr.id}?`}
      description={approve ? `Khách: ${fr.user_name ?? `#${fr.user_id}`}. Duyệt sẽ ghi bút toán kép vào sổ cái trong cùng một giao dịch và không hoàn tác được (chỉ điều chỉnh bằng bút toán mới). Tiền ảo.` : "Lý do được lưu vào nhật ký kiểm toán và hiển thị cho khách."}>
      {!approve && (
        <Field label="Lý do từ chối" htmlFor="reject-reason" error={err ?? undefined}>
          <Input id="reject-reason" value={reason} onChange={(e) => { setReason(e.target.value); setErr(null); }} maxLength={200} placeholder="Ví dụ: chứng từ chuyển khoản không khớp" invalid={!!err} autoFocus />
        </Field>
      )}
      {approve && err && <p role="alert" className="text-sm text-down">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <DialogClose asChild><Button variant="outline">Huỷ</Button></DialogClose>
        <Button variant={approve ? "primary" : "sell"} loading={m.isPending} onClick={submit}>{approve ? "Duyệt và ghi sổ" : "Từ chối"}</Button>
      </div>
    </DialogContent>
  );
}
