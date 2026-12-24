import type { ParamChange, Product, RiskLimit } from "@/lib/api/products";
import type { S } from "./data";

/** Dữ liệu giả cho /products/* và /risk/limits (Pha 6), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Bắt chước services/api/products:
 *  mỗi sản phẩm một yêu cầu chờ, kiểm maintenance <= margin và bội số bước khối lượng, người tạo không tự duyệt, giới hạn có lý do. */
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;
const P = (id: number, symbol: string, name: string, grp: string, margin: string, maint: string): Product => ({ id, symbol, name, grp, status: "active", contract_size: "100", tick_size: "0.01", margin_rate: margin, maintenance_rate: maint, min_qty: "0.01", max_qty: "100", qty_step: "0.01", commission_per_lot: "3", has_pending: false });
const items: Product[] = [P(1, "XAU-USD", "Vàng", "metal", "0.05", "0.025"), P(2, "WTI-USD", "Dầu WTI", "energy", "0.08", "0.04"), P(3, "BTC-USD", "Bitcoin", "crypto", "0.10", "0.05")];
const changes: ParamChange[] = [];
const limits: RiskLimit[] = [{ scope_kind: "global", scope_value: "", max_open_lots: "50", updated_at: new Date().toISOString() }];
let seq = 0;

export function handleProducts(path: string, m: string, body: Record<string, unknown> | null, x: { role: string; me: number; json: Res; prob: Prob }): Response | null {
  const isP = path.startsWith("/products"), isL = path === "/risk/limits";
  if (!isP && !isL) return null;
  const { role, me, json, prob } = x;
  const view = ["risk", "manager", "admin"].includes(role), edit = view, approve = role === "manager" || role === "admin";
  if (!view) return prob(403, "Không đủ quyền", "forbidden_role");
  let r: RegExpExecArray | null;
  if (path === "/products" && m === "GET") return json(200, items);
  if (path === "/products/changes" && m === "GET") return json(200, [...changes].reverse());
  if ((r = /^\/products\/(\d+)\/changes$/.exec(path)) && m === "POST") {
    if (!edit) return prob(403, "Không đủ quyền", "forbidden_role");
    const p = items.find((i) => i.id === +r![1]!); if (!p) return prob(404, "Không có sản phẩm", "not_found");
    const ch = (body?.changes ?? {}) as Record<string, string>, next = { ...p, ...ch }, num = (v: string) => Number(v);
    const bad = !(num(next.margin_rate) > 0 && num(next.margin_rate) <= 1) || !(num(next.maintenance_rate) > 0 && num(next.maintenance_rate) <= num(next.margin_rate)) || !(num(next.min_qty) > 0 && num(next.max_qty) >= num(next.min_qty)) || Math.abs(num(next.min_qty) / num(next.qty_step) % 1) > 1e-9;
    if (bad) return prob(422, "Thông số chưa hợp lệ", "params_invalid");
    if (p.has_pending) return prob(409, "Đã có yêu cầu chờ", "change_pending");
    p.has_pending = true;
    changes.push({ id: ++seq, instrument_id: p.id, symbol: p.symbol, status: "pending", old_values: Object.fromEntries(Object.keys(ch).map((k) => [k, String((p as unknown as Record<string, string>)[k])])), new_values: ch, reason: String(body?.reason ?? ""), requested_by: me, requested_at: new Date().toISOString(), decided_by: null, decided_at: null });
    return json(201, { id: seq, status: "pending" });
  }
  if ((r = /^\/products\/changes\/(\d+)\/decision$/.exec(path)) && m === "POST") {
    if (!approve) return prob(403, "Không đủ quyền", "forbidden_role");
    const c = changes.find((x) => x.id === +r![1]!); if (!c) return prob(404, "Không có yêu cầu", "not_found");
    if (c.status !== "pending") return prob(409, "Yêu cầu đã được xử lý", "change_not_pending");
    if (c.requested_by === me) return prob(403, "Người tạo không tự duyệt", "self_approval_forbidden");
    const p = items.find((i) => i.id === c.instrument_id)!; p.has_pending = false;
    c.status = body?.decision === "approve" ? "applied" : "rejected"; c.decided_by = me; c.decided_at = new Date().toISOString();
    if (c.status === "applied") Object.assign(p, c.new_values);
    return json(200, { id: c.id, status: c.status });
  }
  if (isL && m === "GET") return json(200, limits);
  if (isL && m === "PUT") {
    if (!edit) return prob(403, "Không đủ quyền", "forbidden_role");
    const kind = body?.scope_kind as RiskLimit["scope_kind"], value = String(body?.scope_value ?? "");
    if ((kind === "global") !== (value === "")) return prob(422, "Phạm vi không hợp lệ", "validation_error");
    if (kind === "instrument" && !items.some((i) => i.symbol === value)) return prob(404, "Không có mã này", "not_found");
    const i = limits.findIndex((l) => l.scope_kind === kind && l.scope_value === value);
    if (body?.max_open_lots === null || body?.max_open_lots === undefined) { if (i >= 0) limits.splice(i, 1); }
    else if (i >= 0) limits[i] = { ...limits[i]!, max_open_lots: String(body.max_open_lots), updated_at: new Date().toISOString() };
    else limits.push({ scope_kind: kind, scope_value: value, max_open_lots: String(body.max_open_lots), updated_at: new Date().toISOString() });
    return json(200, { scope_kind: kind, scope_value: value, max_open_lots: body?.max_open_lots ?? null });
  }
  return null;
}
