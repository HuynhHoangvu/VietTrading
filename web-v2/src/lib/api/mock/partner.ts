import type { Application, IbStatus, PartnerMe, TreeChange } from "@/lib/api/partner";
import type { S } from "./data";

/** Dữ liệu giả cho /partner/* (Pha 4), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Bắt chước services/api/partner:
 *  Trader gửi yêu cầu, nhân viên duyệt (cần rebate), đình chỉ hoặc kết thúc cần lý do, kết thúc rồi không nộp lại, đổi cây cần người duyệt khác người tạo. */
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const apps: Application[] = [
  { user_id: 3, full_name: "Lê Minh Đại Lý", email: "ib@demo.vn", status: "active", message: null, applied_at: ago(900), decided_at: ago(890), decision_reason: null, rebate_per_lot: "8.00", parent_user_id: null, client_count: 5 },
  { user_id: 8, full_name: "Hoàng Văn Nhánh", email: "nhanh@demo.vn", status: "active", message: null, applied_at: ago(700), decided_at: ago(690), decision_reason: null, rebate_per_lot: "5.00", parent_user_id: 3, client_count: 3 },
  { user_id: 20, full_name: "Đỗ Minh Dũng", email: "dung@mau.vn", status: "pending", message: "Tôi có nhóm 40 nhà giao dịch", applied_at: ago(5), decided_at: null, decision_reason: null, rebate_per_lot: null, parent_user_id: null, client_count: 0 },
];
const changes: TreeChange[] = [{ id: 1, user_id: 8, full_name: "Hoàng Văn Nhánh", new_parent_user_id: null, new_parent_name: null, move_subtree: true, status: "pending", effective_at: ago(-48), reason: "Nâng lên cấp gốc", requested_by: 1, requested_at: ago(3), decided_by: null, applied_at: null }];
const mine: Record<number, { status: IbStatus; reason: string | null; at: string | null }> = {};
let seq = 10;

export function handlePartner(path: string, m: string, body: Record<string, unknown> | null, x: { role: string; me: number; json: Res; prob: Prob }): Response | null {
  if (!path.startsWith("/partner/")) return null;
  const { role, me, json, prob } = x;
  const staff = role === "manager" || role === "admin", client = role === "client";
  let r: RegExpExecArray | null;
  if (path === "/partner/me" && m === "GET") {
    if (!client) return prob(403, "Không đủ quyền", "forbidden_role");
    const s = mine[me] ?? { status: "not_applied" as IbStatus, reason: null, at: null };
    return json(200, { ib_status: s.status, applied_at: s.at, decision_reason: s.reason, trader_code: `TR${me}K7QXA`.slice(0, 8), ib: s.status === "active" ? { referral_code: "IBMOCK23", rebate_per_lot: "1.00", has_parent: true } : null,
      referrals: [{ id: 1, name: "N**** V** A", status: "qualified", created_at: ago(48) }, { id: 2, name: "T** B", status: "registered", created_at: ago(12) }] } satisfies PartnerMe);
  }
  if (path === "/partner/apply" && m === "POST") {
    if (!client) return prob(403, "Không đủ quyền", "forbidden_role");
    const s = mine[me]?.status ?? "not_applied";
    if (["pending", "active", "suspended"].includes(s)) return prob(409, "Bạn đã gửi yêu cầu", "ib_already_applied");
    if (s === "terminated") return prob(409, "Quan hệ đã kết thúc", "ib_terminated");
    mine[me] = { status: "pending", reason: null, at: new Date().toISOString() };
    return json(201, { ib_status: "pending" });
  }
  if (!staff) return prob(403, "Không đủ quyền", "forbidden_role");
  if (path === "/partner/applications" && m === "GET") return json(200, apps);
  if ((r = /^\/partner\/applications\/(\d+)\/decision$/.exec(path)) && m === "POST") {
    if (role !== "admin" && role !== "manager") return prob(403, "Không đủ quyền", "forbidden_role");
    const a = apps.find((u) => u.user_id === +r![1]!); if (!a) return prob(404, "Không có yêu cầu", "not_found");
    if (a.status !== "pending") return prob(409, "Yêu cầu đã được xử lý", "ib_not_pending");
    const reason = String(body?.reason ?? "").trim();
    if (body?.decision === "reject") { if (!reason) return prob(422, "Từ chối cần có lý do", "validation_error"); a.status = "rejected"; a.decision_reason = reason; }
    else { if (!body?.rebate_per_lot) return prob(422, "Cần mức rebate", "validation_error"); a.status = "active"; a.rebate_per_lot = String(body.rebate_per_lot); a.parent_user_id = (body.parent_user_id as number | null) ?? null; }
    a.decided_at = new Date().toISOString();
    return json(200, { user_id: a.user_id, ib_status: a.status });
  }
  if ((r = /^\/partner\/(\d+)\/status$/.exec(path)) && m === "POST") {
    const a = apps.find((u) => u.user_id === +r![1]!); if (!a) return prob(404, "Không có đối tác", "not_found");
    const to = body?.status as Application["status"], ok = (a.status === "active" && (to === "suspended" || to === "terminated")) || (a.status === "suspended" && (to === "active" || to === "terminated"));
    if (!ok) return prob(409, "Không đổi được trạng thái", "ib_transition_invalid");
    if ((to === "suspended" || to === "terminated") && !String(body?.reason ?? "").trim()) return prob(422, "Cần có lý do", "validation_error");
    a.status = to; a.decision_reason = (body?.reason as string) ?? null;
    return json(200, { user_id: a.user_id, ib_status: to });
  }
  if (path === "/partner/tree-changes" && m === "GET") return json(200, changes);
  if (path === "/partner/tree-changes" && m === "POST") {
    const u = apps.find((a) => a.user_id === Number(body?.user_id)); if (!u) return prob(404, "Nút IB không tồn tại", "not_found");
    if (changes.some((c) => c.user_id === u.user_id && ["pending", "approved"].includes(c.status))) return prob(409, "Đã có yêu cầu đang chờ", "change_pending");
    const p = apps.find((a) => a.user_id === Number(body?.new_parent_user_id));
    if (p && Number(p.rebate_per_lot) < Number(u.rebate_per_lot)) return prob(422, "Rebate con vượt cha", "invalid_ib_tree");
    changes.unshift({ id: ++seq, user_id: u.user_id, full_name: u.full_name, new_parent_user_id: p?.user_id ?? null, new_parent_name: p?.full_name ?? null, move_subtree: body?.move_subtree !== false, status: "pending", effective_at: (body?.effective_at as string) ?? new Date().toISOString(), reason: (body?.reason as string) ?? null, requested_by: me, requested_at: new Date().toISOString(), decided_by: null, applied_at: null });
    return json(201, { id: seq, status: "pending" });
  }
  if ((r = /^\/partner\/tree-changes\/(\d+)\/decision$/.exec(path)) && m === "POST") {
    const c = changes.find((x) => x.id === +r![1]!); if (!c) return prob(404, "Không có yêu cầu", "not_found");
    if (c.status !== "pending") return prob(409, "Yêu cầu đã được xử lý", "change_not_pending");
    if (c.requested_by === me) return prob(403, "Người tạo không tự duyệt", "self_approval_forbidden");
    c.decided_by = me; c.status = body?.decision === "approve" ? (Date.parse(c.effective_at) <= Date.now() ? "applied" : "approved") : "rejected";
    if (c.status === "applied") { const a = apps.find((u) => u.user_id === c.user_id); if (a) a.parent_user_id = c.new_parent_user_id; }
    return json(200, { id: c.id, status: c.status });
  }
  return null;
}
