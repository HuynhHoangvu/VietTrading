import type { OrgBranch, OrgHistory, OrgMember, OrgStatus, OrgTree } from "@/lib/api/org";
import type { S } from "./data";

/** Dữ liệu giả cho /org/* (Pha 2), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Bắt chước services/api/org:
 *  xem cần org.view (admin, manager), sửa cần org.manage (admin), không tự điều chuyển mình, chặn vòng lặp quan hệ báo cáo,
 *  đóng đơn vị phải trống, điều chuyển đóng dòng lịch sử cũ và mở dòng mới. */
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;
interface Unit { id: number; code: string; name: string; status: OrgStatus; parent: number | null }
interface Staff { user_id: number; full_name: string; email: string; role: string; status: string; branch_id: number; department_id: number | null; team_id: number | null; job_title: string | null; manager: number | null }

const branches: Unit[] = [{ id: 1, code: "HQ", name: "Trụ sở chính", status: "active", parent: null }];
const depts: Unit[] = [{ id: 1, code: "SALES", name: "Phòng kinh doanh", status: "active", parent: 1 }, { id: 2, code: "OPS", name: "Phòng vận hành", status: "active", parent: 1 }];
const teams: Unit[] = [{ id: 1, code: "TEAM-A", name: "Nhóm A", status: "active", parent: 1 }];
const staff: Staff[] = [
  { user_id: 1, full_name: "Nguyễn Quản Trị", email: "admin@demo.vn", role: "admin", status: "active", branch_id: 1, department_id: null, team_id: null, job_title: "Quản trị hệ thống", manager: null },
  { user_id: 2, full_name: "Trần Quản Lý", email: "manager@demo.vn", role: "manager", status: "active", branch_id: 1, department_id: 2, team_id: null, job_title: "Trưởng phòng vận hành", manager: 1 },
  { user_id: 5, full_name: "Võ Chăm Sóc", email: "support@demo.vn", role: "support", status: "active", branch_id: 1, department_id: 1, team_id: 1, job_title: "Chăm sóc khách hàng", manager: 2 },
  { user_id: 6, full_name: "Đặng Rủi Ro", email: "risk@demo.vn", role: "risk", status: "active", branch_id: 1, department_id: 2, team_id: null, job_title: "Chuyên viên rủi ro", manager: 2 },
  { user_id: 30, full_name: "Tô Hỗ Trợ", email: "support2@demo.vn", role: "support", status: "locked", branch_id: 1, department_id: 1, team_id: 1, job_title: null, manager: 5 },
];
const unplaced = [{ user_id: 31, full_name: "Phan Mới Vào", email: "newhire@demo.vn", role: "support", status: "active" }];
const history: Record<number, OrgHistory> = {};
const at = () => new Date().toISOString();
let seq = 100, inited = false;
const open = (s: Staff): OrgHistory["placements"][number] => ({ id: ++seq, branch_id: s.branch_id, department_id: s.department_id, team_id: s.team_id, job_title: s.job_title, effective_from: "2026-11-01T03:00:00Z", effective_to: null, changed_by: 1, reason: null });
const init = () => {
  if (inited) return; inited = true;
  for (const s of staff) history[s.user_id] = { user_id: s.user_id, placements: [open(s)], reporting_lines: s.manager ? [{ id: ++seq, manager_user_id: s.manager, effective_from: "2026-11-01T03:00:00Z", effective_to: null, changed_by: 1 }] : [] };
};

const mem = (s: Staff): OrgMember => ({ user_id: s.user_id, full_name: s.full_name, email: s.email, role: s.role, status: s.status, job_title: s.job_title, manager_user_id: s.manager });
function tree(): OrgTree {
  const out: OrgBranch[] = branches.map((b) => ({
    id: b.id, code: b.code, name: b.name, status: b.status,
    members: staff.filter((s) => s.branch_id === b.id && s.department_id === null).map(mem),
    departments: depts.filter((d) => d.parent === b.id).map((d) => ({
      id: d.id, branch_id: b.id, code: d.code, name: d.name, status: d.status,
      members: staff.filter((s) => s.department_id === d.id && s.team_id === null).map(mem),
      teams: teams.filter((t) => t.parent === d.id).map((t) => ({ id: t.id, department_id: d.id, code: t.code, name: t.name, status: t.status, members: staff.filter((s) => s.team_id === t.id).map(mem) })),
    })),
  }));
  return { organization: { id: 1, code: "VIETTRADING", name: "VietTrading" }, branches: out, unplaced: unplaced.map((u) => ({ ...u })) };
}

