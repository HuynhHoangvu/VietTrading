import type { OutboxDetail, OutboxEvent, OutboxStats } from "@/lib/api/outbox";
import type { S } from "./data";

/** Dữ liệu giả cho /outbox/* và /me/access (Pha 8), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Bắt chước services/api/outbox:
 *  sự kiện dead chạy lại được, đã done thì không, worker xử lý hết sự kiện đang chờ. */
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const ev = (id: number, event_type: string, status: OutboxEvent["status"], attempts: number, last_error: string | null, m: number): OutboxEvent => ({
  id, event_type, aggregate_type: "trade", aggregate_id: 100 + id, status, attempts, max_attempts: 5, next_attempt_at: ago(m - 1), last_error, correlation_id: `mock-corr-${String(id).padStart(4, "0")}`, created_at: ago(m), processed_at: status === "done" ? ago(m - 1) : null,
});
const events: OutboxEvent[] = [
  ev(1, "trade.closed", "done", 0, null, 90), ev(2, "funding.completed", "done", 0, null, 60),
  ev(3, "trade.closed", "dead", 5, "commission.accrue: LookupError: trade 103 không tồn tại hoặc khách không có hồ sơ", 45), ev(4, "trade.closed", "pending", 1, "crm.sync: OperationalError: lock wait timeout", 5),
];

export function handleOutbox(path: string, m: string, x: { role: string; json: Res; prob: Prob }): Response | null {
  const { role, json, prob } = x;
  if (path === "/me/access" && m === "GET") return json(200, { primary_role: role, roles: [role], permissions: [] });
  if (!path.startsWith("/outbox/")) return null;
  if (role !== "admin" && role !== "manager") return prob(403, "Không đủ quyền", "forbidden_role");
  let r: RegExpExecArray | null;
  if (path === "/outbox/stats" && m === "GET") {
    const c = (s: OutboxEvent["status"]) => events.filter((e) => e.status === s).length;
    const out: OutboxStats = { pending: c("pending"), done: c("done"), dead: c("dead"), retrying: events.filter((e) => e.status === "pending" && e.attempts > 0).length, oldest_pending_seconds: events.some((e) => e.status === "pending") ? 300 : null };
    return json(200, out);
  }
  if (path === "/outbox/events" && m === "GET") return json(200, [...events].reverse());
  if ((r = /^\/outbox\/events\/(\d+)$/.exec(path)) && m === "GET") {
    const e = events.find((i) => i.id === +r![1]!); if (!e) return prob(404, "Không có sự kiện", "not_found");
    const d: OutboxDetail = { ...e, payload: { trade_id: e.aggregate_id }, consumers_done: e.status === "done" ? ["commission.accrue", "crm.sync"] : [], audit: [{ id: e.id, action: "trade.close", entity_type: "position", entity_id: String(e.aggregate_id), actor_user_id: 4, created_at: e.created_at }] };
    return json(200, d);
  }
  if (role !== "admin") return prob(403, "Không đủ quyền", "forbidden_role");
  if ((r = /^\/outbox\/events\/(\d+)\/retry$/.exec(path)) && m === "POST") {
    const e = events.find((i) => i.id === +r![1]!); if (!e) return prob(404, "Không có sự kiện", "not_found");
    if (e.status === "done") return prob(409, "Chỉ chạy lại được sự kiện đang chờ hoặc đã dead", "event_not_retryable");
    Object.assign(e, { status: "pending", attempts: 0 });
    return json(200, { id: e.id, status: "pending" });
  }
  if (path === "/outbox/run" && m === "POST") {
    const due = events.filter((e) => e.status === "pending");
    due.forEach((e) => Object.assign(e, { status: "done", last_error: null, processed_at: new Date().toISOString() }));
    return json(200, { done: due.length, pending: 0, dead: 0, tree_changes: 0 });
  }
  return null;
}
