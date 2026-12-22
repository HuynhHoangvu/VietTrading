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
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { Stat } from "./shared";

const n = (v: string) => Number(v);

function Charts({ d }: { d: TradingSummary }) {
  const days = d.rows.map((r) => r.date.slice(5));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h3 className="mb-1 text-sm font-semibold">Phí thu và lãi lỗ đã chốt của khách theo ngày (USD)</h3>
        <EChart label="Biểu đồ phí thu và lãi lỗ đã chốt theo ngày" deps={[d]} build={(c) => ({
          color: [c.brand, c.up], tooltip: { trigger: "axis" }, legend: { data: ["Phí thu", "Lãi lỗ khách"], textStyle: { color: c.muted } },
          grid: { left: 48, right: 12, top: 36, bottom: 24 }, xAxis: { type: "category", data: days, axisLabel: { color: c.muted } },
          yAxis: { type: "value", axisLabel: { color: c.muted }, splitLine: { lineStyle: { color: c.line } } },
          series: [{ name: "Phí thu", type: "bar", data: d.rows.map((r) => n(r.fees)) }, { name: "Lãi lỗ khách", type: "line", data: d.rows.map((r) => n(r.realized_pnl)) }],
        })} />
      </Card>
      <Card>
        <h3 className="mb-1 text-sm font-semibold">Phân bố lãi lỗ mỗi vị thế đã đóng (số vị thế)</h3>
        <EChart label="Biểu đồ phân bố lãi lỗ" deps={[d]} build={(c) => ({
          tooltip: { trigger: "axis" }, grid: { left: 40, right: 12, top: 16, bottom: 48 },
          xAxis: { type: "category", data: d.pnl_distribution.labels, axisLabel: { color: c.muted, rotate: 30 } },
          yAxis: { type: "value", minInterval: 1, axisLabel: { color: c.muted }, splitLine: { lineStyle: { color: c.line } } },
          series: [{ type: "bar", data: d.pnl_distribution.counts.map((v, i) => ({ value: v, itemStyle: { color: i < 4 ? c.down : c.up } })) }],
        })} />
      </Card>
      <Card className="lg:col-span-2">
        <h3 className="mb-1 text-sm font-semibold">Top mã theo phí thu (USD)</h3>
        <EChart height={220} label="Biểu đồ top mã theo phí thu" deps={[d]} build={(c) => ({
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
      <Stat label="Số lệnh khớp" value={t.trades} /><Stat label="Khối lượng (lot)" value={fmtNumber(t.lots, 2)} />
      <Stat label="Phí thu" value={fmtMoney(t.fees)} tone="up" /><Stat label="Lãi lỗ đã chốt của khách" value={fmtMoney(t.realized_pnl)} tone={n(t.realized_pnl) < 0 ? "down" : "up"} />
      <Stat label="Hoa hồng IB phát sinh" value={fmtMoney(t.commissions)} />
    </div>
  );
}

function Snapshots() {
  const [kind, setKind] = useState<"daily" | "weekly" | "">(""), [sel, setSel] = useState<number | null>(null);
  const runs = useReportRuns(kind, 1), one = useReportRun(sel);
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-sm font-semibold">Báo cáo tự động</h3><p className="text-xs text-muted">Job chạy mỗi giờ, ghi bản chụp hôm qua và tuần trước (thứ Hai đến Chủ nhật), không sửa sau khi ghi.</p></div>
        <div className="flex gap-1">{([["", "Tất cả"], ["daily", "Ngày"], ["weekly", "Tuần"]] as const).map(([k, l]) => <Button key={k} size="sm" variant={kind === k ? "primary" : "outline"} onClick={() => { setKind(k); setSel(null); }}>{l}</Button>)}</div>
      </div>
      <QueryView q={runs} rows={2} empty={{ when: (r) => r.items.length === 0, title: "Chưa có bản báo cáo nào", hint: "Bản đầu tiên được tạo trong giờ chạy kế tiếp của job." }} render={(r) => (
        <ul className="divide-y divide-line">{r.items.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <span><Badge tone={x.kind === "daily" ? "neutral" : "brand"}>{x.kind === "daily" ? "Ngày" : "Tuần"}</Badge> <span className="tabular-nums">{x.period_from === x.period_to ? x.period_from : `${x.period_from} đến ${x.period_to}`}</span> <span className="text-xs text-muted">tạo {fmtDateTime(x.created_at)}</span></span>
            <Button size="sm" variant="outline" onClick={() => setSel(sel === x.id ? null : x.id)}>{sel === x.id ? "Ẩn" : "Xem"}</Button>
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
        <Field label="Từ ngày" htmlFor="t-from"><Input id="t-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
        <Field label="Đến ngày" htmlFor="t-to"><Input id="t-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
        <Button variant="outline" disabled={bad} onClick={() => { setErr(""); downloadTradingCsv(from, to).catch(() => setErr("Không tải được CSV.")); }}>Tải CSV</Button>
        {err && <p role="alert" className="text-sm text-down">{err}</p>}
      </div>
      <p className="text-xs text-muted">Chỉ tài khoản live (không tính demo). Giờ UTC. Phí thu lấy từ lệnh khớp, lãi lỗ từ vị thế đã đóng, hoa hồng đã ghi nhận khi phát sinh.</p>
      {bad ? <p role="alert" className="text-sm text-down">Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.</p> : (
        <QueryView q={q} rows={4} render={(d) => <><Totals d={d} />{d.totals.trades === 0 ? <Card><p className="text-sm text-muted">Không có giao dịch live nào trong kỳ.</p></Card> : <Charts d={d} />}</>} />
      )}
      <Snapshots />
    </div>
  );
}
