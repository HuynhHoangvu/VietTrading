import type { CaseDetail, CaseItem, KycItem, MyKyc } from "@/lib/api/compliance";
import type { KbArticle, Ticket, TicketDetail, TicketMessage } from "@/lib/api/support";
import type { S } from "./data";

/** Dữ liệu giả cho /compliance/* và /support/* (Pha 9), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Bắt chước services/api: ghi chú nội bộ ẩn với khách,
 *  duyệt xác minh cần ghi chú khi từ chối hoặc xin bổ sung, đóng vụ việc cần kết luận, phiếu đã đóng không trả lời được. */
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;
type Ctx = { role: string; me: number; json: Res; prob: Prob };
const now = () => new Date().toISOString(), ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const SLA_H = { urgent: 1, high: 4, normal: 24, low: 72 } as const;
const MOVES: Record<string, string[]> = { open: ["pending", "resolved", "closed"], pending: ["open", "resolved", "closed"], resolved: ["open", "closed"], closed: [] };
const CASE_MOVES: Record<string, string[]> = { open: ["in_review", "escalated", "closed"], in_review: ["open", "escalated", "closed"], escalated: ["in_review", "closed"], closed: [] };
const STAFF = ["support", "manager", "admin"], REVIEW = ["manager", "admin"];

let kycSeq = 1, caseSeq = 1, tkSeq = 1, msgSeq = 1;
let myKyc: MyKyc = { kyc_status: "none", request: null };
const queue: KycItem[] = [{ id: 1, user_id: 7, email: "client2@demo.test", full_name: "Phạm Khách Hai", status: "pending", submitted_at: ago(5), reviewed_at: null, review_note: null, documents: [{ doc_type: "id_card", file_name: "cccd.jpg" }] }];
const cases: CaseDetail[] = [{ id: 1, user_id: 7, email: "client2@demo.test", kind: "suspicious_activity", severity: "medium", status: "open", summary: "Nạp rút liên tục trong ngày", resolution: null, assigned_to: null, created_at: ago(20), closed_at: null, notes: [] }];
const tickets: (TicketDetail & { owner: number })[] = [];
const kb: KbArticle[] = [
  { slug: "fund-wallet", title_vi: "Nạp tiền vào ví", title_en: "Funding your wallet", body_vi: "Tài khoản Live nạp qua cổng thanh toán thử nghiệm, tài khoản Demo nhận tiền ảo.", body_en: "Live accounts are funded through a sandbox gateway, Demo accounts receive virtual money.", published: true },
  { slug: "verify-identity", title_vi: "Xác minh danh tính", title_en: "Verifying your identity", body_vi: "Gửi loại giấy tờ và tên tệp, bộ phận tuân thủ sẽ xem xét.", body_en: "Submit the document types and file names, the compliance team will review them.", published: true },
];
const sla = (t: Ticket): Ticket["sla"] => { const due = Date.parse(t.sla_due_at), c = Date.parse(t.created_at), n = Date.now(); if (t.first_response_at) return Date.parse(t.first_response_at) <= due ? "met" : "breached"; return n > due ? "breached" : due - n < (due - c) * 0.25 ? "at_risk" : "ok"; };
const view = (t: TicketDetail & { owner: number }, internal: boolean): TicketDetail => ({ ...t, sla: sla(t), messages: t.messages.filter((m) => internal || !m.is_internal) });
const msg = (me: number, name: string, role: string, body: string, is_internal = false): TicketMessage => ({ id: msgSeq++, author_user_id: me, author_name: name, author_role: role, body, is_internal, created_at: now() });

