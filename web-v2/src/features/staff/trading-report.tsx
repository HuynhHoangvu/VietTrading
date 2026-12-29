"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { EChart } from "@/components/charts/echart";
import { downloadTradingCsv, useReportRun, useReportRuns, useTradingSummary, type TradingSummary } from "@/lib/api/reports";
import { monthToDate } from "@/lib/api/crm";
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { Stat } from "./shared";
import { tr } from "@/i18n/runtime";

const n = (v: string) => Number(v);

function Charts({ d }: { d: TradingSummary }) {
  const days = d.rows.map((r) => r.date.slice(5));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h3 className="mb-1 text-sm font-semibold">{tr("ui.staff.tradingReport.phiThuVaLai")}</h3>
        <EChart label={tr("ui.staff.tradingReport.bieuDoPhiThu")} deps={[d]} build={(c) => ({
          color: [c.brand, c.up], tooltip: { trigger: "axis" }, legend: { data: [tr("ui.staff.tradingReport.phiThu"), tr("ui.staff.tradingReport.laiLoKhach")], textStyle: { color: c.muted }, top: 0 },
          grid: { left: 48, right: 12, top: 36, bottom: 24 }, xAxis: { type: "category", data: days, axisLabel: { color: c.muted } },
          yAxis: { type: "value", axisLabel: { color: c.muted }, splitLine: { lineStyle: { color: c.line } } },
          series: [{ name: tr("ui.staff.tradingReport.phiThu"), type: "bar", data: d.rows.map((r) => n(r.fees)) }, { name: tr("ui.staff.tradingReport.laiLoKhach"), type: "line", data: d.rows.map((r) => n(r.realized_pnl)) }],
        })} />
      </Card>
      <Card>
        <h3 className="mb-1 text-sm font-semibold">{tr("ui.staff.tradingReport.phanBoLaiLo")}</h3>
        <EChart label={tr("ui.staff.tradingReport.bieuDoPhanBo")} deps={[d]} build={(c) => ({
          tooltip: { trigger: "axis" }, grid: { left: 40, right: 12, top: 16, bottom: 48 },
          xAxis: { type: "category", data: d.pnl_distribution.labels, axisLabel: { color: c.muted, rotate: 30 } },
          yAxis: { type: "value", minInterval: 1, axisLabel: { color: c.muted }, splitLine: { lineStyle: { color: c.line } } },
          series: [{ type: "bar", data: d.pnl_distribution.counts.map((v, i) => ({ value: v, itemStyle: { color: i < 4 ? c.down : c.up } })) }],
        })} />
      </Card>
      <Card className="lg:col-span-2">
        <h3 className="mb-1 text-sm font-semibold">{tr("ui.staff.tradingReport.topMaTheoPhi")}</h3>
        <EChart height={220} label={tr("ui.staff.tradingReport.bieuDoTopMa")} deps={[d]} build={(c) => ({
          color: [c.brand], tooltip: { trigger: "axis" }, grid: { left: 110, right: 16, top: 8, bottom: 24 },
          xAxis: { type: "value", axisLabel: { color: c.muted }, splitLine: { lineStyle: { color: c.line } } },
          yAxis: { type: "category", inverse: true, data: d.top_symbols.map((s) => s.symbol), axisLabel: { color: c.muted } },
          series: [{ type: "bar", data: d.top_symbols.map((s) => n(s.fees)) }],
        })} />
      </Card>
    </div>
  );
}

function Totals({ d }: { d: TradingSummary }) {
  const t = d.totals;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Stat label={tr("ui.staff.tradingReport.soLenhKhop")} value={t.trades} /><Stat label={tr("ui.staff.tradingReport.khoiLuongLot")} value={fmtNumber(t.lots, 2)} />
      <Stat label={tr("ui.staff.tradingReport.phiThu")} value={fmtMoney(t.fees)} tone="up" /><Stat label={tr("ui.staff.tradingReport.laiLoDaChot")} value={fmtMoney(t.realized_pnl)} tone={n(t.realized_pnl) < 0 ? "down" : "up"} />
      <Stat label={tr("ui.staff.tradingReport.hoaHongIbPhat")} value={fmtMoney(t.commissions)} />
    </div>
  );
}

