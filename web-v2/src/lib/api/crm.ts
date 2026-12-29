"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "./client";
import type { components } from "./schema";
import { dec } from "@/lib/money";
import { can, denyReason, grantOf, selfApprovalReason, type RoleLike } from "@/lib/permissions";
import { tr } from "@/i18n/runtime";

/** Lớp dữ liệu khu nhân viên (CRM). Chỉ gọi các endpoint đã có trong contracts/openapi.yaml; phạm vi dữ liệu do API quyết định. */
type S = components["schemas"];
export type Customer = S["Customer"];
export type CustomerDetail = S["CustomerDetail"];
export type IbNode = S["IbNode"];
export type FundingRequest = S["FundingRequest"];
export type FundingStatus = S["FundingStatus"];
export type FundingReport = S["FundingReport"];

export interface FundingFilter { status?: FundingStatus; kind?: "deposit" | "withdrawal"; user_id?: number; ib_user_id?: number; from?: string; to?: string; page?: number; page_size?: number }
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== null)) as T;

export const crmKeys = {
  all: ["crm"] as const,
  customers: (q: string, ib: number | undefined, page: number) => ["crm", "customers", q, ib ?? 0, page] as const,
  customer: (id: number) => ["crm", "customer", id] as const,
  tree: ["crm", "ib-tree"] as const,
  commissions: (from: string, to: string) => ["crm", "commissions", from, to] as const,
  funding: (f: FundingFilter) => ["crm", "funding", clean(f)] as const,
  report: (from: string, to: string, by: string, ib?: number) => ["crm", "report", from, to, by, ib ?? 0] as const,
};

export const useCustomers = (q: string, ib: number | undefined, page = 1, enabled = true) => useQuery({
  queryKey: crmKeys.customers(q, ib, page), enabled, placeholderData: keepPreviousData,
  queryFn: () => unwrap(api.GET("/customers", { params: { query: clean({ q: q.trim() || undefined, ib_user_id: ib, page, page_size: 25 }) } })),
});
export const useCustomer = (id: number) => useQuery({ queryKey: crmKeys.customer(id), enabled: id > 0, retry: false, queryFn: () => unwrap(api.GET("/customers/{id}", { params: { path: { id } } })) });
export const useIbTree = (enabled = true) => useQuery({ queryKey: crmKeys.tree, enabled, staleTime: 60_000, queryFn: () => unwrap(api.GET("/ib/tree")) });
export const useCommissions = (from: string, to: string, enabled = true) => useQuery({
  queryKey: crmKeys.commissions(from, to), enabled, queryFn: () => unwrap(api.GET("/ib/commissions", { params: { query: { from, to, page_size: 100 } } })),
});
export const useFundingList = (f: FundingFilter, opts: { poll?: boolean; enabled?: boolean } = {}) => useQuery({
  queryKey: crmKeys.funding(f), enabled: opts.enabled ?? true, placeholderData: keepPreviousData, refetchInterval: opts.poll ? 15_000 : false,
  queryFn: () => unwrap(api.GET("/funding-requests", { params: { query: clean({ page_size: 25, ...f }) } })),
});
export const useFundingReport = (from: string, to: string, by: "day" | "ib", ib?: number, enabled = true) => useQuery({
  queryKey: crmKeys.report(from, to, by, ib), enabled,
  queryFn: () => unwrap(api.GET("/reports/funding-summary", { params: { query: clean({ from, to, group_by: by, ib_user_id: ib }) } })),
});

export const useDecideFunding = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, key }: { id: number; body: S["FundingDecision"]; key: string }) =>
      unwrap(api.POST("/funding-requests/{id}/decision", { params: { path: { id }, header: { "Idempotency-Key": key } }, body })),
    onSettled: () => qc.invalidateQueries({ queryKey: crmKeys.all }),
  });
};
export const useCreateCustomer = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: S["CustomerCreate"]) => unwrap(api.POST("/customers", { body })),
    onSettled: () => qc.invalidateQueries({ queryKey: ["crm", "customers"] }),
  });
};


/** Ngưỡng bốn mắt (USD): khoản LỚN HƠN ngưỡng chỉ quản lý hoặc quản trị duyệt. Đề xuất 10.000 USD, CHƯA được chốt (xem báo cáo).
 *  Giao diện chỉ giải thích sớm; API mới là lớp chặn thật. */
