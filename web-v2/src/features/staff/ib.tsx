"use client";
import { Hint } from "@/components/ui/hint";
import Link from "next/link";
import { useMemo } from "react";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { QueryView } from "@/components/ui/states";
import { useAccount } from "@/lib/account";
import { branchClients, flattenTree, monthToDate, useCommissions, useIbTree } from "@/lib/api/crm";
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { usePatchRebate, useIbWallet } from "@/lib/api/policy";
import { can } from "@/lib/permissions";
import { ValueDialog } from "./policy";
import { StaffPage, Stat } from "./shared";
import { tr } from "@/i18n/runtime";

/** Ví hoa hồng: số dư là tiền đã chi trả vào ví (từ sổ cái); phần còn lại là hoa hồng đã ghi nhận nhưng chưa chi trả. */
function WalletCard() {
  const w = useIbWallet();
  return (
    <Card>
      <h2 className="text-sm font-semibold">{tr("ui.staff.ib.viHoaHongCua")}</h2>
      <p className="mt-1 text-xs text-muted">{tr("ui.staff.ib.hoaHongGhiNhan")}</p>
      <QueryView q={w} rows={2} render={(d) => (
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <Stat label={tr("ui.staff.ib.soDuVi")} value={fmtMoney(d.balance)} tone="up" />
          <Stat label={tr("ui.staff.ib.daGhiNhanChua")} value={fmtMoney(d.accrued_open)} />
          <Stat label={tr("ui.staff.ib.kyDaChotCho")} value={fmtMoney(d.in_pending_period)} tone={Number(d.in_pending_period) > 0 ? "warn" : undefined} />
          <Stat label={tr("ui.staff.ib.tongDaChiTra")} value={fmtMoney(d.paid_total)} />
        </div>
      )} />
    </Card>
  );
}

function RebateEditor({ id, name, current }: { id: number; name: string; current: string }) {
  const patch = usePatchRebate();
  return <ValueDialog title={tr("ui.staff.ib.rebateCua", { name })} description={tr("ui.staff.ib.moiLotKhachDong")} unit="USD/lot" initial={Number(current).toString()} trigger={tr("ui.staff.ib.suaRebate")}
    onSubmit={(value, reason) => patch.mutateAsync({ user_id: id, rebate_per_lot: value, reason })} />;
}

