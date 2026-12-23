"use client";
import { Hint } from "@/components/ui/hint";
import Link from "next/link";
import { useMemo } from "react";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { QueryView } from "@/components/ui/states";
import { useAccount } from "@/lib/account";
import { branchClients, flattenTree, monthToDate, useCommissions, useIbTree } from "@/lib/api/crm";
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { usePatchRebate, useIbWallet } from "@/lib/api/policy";
import { can } from "@/lib/permissions";
import { ValueDialog } from "./policy";
import { StaffPage, Stat } from "./shared";

/** Ví hoa hồng: số dư là tiền đã chi trả vào ví (từ sổ cái); phần còn lại là hoa hồng đã ghi nhận nhưng chưa chi trả. */
function WalletCard() {
  const w = useIbWallet();
  return (
    <Card>
      <h2 className="text-sm font-semibold">Ví hoa hồng của tôi</h2>
      <p className="mt-1 text-xs text-muted">Hoa hồng ghi nhận khi khách đóng lệnh, chỉ tính tài khoản thật và không vượt phí sàn thực thu. Vào ví sau khi quản lý duyệt kỳ chi trả.</p>
      <QueryView q={w} rows={2} render={(d) => (
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <Stat label="Số dư ví" value={fmtMoney(d.balance)} tone="up" />
          <Stat label="Đã ghi nhận, chưa chốt kỳ" value={fmtMoney(d.accrued_open)} />
          <Stat label="Kỳ đã chốt, chờ duyệt" value={fmtMoney(d.in_pending_period)} tone={Number(d.in_pending_period) > 0 ? "warn" : undefined} />
          <Stat label="Tổng đã chi trả" value={fmtMoney(d.paid_total)} />
        </div>
      )} />
    </Card>
  );
}

function RebateEditor({ id, name, current }: { id: number; name: string; current: string }) {
  const patch = usePatchRebate();
  return <ValueDialog title={`Rebate của ${name}`} description="Mỗi lot khách đóng, IB nhận mức này (IB cấp trên nhận phần chênh). Không vượt trần quy định và không vượt rebate của cấp trên." unit="USD/lot" initial={Number(current).toString()} trigger="Sửa rebate"
    onSubmit={(value, reason) => patch.mutateAsync({ user_id: id, rebate_per_lot: value, reason })} />;
}

/** Mã giới thiệu: khách nhập mã khi đăng ký (hoặc mở đường dẫn có ?ref=) thì được gắn vào nhánh của IB này. */
function ReferralCard({ code }: { code: string }) {
  const toast = useToast();
  const link = typeof window === "undefined" ? `/register?ref=${code}` : `${window.location.origin}/register?ref=${code}`;
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast({ title: `Đã sao chép ${what}` }), () => toast({ title: "Không sao chép được", description: "Hãy chọn và sao chép thủ công." }));
  return (
    <Card>
      <h2 className="text-sm font-semibold">Mã giới thiệu của bạn</h2>
      <p className="mt-1 text-sm text-muted">Khách đăng ký bằng mã này sẽ thuộc nhánh của bạn. Mã không đổi sau khi cấp.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code data-testid="referral-code" className="rounded-md border border-line bg-bg px-3 py-2 text-lg font-bold tracking-widest">{code}</code>
        <Button variant="outline" size="sm" onClick={() => copy(code, "mã")}>Sao chép mã</Button>
        <Button variant="outline" size="sm" onClick={() => copy(link, "đường dẫn đăng ký")}>Sao chép đường dẫn</Button>
      </div>
    </Card>
  );
}