export const FOUR_EYES_USD = "10000";

/** Lý do không được duyệt/từ chối yêu cầu này (null = được). Thứ tự: trạng thái, quyền, tự duyệt, ngưỡng. */
export function decisionBlock(role: RoleLike, meId: number | undefined, fr: Pick<FundingRequest, "status" | "user_id" | "amount">): string | null {
  if (fr.status !== "pending") return tr("ui.api.crm.yeuCauDaDuoc");
  const why = denyReason(role, "funding.decide");
  if (why) return why;
  if (meId !== undefined && fr.user_id === meId) return selfApprovalReason();
  const amount = dec(fr.amount);
  if (grantOf(role, "funding.decide")?.belowThreshold && amount && amount.gt(FOUR_EYES_USD) && !can(role, "funding.decide_large")) return denyReason(role, "funding.decide_large");
  return null;
}

export interface TreeRow extends IbNode { children: number; path: number[] }
/** Danh sách IbNode (phẳng, có parent) -> thứ tự duyệt cây theo chiều sâu, cha trước con. Nút có cha ngoài phạm vi được coi là gốc. */
export function flattenTree(nodes: IbNode[]): TreeRow[] {
  const ids = new Set(nodes.map((n) => n.user_id));
  const kids = new Map<number, IbNode[]>();
  const roots: IbNode[] = [];
  for (const n of nodes) {
    const p = n.parent_user_id;
    if (p != null && ids.has(p) && p !== n.user_id) (kids.get(p) ?? kids.set(p, []).get(p)!).push(n);
    else roots.push(n);
  }
  const byName = (a: IbNode, b: IbNode) => a.full_name.localeCompare(b.full_name, "vi") || a.user_id - b.user_id;
  const out: TreeRow[] = [];
  const seen = new Set<number>();
  const walk = (n: IbNode, path: number[]) => {
    if (seen.has(n.user_id)) return; // phòng dữ liệu vòng
    seen.add(n.user_id);
    const ch = (kids.get(n.user_id) ?? []).sort(byName);
    out.push({ ...n, children: ch.length, path });
    ch.forEach((c) => walk(c, [...path, n.user_id]));
  };
  roots.sort(byName).forEach((r) => walk(r, []));
  return out;
}

/** Số khách trực tiếp của cả nhánh (nút và mọi cấp dưới). */
export function branchClients(rows: TreeRow[], id: number): number {
  return rows.filter((r) => r.user_id === id || r.path.includes(id)).reduce((a, r) => a + (r.client_count ?? 0), 0);
}

/** Khoảng ngày (UTC, YYYY-MM-DD) từ đầu tháng tới hôm nay. */
export function monthToDate(now = new Date()): { from: string; to: string } {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: iso(now) };
}

/** Dòng báo cáo -> bộ lọc của hàng đợi (drill-down): theo ngày thì lọc đúng ngày đó, theo IB thì lọc nhánh IB trong kỳ.
 *  Dòng "Không thuộc IB" (key "none") chưa truy được qua API nên trả null (giao diện hiện chữ, không có liên kết). */
export function drillDown(by: "day" | "ib", key: string, from: string, to: string): FundingFilter | null {
  if (by === "day") return /^\d{4}-\d{2}-\d{2}$/.test(key) ? { status: "completed", from: key, to: key } : null;
  return /^[1-9]\d*$/.test(key) ? { status: "completed", ib_user_id: Number(key), from, to } : null;
}
export function filterToSearch(f: FundingFilter): string {
  const p = new URLSearchParams(Object.entries(clean(f)).map(([k, v]) => [k, String(v)]));
  return p.toString();
}
export function filterFromSearch(sp: URLSearchParams): FundingFilter {
  const n = (k: string) => { const v = Number(sp.get(k)); return Number.isInteger(v) && v > 0 ? v : undefined; };
  const st = sp.get("status") as FundingStatus | null, kind = sp.get("kind");
  const date = (k: string) => { const v = sp.get(k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined; };
  return clean({
    status: st && ["pending", "approved", "completed", "rejected", "cancelled"].includes(st) ? st : undefined,
    kind: kind === "deposit" || kind === "withdrawal" ? kind : undefined,
    user_id: n("user_id"), ib_user_id: n("ib_user_id"), from: date("from"), to: date("to"),
  });
}
