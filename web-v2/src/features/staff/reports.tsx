"use client";
import Link from "next/link";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { drillDown, filterToSearch, monthToDate, useFundingReport, type FundingReport } from "@/lib/api/crm";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { cn } from "@/lib/utils";
import { StaffPage, Stat } from "./shared";
import { TradingReport } from "./trading-report";

/** Báo cáo nạp/rút theo kỳ. Chỉ tính yêu cầu đã ghi sổ; mỗi dòng dẫn xuống đúng danh sách yêu cầu tạo ra con số đó. */
export function Reports() {
  const [tab, setTab] = useState<"funding" | "trading">("funding");
  return (
    <StaffPage title="Báo cáo" hint="Giao dịch và nạp/rút. Số liệu lấy từ sổ cái và lệnh khớp, không tự khai.">
      <Tabs value={tab} onValueChange={(v) => setTab(v as "funding" | "trading")}>
        <TabsList aria-label="Loại báo cáo"><TabsTrigger value="funding">Nạp/rút</TabsTrigger><TabsTrigger value="trading">Giao dịch</TabsTrigger></TabsList>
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
      <p className="text-sm text-muted">Chỉ tính yêu cầu đã ghi sổ cái. Bấm một dòng để xem các yêu cầu tạo nên con số đó.</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Từ ngày" htmlFor="r-from"><Input id="r-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
        <Field label="Đến ngày" htmlFor="r-to"><Input id="r-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
        <Tabs value={by} onValueChange={(v) => setBy(v as "day" | "ib")}>
          <TabsList aria-label="Nhóm theo"><TabsTrigger value="day">Theo ngày</TabsTrigger><TabsTrigger value="ib">Theo IB</TabsTrigger></TabsList>
        </Tabs>
      </div>
      {bad ? <p role="alert" className="text-sm text-down">Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.</p> : (
        <QueryView q={q} rows={4} empty={{ when: (d) => d.rows.length === 0, title: "Không có giao dịch nạp/rút nào được ghi sổ trong kỳ" }} render={(d) => <ReportBody d={d} />} />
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
        <Stat label="Tổng nạp" value={fmtMoney(t.deposit_total)} tone="up" />
        <Stat label="Tổng rút" value={fmtMoney(t.withdrawal_total)} tone="down" />
        <Stat label="Ròng (nạp trừ rút)" value={fmtMoney(t.net)} tone={net?.isNeg() ? "down" : "up"} />
        <Stat label="Số yêu cầu đã ghi sổ" value={t.count} href={`/staff/queue?${filterToSearch({ status: "completed", from: d.from, to: d.to })}`} />
      </div>
      <Card>
        <table className="w-full text-sm">
          <caption className="sr-only">Báo cáo nạp/rút {d.group_by === "day" ? "theo ngày" : "theo IB"}</caption>
          <thead><tr className="border-b border-line text-xs text-muted">
            <th scope="col" className="px-2 py-1.5 text-left font-medium">{d.group_by === "day" ? "Ngày" : "IB"}</th>
            <th scope="col" className="hidden px-2 py-1.5 text-left font-medium md:table-cell">Nạp / rút</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Nạp</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Rút</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Ròng</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Số YC</th>
          </tr></thead>
          <tbody>
            {d.rows.map((r) => { const dd = drillDown(d.group_by, r.key, d.from, d.to); return (
              <tr key={r.key} className="border-b border-line last:border-0 hover:bg-bg-alt">
                <td className="px-2 py-1.5">{dd ? <Link className="text-brand-text hover:underline" href={`/staff/queue?${filterToSearch(dd)}`}>{r.label}</Link> : <span title="Chưa truy được chi tiết qua API">{r.label}</span>}</td>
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
            <td className="px-2 py-1.5">Tổng (USD)</td><td className="hidden md:table-cell" />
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