/** Mã giới thiệu: khách nhập mã khi đăng ký (hoặc mở đường dẫn có ?ref=) thì được gắn vào nhánh của IB này. */
function ReferralCard({ code }: { code: string }) {
  const toast = useToast();
  const link = typeof window === "undefined" ? `/register?ref=${code}` : `${window.location.origin}/register?ref=${code}`;
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast({ title: tr("ui.staff.ib.daSaoChep", { what }) }), () => toast({ title: tr("ui.staff.ib.khongSaoChepDuoc"), description: tr("ui.staff.ib.hayChonVaSao") }));
  return (
    <Card>
      <h2 className="text-sm font-semibold">{tr("ui.staff.ib.maGioiThieuCua")}</h2>
      <p className="mt-1 text-sm text-muted">{tr("ui.staff.ib.khachDangKyBang")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code data-testid="referral-code" className="rounded-md border border-line bg-bg px-3 py-2 text-lg font-bold tracking-widest">{code}</code>
        <Button variant="outline" size="sm" onClick={() => copy(code, tr("ui.staff.ib.ma"))}>{tr("ui.staff.ib.saoChepMa")}</Button>
        <Button variant="outline" size="sm" onClick={() => copy(link, tr("ui.staff.ib.duongDanDangKy"))}>{tr("ui.staff.ib.saoChepDuongDan")}</Button>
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
    <StaffPage title={tr("ui.staff.ib.cayIb")} hint={isIb ? tr("ui.staff.ib.nhanhCuaBanChinh") : tr("ui.staff.ib.toanBoMangLuoi")}>
      <QueryView q={tree} rows={5} empty={{ when: (d) => d.length === 0, title: tr("ui.staff.ib.chuaCoIbNao") }} render={() => (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label={tr("ui.staff.ib.soIb")} value={rows.length} />
            <Stat label={tr("ui.staff.ib.soCapSauNhat")} value={rows.reduce((m, r) => Math.max(m, r.path.length + 1), 0)} />
            <Stat label={tr("ui.staff.ib.khachThuocCacNhanh")} value={rows.reduce((a, r) => a + (r.client_count ?? 0), 0)} href="/staff/customers" />
          </div>
          {isIb && myCode && <ReferralCard code={myCode} />}
          {isIb && <WalletCard />}
          <Card>
            <ul role="tree" aria-label={tr("ui.staff.ib.cayIb")} className="divide-y divide-line">
              {rows.map((r) => (
                <li role="treeitem" aria-level={r.path.length + 1} aria-selected={false} key={r.user_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm" style={{ paddingLeft: `${r.path.length * 1.25}rem` }}>
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {r.path.length > 0 && <span aria-hidden className="text-muted">└</span>}
                    <Link href={`/staff/customers?ib=${r.user_id}`} className="truncate py-3 font-medium text-brand-text hover:underline md:py-0">{r.full_name}</Link>
                    {r.user_id === user?.id && <Badge tone="brand">{tr("ui.staff.ib.ban")}</Badge>}
                    <span className="text-xs text-muted">{tr("ui.staff.ib.cap", { p1: r.path.length + 1 })}{r.children ? tr("ui.staff.ib.ibTrucTiep", { children: r.children }) : ""}</span>
                  </span>
                  {r.referral_code && !isIb && <span className="text-xs text-muted">{tr("ui.staff.ib.ma2")} <code className="font-semibold text-fg">{r.referral_code}</code></span>}
                  <span className="tabular-nums text-muted">Rebate <span className="font-semibold text-fg">{fmtMoney(r.rebate_per_lot)}</span>/lot</span>
                  {can(role, "ib.edit") && <RebateEditor id={r.user_id} name={r.full_name} current={r.rebate_per_lot} />}
                  <span className="whitespace-nowrap text-right tabular-nums text-muted"><span className="font-semibold text-fg">{r.client_count ?? 0}</span> {tr("ui.staff.ib.khachTrucTiep")} <span className="font-semibold text-fg">{branchClients(rows, r.user_id)}</span> {tr("ui.staff.ib.caNhanh")}</span>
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
      <h2 className="mb-3 text-sm font-semibold">{tr("ui.staff.ib.hoaHongCuaToi", { from: fmtDate(from), to: fmtDate(to) })} <Hint text={tr("ui.staff.ib.phanPhiGiaoDich")} /></h2>
      <QueryView q={q} rows={3} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.ib.chuaCoHoaHong"), hint: tr("ui.staff.ib.hoaHongPhatSinh") }} render={(d) => {
        const total = d.items.reduce((a, c) => a.plus(dec(c.amount) ?? 0), dec("0")!), accrued = d.items.filter((c) => c.status === "accrued").reduce((a, c) => a.plus(dec(c.amount) ?? 0), dec("0")!);
        return (
          <div className="space-y-3">
            <p className="text-sm">{tr("ui.staff.ib.tong")} <span className="font-semibold">{fmtMoney(total.toFixed(2))}</span> {tr("ui.staff.ib.chuaChiTra")} <span className="font-semibold text-ref">{fmtMoney(accrued.toFixed(2))}</span></p>
            <DataTable caption={tr("ui.staff.ib.hoaHong")} rowKey={(c) => c.id} rows={d.items} cols={[
              { key: "at", label: tr("ui.staff.ib.thoiDiem"), render: (c) => fmtDateTime(c.created_at), primary: true },
              { key: "trade", label: tr("ui.staff.ib.lenhKhop"), render: (c) => <span className="text-muted">#{c.trade_id}</span> },
              { key: "lots", label: "Lot", align: "right", render: (c) => fmtNumber(c.lots, 2) },
              { key: "rate", label: tr("ui.staff.ib.mucLot"), align: "right", render: (c) => fmtMoney(c.rate) },
              { key: "amt", label: tr("ui.staff.ib.hoaHong"), align: "right", render: (c) => <span className="font-semibold">{fmtMoney(c.amount)}</span> },
              { key: "st", label: tr("ui.staff.ib.trangThai"), render: (c) => <Badge tone={c.status === "paid" ? "up" : "warn"}>{c.status === "paid" ? tr("ui.staff.ib.daChi") : tr("ui.staff.ib.tichLuy")}</Badge> },
            ]} />
          </div>
        );
      }} />
    </Card>
  );
}
