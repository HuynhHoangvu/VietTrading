import type { Activity, Board, PCard, PipeOwner, PTask, Stage } from "@/lib/api/pipeline";
import { STAGES } from "@/lib/api/pipeline";
import type { S } from "./data";

/** Dữ liệu giả cho /pipeline/* (Pha 3), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Bắt chước services/api/pipeline:
 *  support xem và sửa card của mình, manager và admin thấy hết và được giao lại, đổi stage theo mọi chiều và ghi hoạt động. */
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;
const NAMES: Record<number, string> = { 1: "Nguyễn Quản Trị", 2: "Trần Quản Lý", 5: "Võ Chăm Sóc" };
const card = (id: number, full_name: string, stage: Stage, owner: number | null, email: string | null, client: number | null = null): PCard =>
  ({ id, full_name, email, phone: null, stage, owner_user_id: owner, owner_name: owner ? NAMES[owner] ?? null : null, source: client ? "signup" : "manual", client_user_id: client, open_tasks: 0, updated_at: new Date(Date.now() - id * 3_600_000).toISOString() });
const cards: PCard[] = [
  card(1, "Phạm Văn An", "new_lead", 5, "an@mau.vn"), card(2, "Lê Thị Bình", "contacted", 5, "binh@mau.vn"), card(3, "Trần Quốc Cường", "interested", 5, null),
  card(4, "Phạm Khách Hàng", "active", 5, "client@demo.vn", 4), card(5, "Phạm Khách Hai", "funded", 2, "client2@demo.test", 7), card(6, "Đỗ Minh Dũng", "registered", 2, "dung@mau.vn", 20),
  card(7, "Hoàng Thu Hà", "verified", null, "ha@mau.vn", 21), card(8, "Vũ Gia Huy", "inactive", 5, "huy@mau.vn", 22), card(9, "Ngô Lan Anh", "new_lead", 2, "lananh@mau.vn"),
];
const acts: Record<number, Activity[]> = {};
let tasks: PTask[] = [{ id: 1, lead_id: 2, lead_name: "Lê Thị Bình", owner_user_id: 5, title: "Gọi lại báo giá phí", due_at: new Date(Date.now() + 86_400_000).toISOString(), done_at: null }];
let seq = 100;
const OWNERS: PipeOwner[] = [{ id: 5, full_name: NAMES[5]!, role: "support" }, { id: 2, full_name: NAMES[2]!, role: "manager" }, { id: 1, full_name: NAMES[1]!, role: "admin" }];