function Snapshots() {
  const [kind, setKind] = useState<"daily" | "weekly" | "">(""), [sel, setSel] = useState<number | null>(null);
  const runs = useReportRuns(kind, 1), one = useReportRun(sel);
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-sm font-semibold">{tr("ui.staff.tradingReport.baoCaoTuDong")}</h3><p className="text-xs text-muted">{tr("ui.staff.tradingReport.jobChayMoiGio")}</p></div>
        <div className="flex gap-1">{([["", tr("ui.staff.tradingReport.tatCa")], ["daily", tr("ui.staff.tradingReport.ngay")], ["weekly", tr("ui.staff.tradingReport.tuan")]] as const).map(([k, l]) => <Button key={k} size="sm" variant={kind === k ? "primary" : "outline"} onClick={() => { setKind(k); setSel(null); }}>{l}</Button>)}</div>
      </div>
      <QueryView q={runs} rows={2} empty={{ when: (r) => r.items.length === 0, title: tr("ui.staff.tradingReport.chuaCoBanBao"), hint: tr("ui.staff.tradingReport.banDauTienDuoc") }} render={(r) => (
        <ul className="divide-y divide-line">{r.items.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <span><Badge tone={x.kind === "daily" ? "neutral" : "brand"}>{x.kind === "daily" ? tr("ui.staff.tradingReport.ngay") : tr("ui.staff.tradingReport.tuan")}</Badge> <span className="tabular-nums">{x.period_from === x.period_to ? fmtDate(x.period_from) : tr("ui.staff.tradingReport.den", { period_from: fmtDate(x.period_from), period_to: fmtDate(x.period_to) })}</span> <span className="text-xs text-muted">{tr("ui.staff.tradingReport.tao", { p1: fmtDateTime(x.created_at) })}</span></span>
            <Button size="sm" variant="outline" onClick={() => setSel(sel === x.id ? null : x.id)}>{sel === x.id ? tr("ui.staff.tradingReport.an") : tr("ui.staff.tradingReport.xem")}</Button>
          </li>))}</ul>
      )} />
      {sel !== null && <div className="mt-3 space-y-3 border-t border-line pt-3"><QueryView q={one} rows={2} render={(r) => <><Totals d={r.summary} /><Charts d={r.summary} /></>} /></div>}
    </Card>
  );
}

/** Báo cáo hoạt động giao dịch tài khoản live theo kỳ, kèm biểu đồ ECharts và tải CSV; phạm vi theo vai trò do API quyết định. */
export function TradingReport() {
  const mtd = monthToDate();
  const [from, setFrom] = useState(mtd.from), [to, setTo] = useState(mtd.to), [err, setErr] = useState("");
  const bad = !from || !to || from > to;
  const q = useTradingSummary(from, to, !bad);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={tr("ui.staff.tradingReport.tuNgay")} htmlFor="t-from"><Input id="t-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
        <Field label={tr("ui.staff.tradingReport.denNgay")} htmlFor="t-to"><Input id="t-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
        <Button variant="outline" disabled={bad} onClick={() => { setErr(""); downloadTradingCsv(from, to).catch(() => setErr(tr("ui.staff.tradingReport.khongTaiDuocCsv"))); }}>{tr("ui.staff.tradingReport.taiCsv")}</Button>
        {err && <p role="alert" className="text-sm text-down">{err}</p>}
      </div>
      <p className="text-xs text-muted">{tr("ui.staff.tradingReport.chiTaiKhoanLive")}</p>
      {bad ? <p role="alert" className="text-sm text-down">{tr("ui.staff.tradingReport.ngayBatDauPhai")}</p> : (
        <QueryView q={q} rows={4} render={(d) => <><Totals d={d} />{d.totals.trades === 0 ? <Card><p className="text-sm text-muted">{tr("ui.staff.tradingReport.khongCoGiaoDich")}</p></Card> : <Charts d={d} />}</>} />
      )}
      <Snapshots />
    </div>
  );
}
