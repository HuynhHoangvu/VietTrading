"use client";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { QueryView } from "@/components/ui/states";
import { useAccount } from "@/lib/account";
import { useCases, useKycQueue } from "@/lib/api/compliance";
import { useOverview as useFinance } from "@/lib/api/finance";
import { useOutboxStats } from "@/lib/api/outbox";
import { useApplications, useTreeChanges } from "@/lib/api/partner";
import { useParamChanges } from "@/lib/api/products";
import { useTickets } from "@/lib/api/support";
import { monthToDate, useCustomers, useFundingList, useFundingReport, useIbTree } from "@/lib/api/crm";
import { fmtMoney } from "@/lib/format";
import { dec } from "@/lib/money";
import { can, roleLabel } from "@/lib/permissions";
import { FundingTable } from "./queue";
import { StaffPage, Stat } from "./shared";
import { tr } from "@/i18n/runtime";

/** Tổng quan khu nhân viên: chỉ ghép số từ các endpoint thật, mỗi ô dẫn tới trang chi tiết của nó. */
export function Overview() {
  const { role, roles, user } = useAccount();
  const { from, to } = monthToDate();
  const pending = useFundingList({ status: "pending", page_size: 5 }, { poll: true, enabled: can(roles, "funding.view") });
  const customers = useCustomers("", undefined, 1, can(roles, "customers.view"));
  const tree = useIbTree(can(roles, "ib.view"));
  const report = useFundingReport(from, to, "day", undefined, can(roles, "reports.view"));
  return (
    <StaffPage title={tr("ui.staff.overview.chao", { p1: user?.full_name ?? "" })} hint={tr("ui.staff.overview.soLieuTheoPham", { p1: role ? roleLabel(role) : "" })}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {can(roles, "funding.view") && <Stat label={tr("ui.staff.overview.yeuCauNapRut")} value={pending.data?.total ?? "…"} tone={(pending.data?.total ?? 0) > 0 ? "warn" : undefined} href={can(roles, "queue.view") ? "/staff/queue" : undefined} sub={tr("ui.staff.overview.tuLamMoiMoi")} />}
        {can(roles, "customers.view") && <Stat label={tr("ui.staff.overview.khachHang")} value={customers.data?.total ?? "…"} href="/staff/customers" />}
        {can(roles, "ib.view") && <Stat label={tr("ui.staff.overview.ibTrongPhamVi")} value={tree.data?.length ?? "…"} href="/staff/ib" />}
        {can(roles, "reports.view") && <Stat label={tr("ui.staff.overview.napRongThangNay")} value={report.data ? fmtMoney(report.data.totals.net) : "…"} tone={report.data && dec(report.data.totals.net)?.isNeg() ? "down" : "up"} href="/staff/reports" sub={report.data ? tr("ui.staff.overview.yeuCauDaGhi", { count: report.data.totals.count }) : undefined} />}
      </div>
      <Todo />
      {can(roles, "funding.view") && (
        <Card>
          <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">{tr("ui.staff.overview.napRutCho")}</h2>{can(roles, "queue.view") && <Link href="/staff/queue" className="inline-flex min-h-11 items-center md:min-h-0 text-sm text-brand-text hover:underline">{tr("ui.staff.overview.moHangDoi")}</Link>}</div>
          <QueryView q={pending} rows={3} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.overview.khongCoYeuCau") }} render={(d) => <FundingTable rows={d.items} compact />} />
        </Card>
      )}
    </StaffPage>
  );
}

/** Việc đang chờ ở mọi phân hệ người dùng có quyền: vào khu nhân viên là biết phải làm gì, không phải mở từng màn. */
function Todo() {
  const { roles } = useAccount(), ok = (c: Parameters<typeof can>[1]) => can(roles, c);
  const kyc = useKycQueue("pending", ok("kyc.review")), cases = useCases("open", ok("compliance.cases.view"));
  const apps = useApplications("pending", ok("partner.view")), trees = useTreeChanges(ok("partner.view"));
  const fin = useFinance(ok("ledger.view")), params = useParamChanges(ok("catalog.view"));
  const tickets = useTickets("open", "", ok("support.tickets.view")), box = useOutboxStats(ok("outbox.view"));
  const all = [
    { k: "kyc", q: kyc, n: kyc.data?.length, href: "/staff/compliance" }, { k: "vuViec", q: cases, n: cases.data?.length, href: "/staff/compliance" },
    { k: "xinLamIb", q: apps, n: apps.data?.length, href: "/staff/partners" }, { k: "doiCay", q: trees, n: trees.data?.filter((t) => t.status === "pending").length, href: "/staff/partners" },
    { k: "dieuChinh", q: fin, n: fin.data?.pending_adjustments, href: "/staff/finance" }, { k: "thongSo", q: params, n: params.data?.filter((c) => c.status === "pending").length, href: "/staff/products" },
    { k: "phieu", q: tickets, n: tickets.data?.length, href: "/staff/support", late: tickets.data?.filter((t) => t.sla === "breached").length }, { k: "suKienLoi", q: box, n: box.data?.dead, href: "/staff/outbox" },
  ].filter((x) => x.q.fetchStatus !== "idle" || x.q.data !== undefined || x.q.isError);
  if (!all.length) return null;
  const loading = all.some((x) => x.q.isPending), failed = all.some((x) => x.q.isError), items = all.filter((x) => (x.n ?? 0) > 0);
  return (
    <Card>
      <h2 className="mb-3 text-sm font-semibold">{tr("ui.staff.overview.canXuLy")}</h2>
      {items.length > 0 && <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{items.map((x) => (
        <li key={x.k}><Link href={x.href} className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm hover:border-brand">
          <span>{tr(`ui.staff.overview.viec.${x.k}`)}{!!x.late && <span className="block text-xs text-down">{tr("ui.staff.overview.treHan", { n: x.late })}</span>}</span><span className="text-lg font-bold tabular-nums text-ref">{x.n}</span>
        </Link></li>))}</ul>}
      {!items.length && !failed && <p className="text-sm text-muted">{loading ? "…" : tr("ui.staff.overview.khongCoViec")}</p>}
      {failed && <p role="status" className="mt-2 text-sm text-down">{tr("ui.staff.overview.thieuSoLieu")}</p>}
    </Card>
  );
}
