import type { EntryDto, PlanDto, Paged } from "@/lib/api/commission";
import type { S } from "./data";

/** Dữ liệu giả cho /commission/* (Pha 5), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Bắt chước services/api/commissions:
 *  plan nháp sửa được, đã active thì khóa, kích hoạt cần người khác người tạo và tổng mức không vượt ngân sách mỗi lot, đảo dòng chỉ khi chưa vào kỳ. */
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;
const plans: PlanDto[] = [
  { id: 1, plan_key: "STD", version: 1, name: "Chuẩn 5 USD/lot", calc_type: "per_lot", status: "active", budget_per_lot: "5.00000000", instrument_group: null, requires_review: false, used: true, assigned: 2, created_by: 1, rules: [{ level: 1, rate: "3.00000000", tier_min_lots: "0" }, { level: 2, rate: "1.50000000", tier_min_lots: "0" }] },
  { id: 2, plan_key: "STD", version: 2, name: "Chuẩn 5 USD/lot", calc_type: "per_lot", status: "draft", budget_per_lot: "5.00000000", instrument_group: null, requires_review: false, used: false, assigned: 0, created_by: 2, rules: [{ level: 1, rate: "3.20000000", tier_min_lots: "0" }, { level: 2, rate: "1.50000000", tier_min_lots: "0" }] },
];
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const entries: EntryDto[] = [
  { id: 1, trade_id: 7001, ib_user_id: 3, ib_name: "Lê Minh Đại Lý", lots: "1.00", rate: "3.00000000", amount: "3.00000000", currency: "USD", status: "pending", plan_id: 1, plan_version: 1, rule_level: 1, period_id: null, created_at: ago(2) },
  { id: 2, trade_id: 7001, ib_user_id: 8, ib_name: "Hoàng Văn Nhánh", lots: "1.00", rate: "1.50000000", amount: "1.50000000", currency: "USD", status: "accrued", plan_id: 1, plan_version: 1, rule_level: 2, period_id: null, created_at: ago(2) },
  { id: 3, trade_id: 6900, ib_user_id: 3, ib_name: "Lê Minh Đại Lý", lots: "0.50", rate: "8.00000000", amount: "4.00000000", currency: "USD", status: "paid", plan_id: null, plan_version: null, rule_level: null, period_id: 4, created_at: ago(300) },
];
let seq = 10;

export function handleCommission(path: string, m: string, q: URLSearchParams, body: Record<string, unknown> | null, x: { role: string; me: number; json: Res; prob: Prob }): Response | null {
  if (!path.startsWith("/commission/")) return null;
  const { role, me, json, prob } = x;
  const staff = role === "manager" || role === "admin";
  let r: RegExpExecArray | null;
  const page = (list: EntryDto[]): Paged<EntryDto> => ({ page: 1, page_size: 50, total: list.length, items: list });
  if (path === "/commission/entries/mine" && m === "GET") return json(200, page(entries.filter((e) => e.ib_user_id === me)));
  if (!staff) return prob(403, "Không đủ quyền", "forbidden_role");
  if (path === "/commission/plans" && m === "GET") return json(200, plans);
  if (path === "/commission/plans" && m === "POST") {
    const key = String(body?.plan_key ?? "").toUpperCase(), ver = Math.max(0, ...plans.filter((p) => p.plan_key === key).map((p) => p.version)) + 1;
    plans.push({ id: ++seq, plan_key: key, version: ver, name: String(body?.name), calc_type: body?.calc_type as PlanDto["calc_type"], status: "draft", budget_per_lot: String(body?.budget_per_lot ?? "0"), instrument_group: null, requires_review: !!body?.requires_review, used: false, assigned: 0, created_by: me,
      rules: ((body?.rules as { level: number; rate: string; tier_min_lots?: string }[]) ?? []).map((r) => ({ level: r.level, rate: r.rate, tier_min_lots: r.tier_min_lots ?? "0" })) });
    return json(201, { id: seq, version: ver, status: "draft" });
  }
  if ((r = /^\/commission\/plans\/(\d+)\/(activate|archive|new-version)$/.exec(path)) && m === "POST") {
    const p = plans.find((x) => x.id === +r![1]!); if (!p) return prob(404, "Không có plan", "not_found");
    if (r[2] === "new-version") { const v = Math.max(...plans.filter((x) => x.plan_key === p.plan_key).map((x) => x.version)) + 1; plans.push({ ...p, id: ++seq, version: v, status: "draft", used: false, assigned: 0, created_by: me }); return json(201, { id: seq, version: v, status: "draft" }); }
    if (r[2] === "archive") { if (p.status !== "active") return prob(409, "Plan đã khóa", "plan_locked"); p.status = "archived"; return json(200, { id: p.id, status: p.status }); }
    if (p.status !== "draft") return prob(409, "Plan đã khóa", "plan_locked");
    if (p.created_by === me) return prob(403, "Người tạo không tự duyệt", "self_approval_forbidden");
    const top = Object.values(p.rules.reduce<Record<number, number>>((a, r) => ({ ...a, [r.level]: Math.max(a[r.level] ?? 0, Number(r.rate)) }), {})).reduce((a, b) => a + b, 0);
    if (p.calc_type !== "revenue_share" && top > Number(p.budget_per_lot)) return prob(422, "Plan chưa hợp lệ", "plan_invalid", "exceeds_budget");
    plans.filter((x) => x.plan_key === p.plan_key && x.status === "active").forEach((x) => { x.status = "archived"; p.assigned += x.assigned; x.assigned = 0; });
    p.status = "active";
    return json(200, { id: p.id, status: p.status });
  }
  if ((r = /^\/commission\/plans\/(\d+)$/.exec(path)) && m === "PUT") {
    const p = plans.find((x) => x.id === +r![1]!); if (!p) return prob(404, "Không có plan", "not_found");
    if (p.status !== "draft") return prob(409, "Plan đã khóa", "plan_locked");
    if (body?.name) p.name = String(body.name);
    return json(200, { id: p.id });
  }
  if ((r = /^\/commission\/ib\/(\d+)\/plan$/.exec(path)) && m === "PUT") {
    const p = body?.plan_id ? plans.find((x) => x.id === Number(body.plan_id)) : null;
    if (body?.plan_id && p?.status !== "active") return prob(422, "Chỉ gán plan đang hoạt động", "plan_invalid");
    if (p) p.assigned += 1;
    return json(200, { user_id: +r[1]!, plan_id: p?.id ?? null });
  }
  if (path === "/commission/entries" && m === "GET") { const s = q.get("status"); return json(200, page(entries.filter((e) => !s || e.status === s))); }
  if ((r = /^\/commission\/entries\/(\d+)\/(review|reverse)$/.exec(path)) && m === "POST") {
    const e = entries.find((x) => x.id === +r![1]!); if (!e) return prob(404, "Không có dòng hoa hồng", "not_found");
    if (r[2] === "review") {
      if (!["pending", "under_review"].includes(e.status)) return prob(409, "Không đổi được trạng thái", "entry_transition_invalid");
      e.status = body?.decision === "approve" ? "accrued" : "rejected"; return json(200, { id: e.id, status: e.status });
    }
    if (e.status === "paid" || e.period_id !== null) return prob(409, "Dòng đã vào kỳ chi trả", "entry_in_period");
    if (e.status !== "accrued") return prob(409, "Không đảo được", "entry_transition_invalid");
    e.status = "reversed"; return json(200, { id: e.id, status: e.status });
  }
  return null;
}