export function IbTree() {
  const { role, user } = useAccount();
  const tree = useIbTree();
  const rows = useMemo(() => flattenTree(tree.data ?? []), [tree.data]);
  const isIb = role === "ib";
  const myCode = tree.data?.find((n) => n.user_id === user?.id)?.referral_code ?? null;
  return (
    <StaffPage title="Cây IB" hint={isIb ? "Nhánh của bạn: chính bạn và mọi IB cấp dưới. Bấm một IB để xem khách của cả nhánh đó." : "Toàn bộ mạng lưới môi giới giới thiệu (IB). Rebate tính theo lot trên lệnh của khách thuộc nhánh."}>
      <QueryView q={tree} rows={5} empty={{ when: (d) => d.length === 0, title: "Chưa có IB nào trong phạm vi của bạn" }} render={() => (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Số IB" value={rows.length} />
            <Stat label="Số cấp sâu nhất" value={rows.reduce((m, r) => Math.max(m, r.path.length + 1), 0)} />
            <Stat label="Khách thuộc các nhánh" value={rows.reduce((a, r) => a + (r.client_count ?? 0), 0)} href="/staff/customers" />
          </div>
          {isIb && myCode && <ReferralCard code={myCode} />}
          {isIb && <WalletCard />}
          <Card>
            <ul role="tree" aria-label="Cây IB" className="divide-y divide-line">
              {rows.map((r) => (
                <li role="treeitem" aria-level={r.path.length + 1} aria-selected={false} key={r.user_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm" style={{ paddingLeft: `${r.path.length * 1.25}rem` }}>
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {r.path.length > 0 && <span aria-hidden className="text-muted">└</span>}
                    <Link href={`/staff/customers?ib=${r.user_id}`} className="truncate font-medium text-brand-text hover:underline">{r.full_name}</Link>
                    {r.user_id === user?.id && <Badge tone="brand">Bạn</Badge>}
                    <span className="text-xs text-muted">cấp {r.path.length + 1}{r.children ? ` · ${r.children} IB trực tiếp` : ""}</span>
                  </span>
                  {r.referral_code && !isIb && <span className="text-xs text-muted">Mã <code className="font-semibold text-fg">{r.referral_code}</code></span>}
                  <span className="tabular-nums text-muted">Rebate <span className="font-semibold text-fg">{fmtMoney(r.rebate_per_lot)}</span>/lot</span>
                  {can(role, "ib.edit") && <RebateEditor id={r.user_id} name={r.full_name} current={r.rebate_per_lot} />}
                  <span className="whitespace-nowrap text-right tabular-nums text-muted"><span className="font-semibold text-fg">{r.client_count ?? 0}</span> khách trực tiếp · <span className="font-semibold text-fg">{branchClients(rows, r.user_id)}</span> cả nhánh</span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )} />
      {isIb && <MyCommissions />}
    </StaffPage>
  );
}

/** Hoa hồng của chính IB đang đăng nhập (API chỉ trả của người gọi). */
function MyCommissions() {
  const { from, to } = monthToDate();
  const q = useCommissions(from, to);
  return (
    <Card>
      <h2 className="mb-3 text-sm font-semibold">Hoa hồng của tôi tháng này ({from} đến {to}) <Hint text="Phần phí giao dịch của khách trong nhánh của bạn được chia cho bạn theo tỷ lệ chính sách. Hoa hồng chỉ chuyển vào ví IB sau khi quản trị duyệt kỳ." /></h2>
      <QueryView q={q} rows={3} empty={{ when: (d) => d.items.length === 0, title: "Chưa có hoa hồng trong kỳ", hint: "Hoa hồng phát sinh khi khách thuộc nhánh của bạn khớp lệnh." }} render={(d) => {
        const total = d.items.reduce((a, c) => a.plus(dec(c.amount) ?? 0), dec("0")!), accrued = d.items.filter((c) => c.status === "accrued").reduce((a, c) => a.plus(dec(c.amount) ?? 0), dec("0")!);
        return (
          <div className="space-y-3">
            <p className="text-sm">Tổng <span className="font-semibold">{fmtMoney(total.toFixed(2))}</span> · chưa chi trả <span className="font-semibold text-ref">{fmtMoney(accrued.toFixed(2))}</span></p>
            <DataTable caption="Hoa hồng" rowKey={(c) => c.id} rows={d.items} cols={[
              { key: "at", label: "Thời điểm", render: (c) => fmtDateTime(c.created_at), primary: true },
              { key: "trade", label: "Lệnh khớp", render: (c) => <span className="text-muted">#{c.trade_id}</span> },
              { key: "lots", label: "Lot", align: "right", render: (c) => fmtNumber(c.lots, 2) },
              { key: "rate", label: "Mức/lot", align: "right", render: (c) => fmtMoney(c.rate) },
              { key: "amt", label: "Hoa hồng", align: "right", render: (c) => <span className="font-semibold">{fmtMoney(c.amount)}</span> },
              { key: "st", label: "Trạng thái", render: (c) => <Badge tone={c.status === "paid" ? "up" : "warn"}>{c.status === "paid" ? "Đã chi" : "Tích luỹ"}</Badge> },
            ]} />
          </div>
        );
      }} />
    </Card>
  );
}
