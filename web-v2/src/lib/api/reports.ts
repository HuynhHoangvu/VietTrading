"use client";
import { useQuery } from "@tanstack/react-query";
import { api, authFetch, unwrap } from "./client";
import type { components } from "./schema";

export type TradingSummary = components["schemas"]["TradingSummary"];
export type ReportRun = components["schemas"]["ReportRun"];
export const useTradingSummary = (from: string, to: string, enabled = true) => useQuery({ queryKey: ["reports", "trading", from, to], enabled,
  queryFn: () => unwrap(api.GET("/reports/trading-summary", { params: { query: { from, to } } })) });
export const useReportRuns = (kind: "daily" | "weekly" | "", page: number) => useQuery({ queryKey: ["reports", "runs", kind, page],
  queryFn: () => unwrap(api.GET("/report-runs", { params: { query: { ...(kind ? { kind } : {}), page, page_size: 8 } } })) });
export const useReportRun = (id: number | null) => useQuery({ queryKey: ["reports", "run", id], enabled: id !== null,
  queryFn: () => unwrap(api.GET("/report-runs/{run_id}", { params: { path: { run_id: id as number } } })) });

/** Tải CSV có kèm token (không đặt token trong URL). */
export async function downloadTradingCsv(from: string, to: string): Promise<void> {
  const r = await authFetch(new Request(`${window.location.origin}/v1/reports/trading-summary.csv?from=${from}&to=${to}`));
  if (!r.ok) throw new Error(`csv_${r.status}`);
  const url = URL.createObjectURL(await r.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: `trading-${from}-${to}.csv` });
  a.click();
  URL.revokeObjectURL(url);
}