export function handleOrg(path: string, m: string, body: Record<string, unknown> | null, x: { role: string; me: number; json: Res; prob: Prob }): Response | null {
  if (!path.startsWith("/org/")) return null;
  init();
  const { role, me, json, prob } = x;
  if (role !== "admin" && role !== "manager") return prob(403, "Không đủ quyền", "forbidden_role");
  if (m !== "GET" && role !== "admin") return prob(403, "Không đủ quyền", "forbidden_role", "Chỉ quản trị mới sửa cây tổ chức.");
  if (path === "/org/tree" && m === "GET") return json(200, tree());

  const text = (k: string) => String(body?.[k] ?? "").trim();
  const create = (list: Unit[], parent: number | null, parentUnit?: Unit) => {
    if (parentUnit && parentUnit.status !== "active") return prob(422, "Đơn vị cha đã đóng", "org_unit_closed");
    const code = text("code").toUpperCase(), name = text("name");
    if (!/^[A-Z0-9_-]{2,32}$/.test(code) || name.length < 2) return prob(422, "Dữ liệu chưa hợp lệ", "validation_error");
    if (list.some((u) => u.parent === parent && u.code === code)) return prob(409, "Mã đã có", "org_code_taken");
    const u: Unit = { id: Math.max(0, ...list.map((l) => l.id)) + 1, code, name, status: "active", parent };
    list.push(u);
    return json(201, { id: u.id, code, name, status: u.status });
  };
  let r: RegExpExecArray | null;
  if (path === "/org/branches" && m === "POST") return create(branches, null);
  if ((r = /^\/org\/branches\/(\d+)\/departments$/.exec(path)) && m === "POST") { const b = branches.find((u) => u.id === +r![1]!); return b ? create(depts, b.id, b) : prob(404, "Không có đơn vị cha", "not_found"); }
  if ((r = /^\/org\/departments\/(\d+)\/teams$/.exec(path)) && m === "POST") { const d = depts.find((u) => u.id === +r![1]!); return d ? create(teams, d.id, d) : prob(404, "Không có đơn vị cha", "not_found"); }

  if ((r = /^\/org\/(branches|departments|teams)\/(\d+)$/.exec(path)) && m === "PATCH") {
    const kind = r[1]!, u = ({ branches, departments: depts, teams }[kind as "branches"])?.find((x) => x.id === +r![2]!);
    if (!u) return prob(404, "Không có đơn vị", "not_found");
    const status = body?.status as OrgStatus | undefined, name = text("name");
    if (status === "closed" && u.status !== "closed") {
      const busy = kind === "branches" ? depts.some((d) => d.parent === u.id && d.status === "active") || staff.some((s) => s.branch_id === u.id)
        : kind === "departments" ? teams.some((t) => t.parent === u.id && t.status === "active") || staff.some((s) => s.department_id === u.id)
          : staff.some((s) => s.team_id === u.id);
      if (busy) return prob(409, "Đơn vị chưa trống", "org_unit_not_empty");
    }
    if (name.length >= 2) u.name = name;
    if (status) u.status = status;
    return json(200, { id: u.id, code: u.code, name: u.name, status: u.status });
  }

  if ((r = /^\/org\/staff\/(\d+)\/history$/.exec(path)) && m === "GET") return history[+r[1]!] ? json(200, history[+r[1]!]) : prob(404, "Nhân viên chưa có trong cây tổ chức", "not_found");

  if ((r = /^\/org\/staff\/(\d+)\/placement$/.exec(path)) && m === "PUT") {
    const uid = +r[1]!;
    if (uid === me) return prob(409, "Không tự điều chuyển", "self_change_forbidden");
    const un = unplaced.findIndex((u) => u.user_id === uid), cur = staff.find((s) => s.user_id === uid);
    if (!cur && un < 0) return prob(404, "Không có nhân viên", "not_found");
    const b = branches.find((u) => u.id === body?.branch_id), d = depts.find((u) => u.id === body?.department_id), t = teams.find((u) => u.id === body?.team_id);
    if (!b || (body?.department_id && !d) || (body?.team_id && !t)) return prob(404, "Không có đơn vị", "not_found");
    if ((d && d.parent !== b.id) || (t && (!d || t.parent !== d.id))) return prob(422, "Đơn vị không khớp", "org_unit_mismatch");
    if ([b, d, t].some((u) => u && u.status !== "active")) return prob(422, "Đơn vị đã đóng", "org_unit_closed");
    const next = { branch_id: b.id, department_id: d?.id ?? null, team_id: t?.id ?? null, job_title: text("job_title") || null };
    if (cur && cur.branch_id === next.branch_id && cur.department_id === next.department_id && cur.team_id === next.team_id && cur.job_title === next.job_title) return json(200, { user_id: uid, ...next, changed: false });
    const h = (history[uid] ??= { user_id: uid, placements: [], reporting_lines: [] });
    for (const p of h.placements) p.effective_to ??= at();
    if (cur) Object.assign(cur, next);
    else { const u = unplaced.splice(un, 1)[0]!; staff.push({ ...u, ...next, manager: null }); }
    h.placements.push({ id: ++seq, ...next, effective_from: at(), effective_to: null, changed_by: me, reason: text("reason") || null });
    return json(200, { user_id: uid, ...next, changed: true });
  }

  if ((r = /^\/org\/staff\/(\d+)\/manager$/.exec(path)) && m === "PUT") {
    const uid = +r[1]!, mgr = (body?.manager_user_id as number | null | undefined) ?? null, cur = staff.find((s) => s.user_id === uid);
    if (uid === me) return prob(409, "Không tự đổi quan hệ báo cáo", "self_change_forbidden");
    if (!cur) return prob(422, "Hãy xếp nhân viên vào đơn vị trước", "org_unit_mismatch");
    if (mgr !== null && !staff.some((s) => s.user_id === mgr)) return prob(422, "Người quản lý chưa được xếp vào đơn vị", "org_unit_mismatch");
    if (cur.manager === mgr) return json(200, { user_id: uid, manager_user_id: mgr, changed: false });
    for (let up = mgr, hops = 0; up !== null && hops < 50; up = staff.find((s) => s.user_id === up)?.manager ?? null, hops++) if (up === uid) return prob(409, "Quan hệ báo cáo tạo vòng lặp", "org_cycle");
    const h = history[uid]!;
    for (const l of h.reporting_lines) l.effective_to ??= at();
    cur.manager = mgr;
    if (mgr !== null) h.reporting_lines.push({ id: ++seq, manager_user_id: mgr, effective_from: at(), effective_to: null, changed_by: me });
    return json(200, { user_id: uid, manager_user_id: mgr, changed: true });
  }
  return null;
}
