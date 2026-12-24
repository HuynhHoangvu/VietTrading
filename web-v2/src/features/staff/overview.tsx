"use client";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { QueryView } from "@/components/ui/states";
import { useAccount } from "@/lib/account";
import { monthToDate, useCustomers, useFundingList, useFundingReport, useIbTree } from "@/lib/api/crm";
import { fmtMoney } from "@/lib/format";
import { dec } from "@/lib/money";
import { can, roleLabel } from "@/lib/permissions";
import { FundingTable } from "./queue";
import { StaffPage, Stat } from "./shared";
import { tr } from "@/i18n/runtime";

/** Tổng quan khu nhân viên: chỉ ghép số từ các endpoint thật, mỗi ô dẫn tới trang chi tiết của nó. */
export function Overview() {
  const { role, user } = useAccount();
  const { from, to } = monthToDate();
  const pending = useFundingList({ status: "pending", page_size: 5 }, { poll: true, enabled: can(role, "funding.view") });
  const customers = useCustomers("", undefined, 1);
  const tree = useIbTree(can(role, "ib.view"));
  const report = useFundingReport(from, to, "day", undefined, can(role, "reports.view"));
  return (
    <StaffPage title={tr("ui.staff.overview.chao", { p1: user?.full_name ?? "" })} hint={tr("ui.staff.overview.soLieuTheoPham", { p1: role ? roleLabel(role) : "" })}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {can(role, "funding.view") && <Stat label={tr("ui.staff.overview.yeuCauNapRut")} value={pending.data?.total ?? "…"} tone={(pending.data?.total ?? 0) > 0 ? "warn" : undefined} href="/staff/queue" sub={tr("ui.staff.overview.tuLamMoiMoi")} />}
        <Stat label={tr("ui.staff.overview.khachHang")} value={customers.data?.total ?? "…"} href="/staff/customers" />
        {can(role, "ib.view") && <Stat label={tr("ui.staff.overview.ibTrongPhamVi")} value={tree.data?.length ?? "…"} href="/staff/ib" />}
        {can(role, "reports.view") && <Stat label={tr("ui.staff.overview.napRongThangNay")} value={report.data ? fmtMoney(report.data.totals.net) : "…"} tone={report.data && dec(report.data.totals.net)?.isNeg() ? "down" : "up"} href="/staff/reports" sub={report.data ? tr("ui.staff.overview.yeuCauDaGhi", { count: report.data.totals.count }) : undefined} />}
      </div>
      {can(role, "funding.view") && (
        <Card>
          <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">{tr("ui.staff.overview.canXuLy")}</h2><Link href="/staff/queue" className="inline-flex min-h-11 items-center md:min-h-0 text-sm text-brand-text hover:underline">{tr("ui.staff.overview.moHangDoi")}</Link></div>
          <QueryView q={pending} rows={3} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.overview.khongCoYeuCau") }} render={(d) => <FundingTable rows={d.items} compact />} />
        </Card>
      )}
    </StaffPage>
  );
}