export function handleSupport(path: string, m: string, q: URLSearchParams, body: Record<string, unknown> | null, x: Ctx): Response | null {
  if (!path.startsWith("/support/") && !path.startsWith("/compliance/")) return null;
  const { role, me, json, prob } = x, client = role === "client", staff = STAFF.includes(role), review = REVIEW.includes(role);
  const name = client ? "Phạm Khách Hàng" : "Nhân viên", deny = () => prob(403, "Không đủ quyền", "forbidden_role");
  let r: RegExpExecArray | null;
  if (path === "/compliance/kyc/mine" && m === "GET") return client ? json(200, myKyc) : deny();
  if (path === "/compliance/kyc" && m === "POST") {
    if (!client) return deny();
    if (myKyc.kyc_status === "verified") return prob(409, "Danh tính đã được xác minh", "already_verified");
    if (myKyc.request?.status === "pending") return prob(409, "Yêu cầu trước đang chờ xem xét", "kyc_in_progress");
    const docs = (body?.documents ?? []) as { doc_type: "id_card"; file_name: string }[], id = myKyc.request?.id ?? ++kycSeq;
    myKyc = { kyc_status: "pending", request: { id, status: "pending", submitted_at: now(), review_note: null, documents: [...(myKyc.request?.documents ?? []), ...docs] } };
    queue.push({ id, user_id: me, email: "client@demo.vn", full_name: name, status: "pending", submitted_at: now(), reviewed_at: null, review_note: null, documents: myKyc.request!.documents });
    return json(201, { id, status: "pending" });
  }
  if (path === "/compliance/kyc" && m === "GET") return staff ? json(200, queue.filter((k) => !q.get("status") || k.status === q.get("status"))) : deny();
  if ((r = /^\/compliance\/kyc\/(\d+)\/decision$/.exec(path)) && m === "POST") {
    if (!review) return deny();
    const k = queue.find((i) => i.id === +r![1]!); if (!k) return prob(404, "Không có yêu cầu", "not_found");
    const d = String(body?.decision), note = String(body?.note ?? "").trim();
    if (d !== "approve" && !note) return prob(422, "Cần nêu lý do", "validation_error");
    if (k.status !== "pending") return prob(409, "Yêu cầu không ở trạng thái chờ xem xét", "kyc_not_pending");
    k.status = d === "approve" ? "approved" : d === "reject" ? "rejected" : "needs_info"; k.reviewed_at = now(); k.review_note = note || null;
    if (myKyc.request?.id === k.id) myKyc = { kyc_status: d === "approve" ? "verified" : d === "reject" ? "rejected" : "pending", request: { ...myKyc.request, status: k.status, review_note: k.review_note } };
    return json(200, { id: k.id, status: k.status });
  }
  if (path === "/compliance/cases" && m === "GET") return review ? json(200, cases.filter((c) => !q.get("status") || c.status === q.get("status")).map(({ notes: _n, ...c }): CaseItem => c)) : deny();
  if (path === "/compliance/cases" && m === "POST") {
    if (!review) return deny();
    const c: CaseDetail = { id: ++caseSeq, user_id: (body?.user_id as number) ?? null, email: null, kind: body?.kind as CaseDetail["kind"], severity: body?.severity as CaseDetail["severity"], status: "open", summary: String(body?.summary ?? ""), resolution: null, assigned_to: null, created_at: now(), closed_at: null, notes: [] };
    cases.push(c); return json(201, { id: c.id, status: "open" });
  }
  if ((r = /^\/compliance\/cases\/(\d+)$/.exec(path)) && (m === "GET" || m === "PATCH")) {
    if (!review) return deny();
    const c = cases.find((i) => i.id === +r![1]!); if (!c) return prob(404, "Không có vụ việc", "not_found");
    if (m === "GET") return json(200, c);
    if (body?.status && body.status !== c.status) {
      if (!CASE_MOVES[c.status]!.includes(String(body.status))) return prob(409, "Không chuyển được trạng thái", "invalid_transition");
      if (body.status === "closed" && !String(body.resolution ?? "").trim()) return prob(422, "Đóng vụ việc cần kết luận", "validation_error");
      c.status = body.status as CaseDetail["status"]; c.resolution = String(body.resolution ?? "") || null; c.closed_at = c.status === "closed" ? now() : null;
    }
    if (body?.assign_me) c.assigned_to = me;
    return json(200, { id: c.id });
  }
  if ((r = /^\/compliance\/cases\/(\d+)\/notes$/.exec(path)) && m === "POST") {
    if (!review) return deny();
    const c = cases.find((i) => i.id === +r![1]!); if (!c) return prob(404, "Không có vụ việc", "not_found");
    c.notes.push({ id: msgSeq++, author_user_id: me, author_name: name, body: String(body?.body ?? ""), created_at: now() }); return json(201, { id: msgSeq });
  }
  if (path === "/support/kb" && m === "GET") return json(200, kb);
  if (path === "/support/tickets" && m === "POST") {
    if (!client) return deny();
    const t = { id: tkSeq++, owner: me, user_id: me, subject: String(body?.subject ?? ""), category: body?.category as Ticket["category"], priority: "normal" as const, status: "open" as const, assigned_to: null, sla: "ok" as const, sla_due_at: new Date(Date.now() + SLA_H.normal * 3_600_000).toISOString(), first_response_at: null, created_at: now(), updated_at: now(), email: "client@demo.vn", assignee_name: null, messages: [msg(me, name, "client", String(body?.body ?? ""))] };
    tickets.push(t); return json(201, { id: t.id, status: "open" });
  }
  if (path === "/support/tickets/mine" && m === "GET") return client ? json(200, tickets.filter((t) => t.owner === me).map((t) => view(t, false)).reverse()) : deny();
  if ((r = /^\/support\/tickets\/mine\/(\d+)(\/messages)?$/.exec(path))) {
    if (!client) return deny();
    const t = tickets.find((i) => i.id === +r![1]! && i.owner === me); if (!t) return prob(404, "Không có phiếu", "not_found");
    if (!r[2] && m === "GET") return json(200, view(t, false));
    if (r[2] && m === "POST") {
      if (t.status === "closed") return prob(409, "Phiếu đã đóng", "ticket_closed");
      t.messages.push(msg(me, name, "client", String(body?.body ?? ""))); if (t.status !== "open") t.status = "open"; return json(201, { id: t.id });
    }
  }
  if (!staff) return deny();
  if (path === "/support/tickets" && m === "GET") return json(200, tickets.filter((t) => (!q.get("status") || t.status === q.get("status")) && (q.get("assigned") !== "me" || t.assigned_to === me) && (q.get("assigned") !== "none" || t.assigned_to === null)).map((t) => view(t, true)));
  if ((r = /^\/support\/tickets\/(\d+)(\/messages|\/assignee)?$/.exec(path))) {
    const t = tickets.find((i) => i.id === +r![1]!); if (!t) return prob(404, "Không có phiếu", "not_found");
    if (!r[2] && m === "GET") return json(200, view(t, true));
    if (r[2] === "/messages" && m === "POST") {
      if (t.status === "closed") return prob(409, "Phiếu đã đóng", "ticket_closed");
      const internal = body?.internal === true; t.messages.push(msg(me, name, role, String(body?.body ?? ""), internal));
      if (!internal) { t.first_response_at ??= now(); if (t.status === "open") t.status = "pending"; t.assigned_to ??= me; t.assignee_name ??= name; }
      return json(201, { id: t.id });
    }
    if (r[2] === "/assignee" && m === "PUT") { if (body?.user_id !== me && !review) return prob(403, "Chỉ người có quyền giao phiếu mới giao cho người khác", "forbidden_role"); t.assigned_to = (body?.user_id as number | null) ?? null; t.assignee_name = t.assigned_to ? name : null; return json(200, { id: t.id, assigned_to: t.assigned_to }); }
    if (!r[2] && m === "PATCH") {
      if (body?.status && body.status !== t.status) { if (!MOVES[t.status]!.includes(String(body.status))) return prob(409, "Không chuyển được trạng thái", "invalid_transition"); t.status = body.status as Ticket["status"]; }
      if (body?.priority) { t.priority = body.priority as Ticket["priority"]; t.sla_due_at = new Date(Date.parse(t.created_at) + SLA_H[t.priority] * 3_600_000).toISOString(); }
      return json(200, { id: t.id });
    }
  }
  return null;
}
