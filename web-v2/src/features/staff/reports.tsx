"use client";
import Link from "next/link";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { drillDown, filterToSearch, monthToDate, useFundingReport, type FundingReport } from "@/lib/api/crm";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { cn } from "@/lib/utils";
import { StaffPage, Stat } from "./shared";
import { TradingReport } from "./trading-report";
import { tr } from "@/i18n/runtime";

/** Báo cáo nạp/rút theo kỳ. Chỉ tính yêu cầu đã ghi sổ; mỗi dòng dẫn xuống đúng danh sách yêu cầu tạo ra con số đó. */
export function Reports() {
  const [tab, setTab] = useState<"funding" | "trading">("funding");
  return (
    <StaffPage title={tr("ui.staff.reports.baoCao")} hint={tr("ui.staff.reports.giaoDichVaNap")}>
      <Tabs value={tab} onValueChange={(v) => setTab(v as "funding" | "trading")}>
        <TabsList aria-label={tr("ui.staff.reports.loaiBaoCao")}><TabsTrigger value="funding">{tr("ui.staff.reports.napRut")}</TabsTrigger><TabsTrigger value="trading">{tr("ui.staff.reports.giaoDich")}</TabsTrigger></TabsList>
      </Tabs>
      {tab === "trading" ? <TradingReport /> : <FundingReport />}
    </StaffPage>
  );
}

function FundingReport() {
  const mtd = monthToDate();
  const [from, setFrom] = useState(mtd.from), [to, setTo] = useState(mtd.to), [by, setBy] = useState<"day" | "ib">("day");
  const bad = !from || !to || from > to;
  const q = useFundingReport(from, to, by, undefined, !bad);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{tr("ui.staff.reports.chiTinhYeuCau")}</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={tr("ui.staff.reports.tuNgay")} htmlFor="r-from"><Input id="r-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
        <Field label={tr("ui.staff.reports.denNgay")} htmlFor="r-to"><Input id="r-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
        <Tabs value={by} onValueChange={(v) => setBy(v as "day" | "ib")}>
          <TabsList aria-label={tr("ui.staff.reports.nhomTheo")}><TabsTrigger value="day">{tr("ui.staff.reports.theoNgay")}</TabsTrigger><TabsTrigger value="ib">{tr("ui.staff.reports.theoIb")}</TabsTrigger></TabsList>
        </Tabs>
      </div>
      {bad ? <p role="alert" className="text-sm text-down">{tr("ui.staff.reports.ngayBatDauPhai")}</p> : (
        <QueryView q={q} rows={4} empty={{ when: (d) => d.rows.length === 0, title: tr("ui.staff.reports.khongCoGiaoDich") }} render={(d) => <ReportBody d={d} />} />
      )}
    </div>
  );
}

function ReportBody({ d }: { d: FundingReport }) {
  const t = d.totals, net = dec(t.net);
  const max = d.rows.reduce((m, r) => { const a = dec(r.deposit_total)?.abs(), b = dec(r.withdrawal_total)?.abs(); return Math.max(m, Number(a ?? 0), Number(b ?? 0)); }, 0) || 1;
  const pct = (v: string) => `${Math.max(2, Math.round((Math.abs(Number(v)) / max) * 100))}%`;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={tr("ui.staff.reports.tongNap")} value={fmtMoney(t.deposit_total)} tone="up" />
        <Stat label={tr("ui.staff.reports.tongRut")} value={fmtMoney(t.withdrawal_total)} tone="down" />
        <Stat label={tr("ui.staff.reports.rongNapTruRut")} value={fmtMoney(t.net)} tone={net?.isNeg() ? "down" : "up"} />
        <Stat label={tr("ui.staff.reports.soYeuCauDa")} value={t.count} href={`/staff/queue?${filterToSearch({ status: "completed", from: d.from, to: d.to })}`} />
      </div>
      <Card>
        <table className="w-full text-sm">
          <caption className="sr-only">{tr("ui.staff.reports.baoCaoNapRut")} {d.group_by === "day" ? tr("ui.staff.reports.theoNgay2") : tr("ui.staff.reports.theoIb")}</caption>
          <thead><tr className="border-b border-line text-xs text-muted">
            <th scope="col" className="px-2 py-1.5 text-left font-medium">{d.group_by === "day" ? tr("ui.staff.reports.ngay") : "IB"}</th>
            <th scope="col" className="hidden px-2 py-1.5 text-left font-medium md:table-cell">{tr("ui.staff.reports.napRut2")}</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">{tr("ui.staff.reports.nap")}</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">{tr("ui.staff.reports.rut")}</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">{tr("ui.staff.reports.rong")}</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">{tr("ui.staff.reports.soYc")}</th>
          </tr></thead>
          <tbody>
            {d.rows.map((r) => { const dd = drillDown(d.group_by, r.key, d.from, d.to), label = d.group_by === "day" ? fmtDate(r.key) : r.label; return (
              <tr key={r.key} className="border-b border-line last:border-0 hover:bg-bg-alt">
                <td className="px-2 py-1.5">{dd ? <Link className="inline-flex min-h-11 items-center md:min-h-0 text-brand-text hover:underline" href={`/staff/queue?${filterToSearch(dd)}`}>{label}</Link> : <span title={tr("ui.staff.reports.chuaTruyDuocChi")}>{label}</span>}</td>
                <td className="hidden w-1/3 px-2 py-1.5 md:table-cell" aria-hidden>
                  <div className="space-y-0.5"><div className="h-1.5 rounded-sm bg-up" style={{ width: pct(r.deposit_total) }} /><div className="h-1.5 rounded-sm bg-down" style={{ width: pct(r.withdrawal_total) }} /></div>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-up">{fmtNumber(r.deposit_total, 2)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-down">{fmtNumber(r.withdrawal_total, 2)}</td>
                <td className={cn("px-2 py-1.5 text-right font-semibold tabular-nums", dec(r.net)?.isNeg() ? "text-down" : "text-up")}>{fmtNumber(r.net, 2)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.count}</td>
              </tr>
            ); })}
          </tbody>
          <tfoot><tr className="border-t-2 border-line font-semibold">
            <td className="px-2 py-1.5">{tr("ui.staff.reports.tongUsd")}</td><td className="hidden md:table-cell" />
            <td className="px-2 py-1.5 text-right tabular-nums">{fmtNumber(t.deposit_total, 2)}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{fmtNumber(t.withdrawal_total, 2)}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{fmtNumber(t.net, 2)}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{t.count}</td>
          </tr></tfoot>
        </table>
      </Card>
    </>
  );
}
