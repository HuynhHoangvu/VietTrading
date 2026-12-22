"use client";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { QueryView } from "@/components/ui/states";
import { useAccount } from "@/lib/account";
import { monthToDate, useCustomers, useFundingList, useFundingReport, useIbTree } from "@/lib/api/crm";
import { fmtMoney } from "@/lib/format";
import { dec } from "@/lib/money";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { FundingTable } from "./queue";
import { StaffPage, Stat } from "./shared";

/** Tổng quan khu nhân viên: chỉ ghép số từ các endpoint thật, mỗi ô dẫn tới trang chi tiết của nó. */
export function Overview() {
  const { role, user } = useAccount();
  const { from, to } = monthToDate();
  const pending = useFundingList({ status: "pending", page_size: 5 }, { poll: true, enabled: can(role, "funding.view") });
  const customers = useCustomers("", undefined, 1);
  const tree = useIbTree(can(role, "ib.view"));
  const report = useFundingReport(from, to, "day", undefined, can(role, "reports.view"));
  return (
    <StaffPage title={`Chào ${user?.full_name ?? ""}`} hint={`${role ? ROLE_LABEL[role] : ""} · số liệu theo phạm vi quyền của bạn`}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {can(role, "funding.view") && <Stat label="Yêu cầu nạp/rút đang chờ" value={pending.data?.total ?? "…"} tone={(pending.data?.total ?? 0) > 0 ? "warn" : undefined} href="/staff/queue" sub="Tự làm mới mỗi 15 giây" />}
        <Stat label="Khách hàng" value={customers.data?.total ?? "…"} href="/staff/customers" />
        {can(role, "ib.view") && <Stat label="IB trong phạm vi" value={tree.data?.length ?? "…"} href="/staff/ib" />}
        {can(role, "reports.view") && <Stat label={`Nạp ròng tháng này`} value={report.data ? fmtMoney(report.data.totals.net) : "…"} tone={report.data && dec(report.data.totals.net)?.isNeg() ? "down" : "up"} href="/staff/reports" sub={report.data ? `${report.data.totals.count} yêu cầu đã ghi sổ` : undefined} />}
      </div>
      {can(role, "funding.view") && (
        <Card>
          <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">Cần xử lý</h2><Link href="/staff/queue" className="text-sm text-brand-text hover:underline">Mở hàng đợi</Link></div>
          <QueryView q={pending} rows={3} empty={{ when: (d) => d.items.length === 0, title: "Không có yêu cầu nào đang chờ" }} render={(d) => <FundingTable rows={d.items} compact />} />
        </Card>
      )}
    </StaffPage>
  );
}