export function handlePipeline(path: string, m: string, body: Record<string, unknown> | null, x: { role: string; me: number; json: Res; prob: Prob }): Response | null {
  if (!path.startsWith("/pipeline/")) return null;
  const { role, me, json, prob } = x;
  const view = ["support", "manager", "admin"].includes(role), assign = role === "manager" || role === "admin", all = assign;
  if (!view) return prob(403, "Không đủ quyền", "forbidden_role");
  const mine = (c: PCard) => all || c.owner_user_id === me;
  const find = (id: number) => cards.find((c) => c.id === id);
  const guard = (c: PCard | undefined) => (!c ? prob(404, "Không có lead", "not_found") : !mine(c) ? prob(403, "Ngoài phạm vi", "forbidden_scope") : null);
  const log = (lead_id: number, kind: Activity["kind"], extra: Partial<Activity> = {}) => (acts[lead_id] ??= []).unshift({ id: ++seq, kind, body: null, from_value: null, to_value: null, created_at: new Date().toISOString(), actor_name: NAMES[me] ?? null, ...extra });
  const refresh = (c: PCard) => { c.open_tasks = tasks.filter((t) => t.lead_id === c.id && !t.done_at).length; c.updated_at = new Date().toISOString(); };
  let r: RegExpExecArray | null;

  if (path === "/pipeline/board" && m === "GET") {
    cards.forEach((c) => { c.open_tasks = tasks.filter((t) => t.lead_id === c.id && !t.done_at).length; });
    const list = cards.filter(mine);
    return json(200, { stages: STAGES.map((stage) => ({ stage, cards: list.filter((c) => c.stage === stage) })), total: list.length } satisfies Board);
  }
  if (path === "/pipeline/owners" && m === "GET") return assign ? json(200, OWNERS) : prob(403, "Không đủ quyền", "forbidden_role");
  if (path === "/pipeline/leads" && m === "POST") {
    const name = String(body?.full_name ?? "").trim(), email = String(body?.email ?? "").trim().toLowerCase() || null;
    if (name.length < 2) return prob(422, "Dữ liệu chưa hợp lệ", "validation_error");
    if (email && cards.some((c) => c.email?.toLowerCase() === email)) return prob(409, "Email đã có trong pipeline", "lead_duplicate");
    const c = card(++seq, name, "new_lead", me, email); c.phone = (body?.phone as string) || null; cards.unshift(c); log(c.id, "assign", { to_value: String(me) });
    return json(201, { id: c.id, stage: c.stage, owner_user_id: me });
  }
  if ((r = /^\/pipeline\/leads\/(\d+)$/.exec(path)) && m === "PATCH") {
    const c = find(+r[1]!), bad = guard(c); if (bad) return bad;
    const stage = body?.stage as Stage | undefined;
    if (stage && stage !== c!.stage) { log(c!.id, "stage_change", { from_value: c!.stage, to_value: stage }); c!.stage = stage; refresh(c!); return json(200, { id: c!.id, stage, changed: true }); }
    return json(200, { id: c!.id, stage: c!.stage, changed: false });
  }
  if ((r = /^\/pipeline\/leads\/(\d+)\/owner$/.exec(path)) && m === "PUT") {
    if (!assign) return prob(403, "Không đủ quyền", "forbidden_role");
    const c = find(+r[1]!), bad = guard(c); if (bad) return bad;
    const to = (body?.owner_user_id as number | null) ?? null;
    if (to !== null && !OWNERS.some((o) => o.id === to)) return prob(422, "Người nhận không hợp lệ", "validation_error");
    if (c!.owner_user_id === to) return json(200, { id: c!.id, owner_user_id: to, changed: false });
    log(c!.id, "assign", { from_value: c!.owner_user_id ? String(c!.owner_user_id) : null, to_value: to ? String(to) : null, body: (body?.reason as string) ?? null });
    c!.owner_user_id = to; c!.owner_name = to ? NAMES[to] ?? null : null; refresh(c!);
    return json(200, { id: c!.id, owner_user_id: to, changed: true });
  }
  if ((r = /^\/pipeline\/leads\/(\d+)\/activities$/.exec(path))) {
    const c = find(+r[1]!), bad = guard(c); if (bad) return bad;
    if (m === "GET") return json(200, acts[c!.id] ?? []);
    if (m === "POST") { log(c!.id, (body?.kind as Activity["kind"]) ?? "note", { body: String(body?.body ?? "") }); return json(201, { id: seq }); }
  }
  if (path === "/pipeline/tasks" && m === "GET") return json(200, tasks.filter((t) => !t.done_at && (all || t.owner_user_id === me)));
  if (path === "/pipeline/tasks" && m === "POST") {
    const c = find(Number(body?.lead_id)), bad = guard(c); if (bad) return bad;
    tasks = [...tasks, { id: ++seq, lead_id: c!.id, lead_name: c!.full_name, owner_user_id: c!.owner_user_id ?? me, title: String(body?.title ?? ""), due_at: (body?.due_at as string) ?? null, done_at: null }];
    return json(201, { id: seq });
  }
  if ((r = /^\/pipeline\/tasks\/(\d+)$/.exec(path)) && m === "PATCH") {
    const t = tasks.find((x) => x.id === +r![1]!); if (!t) return prob(404, "Không có việc", "not_found");
    if (!all && t.owner_user_id !== me) return prob(403, "Ngoài phạm vi", "forbidden_scope");
    t.done_at = body?.done ? new Date().toISOString() : null;
    return json(200, { id: t.id, done: !!body?.done });
  }
  return null;
}
