import { Decimal } from "decimal.js";
import type { S } from "./data";

/** Dữ liệu giả cho khu nhân viên (CRM), chỉ dùng khi NEXT_PUBLIC_API_MOCK=1. Quy tắc bắt chước backend (services/api/crm):
 *  phạm vi theo cây IB, không tự duyệt, yêu cầu đã xử lý trả 409, từ chối phải có lý do, báo cáo chỉ tính yêu cầu đã ghi sổ. */
type Role = "client" | "ib" | "support" | "risk" | "manager" | "admin";
type Res = (status: number, body: unknown) => Response;
type Prob = (status: number, title: string, code: string, detail?: string, errors?: S["Problem"]["errors"]) => Response;

const IB: S["IbNode"][] = [
  { user_id: 3, parent_user_id: null, full_name: "Lê Minh Đại Lý", depth: 0, rebate_per_lot: "8.00", referral_code: "DEMO2K7P" },
  { user_id: 8, parent_user_id: 3, full_name: "Hoàng Văn Nhánh", depth: 1, rebate_per_lot: "5.00", referral_code: "NHANH8QX" },
  { user_id: 9, parent_user_id: 3, full_name: "Bùi Thị Thu", depth: 1, rebate_per_lot: "4.50", referral_code: "THU9MKWA" },
  { user_id: 12, parent_user_id: 8, full_name: "Ngô Quốc Cường", depth: 2, rebate_per_lot: "2.00", referral_code: "CUONG12Z" },
  { user_id: 13, parent_user_id: null, full_name: "Đỗ Hải Âu", depth: 0, rebate_per_lot: "6.00", referral_code: "HAIAU13T" },
];
const C = (id: number, full_name: string, email: string, ib: number | null, kyc: S["Customer"]["kyc_status"], risk: S["Customer"]["risk_level"], phone?: string, assigned: number | null = null): S["Customer"] =>
  ({ id, full_name, email, ib_user_id: ib, assigned_to: assigned, kyc_status: kyc, risk_level: risk, phone: phone ?? null });
let customers: S["Customer"][] = [];
let crmFunding: S["FundingRequest"][] = [];
const isoDay = (offsetDays: number, hour: number) => { const d = new Date(); d.setUTCHours(hour, 15 * (offsetDays % 4), 0, 0); d.setUTCDate(d.getUTCDate() - offsetDays); return d.toISOString(); };
const staffUsers: S["StaffUser"][] = [
  { id: 1, email: "admin@demo.vn", full_name: "Nguyễn Quản Trị", role: "admin", status: "active", created_at: "2026-11-01T03:00:00Z" },
  { id: 2, email: "manager@demo.vn", full_name: "Trần Quản Lý", role: "manager", status: "active", created_at: "2026-11-01T03:05:00Z" },
  { id: 3, email: "ib@demo.vn", full_name: "Lê Minh Đại Lý", role: "ib", status: "active", created_at: "2026-11-02T03:00:00Z" },
  { id: 5, email: "support@demo.vn", full_name: "Võ Chăm Sóc", role: "support", status: "active", created_at: "2026-11-03T03:00:00Z" },
  { id: 6, email: "risk@demo.vn", full_name: "Đặng Rủi Ro", role: "risk", status: "active", created_at: "2026-11-03T03:10:00Z" },
  { id: 30, email: "support2@demo.vn", full_name: "Tô Hỗ Trợ", role: "support", status: "locked", created_at: "2026-12-01T03:00:00Z" },
];
const auditRows: S["AuditEntry"][] = [
  { id: 1, actor_user_id: 2, actor_name: "Trần Quản Lý", action: "funding.approve", entity_type: "funding_request", entity_id: "9001", ip: "203.0.113.10", detail: { amount: "5000.00", kind: "deposit" }, created_at: isoDay(2, 9) },
  { id: 2, actor_user_id: 1, actor_name: "Nguyễn Quản Trị", action: "staff.create", entity_type: "user", entity_id: "30", ip: "203.0.113.11", detail: { role: "support" }, created_at: isoDay(3, 8) },
  { id: 3, actor_user_id: 6, actor_name: "Đặng Rủi Ro", action: "risk.freeze", entity_type: "trading_account", entity_id: "1022", ip: "203.0.113.12", detail: { reason: "Giao dịch bất thường" }, created_at: isoDay(1, 10) },
  { id: 4, actor_user_id: null, actor_name: null, action: "auth.login_failed", entity_type: "user", entity_id: "0", ip: "198.51.100.7", detail: null, created_at: isoDay(1, 4) },
  { id: 5, actor_user_id: 2, actor_name: "Trần Quản Lý", action: "customer.assign", entity_type: "user", entity_id: "20", ip: "203.0.113.10", detail: { from: null, to: 5 }, created_at: isoDay(4, 7) },
];
const audit = (action: string, entity_type: string, id: number, by: number) => auditRows.push({ id: auditRows.length + 1, actor_user_id: by, actor_name: staffUsers.find((u) => u.id === by)?.full_name ?? null, action, entity_type, entity_id: String(id), ip: "127.0.0.1", detail: null, created_at: new Date().toISOString() });
const riskAcc = (account_id: number, user_id: number, full_name: string, equity: string, margin_used: string, level: string, positions: number): S["RiskAccount"] =>
  ({ account_id, user_id, full_name, currency: "USD", status: Number(level) <= 100 ? "margin_call" : "active", balance: equity, unrealized_pnl: "0.00", equity, margin_used, free_margin: "0.00", margin_level: level, margin_call_level: "100", stop_out_level: "50", prices_complete: true, open_positions: positions });
const riskAccounts: S["RiskAccount"][] = [riskAcc(1022, 22, "Lý Mỹ Linh", "2400.00", "2300.00", "104.3", 3), riskAcc(1020, 20, "Trịnh Thanh Hà", "5200.00", "1500.00", "346.7", 1), riskAcc(1026, 26, "Đinh Công Sơn", "8100.00", "3200.00", "253.1", 2), riskAcc(1021, 21, "Vũ Đức Anh", "900.00", "1800.00", "50.0", 2)];
let txSeq = 50000, idSeq = 90000, inited = false;

function init() {
  inited = true;
  customers = [
    C(4, "Phạm Khách Hàng", "client@demo.vn", 3, "verified", "low", "0901 234 567"),
    C(7, "Phạm Khách Hai", "client2@demo.test", 3, "verified", "medium"),
    C(20, "Trịnh Thanh Hà", "ha.trinh@demo.vn", 8, "verified", "low", "0912 000 120", 5),
    C(21, "Vũ Đức Anh", "anh.vu@demo.vn", 8, "pending", "medium"),
    C(22, "Lý Mỹ Linh", "linh.ly@demo.vn", 9, "verified", "high", "0938 555 222", 5),
    C(23, "Phan Quốc Bảo", "bao.phan@demo.vn", 9, "none", "medium"),
    C(24, "Mai Thị Lan", "lan.mai@demo.vn", 12, "verified", "low"),
    C(25, "Châu Gia Huy", "huy.chau@demo.vn", 12, "rejected", "high"),
    C(26, "Đinh Công Sơn", "son.dinh@demo.vn", 13, "verified", "medium", "0977 100 200"),
    C(27, "Tạ Ngọc Ánh", "anh.ta@demo.vn", null, "verified", "low"),
    C(28, "Kiều Văn Tâm", "tam.kieu@demo.vn", null, "pending", "medium"),
  ];
  const name = (u: number) => customers.find((c) => c.id === u)!.full_name;
  const done = (u: number, kind: "deposit" | "withdrawal", amount: string, day: number, by = 2): S["FundingRequest"] =>
    ({ id: ++idSeq, user_id: u, user_name: name(u), account_id: 1000 + u, kind, amount, currency: "USD", status: "completed", requested_at: isoDay(day, 2 + (u % 7)), decided_by: by, decided_by_name: by === 1 ? "Nguyễn Quản Trị" : "Trần Quản Lý", decided_at: isoDay(day, 4 + (u % 7)), reject_reason: null, ledger_transaction_id: ++txSeq });
  const wait = (u: number, kind: "deposit" | "withdrawal", amount: string, hoursAgo: number): S["FundingRequest"] =>
    ({ id: ++idSeq, user_id: u, user_name: name(u), account_id: 1000 + u, kind, amount, currency: "USD", status: "pending", requested_at: new Date(Date.now() - hoursAgo * 3600_000).toISOString(), decided_by: null, decided_by_name: null, decided_at: null, reject_reason: null, ledger_transaction_id: null });
  crmFunding = [
    done(20, "deposit", "5000.00", 18), done(22, "deposit", "12000.00", 16), done(24, "deposit", "3000.00", 15, 1), done(26, "deposit", "8000.00", 13),
    done(20, "withdrawal", "1200.00", 11), done(27, "deposit", "2500.00", 10), done(21, "deposit", "1500.00", 8), done(22, "withdrawal", "4000.00", 7, 1),
    done(25, "deposit", "700.00", 6), done(26, "withdrawal", "2000.00", 5), done(23, "deposit", "4200.00", 4), done(24, "withdrawal", "500.00", 3),
    done(27, "withdrawal", "300.00", 2), done(20, "deposit", "2000.00", 1),
    { ...done(28, "deposit", "900.00", 9), status: "rejected" as const, ledger_transaction_id: null, reject_reason: "Chứng từ chuyển khoản không khớp tên chủ tài khoản" },
    wait(21, "withdrawal", "800.00", 3), wait(22, "deposit", "15000.00", 2), wait(26, "deposit", "2500.00", 1.5), wait(23, "withdrawal", "350.00", 0.5),
  ].filter((f) => new Date(f.requested_at).getTime() <= Date.now());
  // chỉ giữ dữ liệu trong khoảng thời gian đã qua; ngày đầu tháng có thể ít dòng, đó là đúng
}

/** Tên IB đã che theo mã giới thiệu (endpoint công khai, không cần đăng nhập). */
export const referralName = (code: string): string | null => {
  const n = IB.find((v) => v.referral_code === code.toUpperCase());
  return n ? n.full_name.split(" ").map((w) => w[0] + "*".repeat(w.length - 1)).join(" ") : null;
};

const branch = (root: number): Set<number> => {
  const out = new Set([root]);
  for (let grew = true; grew;) { grew = false; for (const n of IB) if (n.parent_user_id != null && out.has(n.parent_user_id) && !out.has(n.user_id)) { out.add(n.user_id); grew = true; } }
  return out;
};
/** Khách nhìn thấy được: IB chỉ thấy khách của nhánh mình; support chỉ thấy khách được phân công; admin, manager, risk thấy hết. */
function visibleCustomers(role: Role, me: number): S["Customer"][] {
  if (role === "support") return customers.filter((c) => c.assigned_to === me);
  if (role === "ib") { const b = branch(me); return customers.filter((c) => c.ib_user_id != null && b.has(c.ib_user_id)); }
  return customers;
}
const day = (iso: string) => iso.slice(0, 10);
const D = (v: Decimal.Value) => new Decimal(v);

export interface CrmCtx { role: Role; me: number; json: Res; prob: Prob; page: <T>(all: T[], q: URLSearchParams) => unknown; clientFunding: () => S["FundingRequest"][]; onClientDecision: (fr: S["FundingRequest"]) => void }

/** Trả Response cho các endpoint CRM; null nếu không phải endpoint của module này. */
export function handleCrm(path: string, m: string, q: URLSearchParams, body: Record<string, unknown> | null, x: CrmCtx): Response | null {
  if (!inited) init();
  const { role, me, json, prob } = x;
  const staff = role !== "client";
  const visible = staff ? visibleCustomers(role, me) : [];
  const visIds = new Set(visible.map((c) => c.id));
  const allFunding = () => [...crmFunding, ...x.clientFunding().filter((f) => !crmFunding.some((c) => c.id === f.id))];

  if (path === "/ib/tree" && m === "GET") {
    if (!staff) return json(200, []);
    const scopeIds = role === "ib" ? branch(me) : new Set(IB.map((n) => n.user_id));
    const base = role === "ib" ? IB.find((n) => n.user_id === me)?.depth ?? 0 : 0;
    return json(200, IB.filter((n) => scopeIds.has(n.user_id)).map((n) => ({ ...n, depth: n.depth - base, client_count: customers.filter((c) => c.ib_user_id === n.user_id).length })));
  }
  if (path === "/ib/commissions" && m === "GET") {
    if (role !== "ib") return json(200, x.page([], q));
    const items: S["Commission"][] = [[0.5, 1], [1.2, 3], [0.3, 4], [2, 6], [0.8, 8], [1.5, 10], [0.2, 12]].map(([lots, d], k) => ({
      id: 300 + k, trade_id: 7000 + k * 3, lots: D(lots!).toFixed(2), rate: "8.00", amount: D(lots!).mul(8).toFixed(2), status: d! > 6 ? "paid" : "accrued", created_at: isoDay(d!, 9),
    }));
    return json(200, x.page(items.filter((c) => new Date(c.created_at).getTime() <= Date.now()), q));
  }
  if (path === "/customers" && m === "GET") {
    if (!staff) return prob(403, "Không có quyền", "forbidden_role");
    let l = visible.slice();
    const ib = Number(q.get("ib_user_id"));
    if (ib) { if (role === "ib" && !branch(me).has(ib)) return prob(403, "Ngoài phạm vi", "forbidden_scope", "ib_user_id nằm ngoài phạm vi của bạn."); const b = branch(ib); l = l.filter((c) => c.ib_user_id != null && b.has(c.ib_user_id)); }
    const s = (q.get("q") ?? "").trim().toLowerCase();
    if (s) l = l.filter((c) => c.full_name.toLowerCase().includes(s) || c.email.toLowerCase().includes(s));
    return json(200, x.page(l.sort((a, b) => b.id - a.id), q));
  }
  if (path === "/customers" && m === "POST") {
    if (!["admin", "manager", "ib"].includes(role)) return prob(403, "Không có quyền", "forbidden_role");
    const email = String(body?.email ?? "").trim().toLowerCase(), full_name = String(body?.full_name ?? "").trim();
    const errors = [!/^\S+@\S+\.\S+$/.test(email) && { field: "email", message: "Email chưa đúng định dạng" }, full_name.length < 2 && { field: "full_name", message: "Nhập họ tên" }, String(body?.password ?? "").length < 10 && { field: "password", message: "Mật khẩu ít nhất 10 ký tự" }].filter(Boolean) as S["Problem"]["errors"];
    if (errors?.length) return prob(422, "Dữ liệu chưa hợp lệ", "validation_error", undefined, errors);
    if (customers.some((c) => c.email === email)) return prob(409, "Email đã tồn tại", "email_exists");
    const ib = role === "ib" ? me : body?.ib_user_id ? Number(body.ib_user_id) : null;
    const c = C(Math.max(...customers.map((v) => v.id)) + 1, full_name, email, ib, "none", "medium", body?.phone ? String(body.phone) : undefined);
    customers.push(c); return json(201, c);
  }
  const cm = /^\/customers\/(\d+)$/.exec(path);
  if (cm && m === "GET") {
    const id = Number(cm[1]), c = visible.find((v) => v.id === id);
    if (!c) return prob(404, "Không tìm thấy khách hàng", "not_found");
    const mine = allFunding().filter((f) => f.user_id === id);
    const sum = (k: "deposit" | "withdrawal") => mine.filter((f) => f.kind === k && f.status === "completed").reduce((a, f) => a.plus(f.amount), D(0)).toFixed(2);
    const detail: S["CustomerDetail"] = {
      ...c, ib_name: IB.find((n) => n.user_id === c.ib_user_id)?.full_name ?? null, created_at: isoDay(40 - (id % 20), 3), note: c.risk_level === "high" ? "Giao dịch đòn bẩy cao, theo dõi ký quỹ." : null,
      accounts: id === 4 ? [{ id: 1004, currency: "USD", leverage: 100, status: "active" }] : id === 7 ? [{ id: 1004, currency: "USD", leverage: 100, status: "active" }, { id: 2007, currency: "USD", leverage: 100, status: "active", mode: "live" } as S["TradingAccount"]] : [{ id: 1000 + id, currency: "USD", leverage: 100, status: "active" }],
      funding_summary: { pending_count: mine.filter((f) => f.status === "pending").length, total_deposit: sum("deposit"), total_withdrawal: sum("withdrawal") },
    };
    return json(200, detail);
  }
  if (path === "/funding-requests" && m === "GET" && staff) {
    let l = allFunding().filter((f) => visIds.has(f.user_id));
    const st = q.get("status"), kind = q.get("kind"), uid = Number(q.get("user_id")), ib = Number(q.get("ib_user_id")), from = q.get("from"), to = q.get("to");
    if (uid && !visIds.has(uid)) return prob(403, "Ngoài phạm vi", "forbidden_scope", "Bộ lọc nằm ngoài phạm vi của bạn.");
    if (st) l = l.filter((f) => f.status === st);
    if (kind) l = l.filter((f) => f.kind === kind);
    if (uid) l = l.filter((f) => f.user_id === uid);
    if (ib) { const b = branch(ib); l = l.filter((f) => { const c = customers.find((v) => v.id === f.user_id); return c?.ib_user_id != null && b.has(c.ib_user_id); }); }
    if (from) l = l.filter((f) => day(f.requested_at) >= from);
    if (to) l = l.filter((f) => day(f.requested_at) <= to);
    return json(200, x.page(l.sort((a, b) => b.requested_at.localeCompare(a.requested_at)), q));
  }
  const dm = /^\/funding-requests\/(\d+)\/decision$/.exec(path);
  if (dm && m === "POST") {
    const fr = allFunding().find((f) => f.id === Number(dm[1]));
    if (!fr || !visIds.has(fr.user_id)) return prob(404, "Không tìm thấy yêu cầu", "not_found");
    const isRisk = role === "risk", large = D(fr.amount).gt(10000);
    if (!["manager", "admin"].includes(role) && !(isRisk && !large)) return prob(403, "Không có quyền", "forbidden_role", isRisk ? "Khoản trên ngưỡng cần quản lý duyệt (bốn mắt)." : undefined);
    if (fr.user_id === me) return prob(403, "Không tự duyệt", "self_approval_forbidden");
    if (fr.status !== "pending") return prob(409, "Trạng thái không cho phép", "invalid_transition", `Yêu cầu đang ở trạng thái ${fr.status}.`);
    const decision = body?.decision, reason = String(body?.reason ?? "").trim();
    if (decision === "reject" && reason.length < 3) return prob(422, "Thiếu lý do", "validation_error", undefined, [{ field: "reason", message: "Bắt buộc khi từ chối" }]);
    Object.assign(fr, { decided_by: me, decided_by_name: role === "admin" ? "Nguyễn Quản Trị" : role === "manager" ? "Trần Quản Lý" : "Đặng Rủi Ro", decided_at: new Date().toISOString() },
      decision === "approve" ? { status: "completed", ledger_transaction_id: ++txSeq } : { status: "rejected", reject_reason: reason });
    x.onClientDecision(fr);
    return json(200, fr);
  }
  if (path === "/reports/trading-summary" && m === "GET") {
    if (!staff) return prob(403, "Không có quyền", "forbidden_role");
    const from = q.get("from") ?? "", to = q.get("to") ?? "";
    if (!from || !to || from > to) return prob(422, "Kỳ không hợp lệ", "validation_error", "from phải <= to.");
    const rows = [{ date: from, trades: 4, lots: "3.00000000", fees: "9.00000000", closed: 2, realized_pnl: "110.00000000", commissions: "2.00000000" }];
    return json(200, { from, to, rows, top_symbols: [{ symbol: "XAU-USD", lots: "3.00000000", fees: "9.00000000", trades: 4 }],
      pnl_distribution: { labels: ["< -1000", "-1000 đến -500", "-500 đến -100", "-100 đến 0", "0 đến 100", "100 đến 500", "500 đến 1000", ">= 1000"], counts: [0, 0, 0, 1, 0, 1, 0, 0] },
      totals: { trades: 4, lots: "3.00000000", fees: "9.00000000", closed: 2, realized_pnl: "110.00000000", commissions: "2.00000000" } });
  }
  if (path === "/report-runs" && m === "GET") {
    if (!["admin", "manager", "risk"].includes(role)) return prob(403, "Không có quyền", "forbidden_role");
    return json(200, { page: 1, page_size: 8, total: 1, items: [{ id: 1, kind: "daily", period_from: "2026-12-21", period_to: "2026-12-21", created_at: "2026-12-22T00:05:00Z" }] });
  }
  if (path === "/reports/funding-summary" && m === "GET") {
    if (!staff) return prob(403, "Không có quyền", "forbidden_role");
    const from = q.get("from") ?? "", to = q.get("to") ?? "", by = q.get("group_by") === "day" ? "day" : "ib";
    if (!from || !to || from > to) return prob(422, "Kỳ không hợp lệ", "validation_error", "from phải <= to.");
    const booked = allFunding().filter((f) => visIds.has(f.user_id) && f.status === "completed" && f.ledger_transaction_id && day(f.requested_at) >= from && day(f.requested_at) <= to);
    const row = (key: string, label: string, l: S["FundingRequest"][]) => {
      const dep = l.filter((f) => f.kind === "deposit").reduce((a, f) => a.plus(f.amount), D(0)), wd = l.filter((f) => f.kind === "withdrawal").reduce((a, f) => a.plus(f.amount), D(0));
      return { key, label, deposit_total: dep.toFixed(2), withdrawal_total: wd.toFixed(2), net: dep.minus(wd).toFixed(2), count: l.length };
    };
    const ibOf = (u: number) => customers.find((c) => c.id === u)?.ib_user_id ?? null;
    let rows;
    if (by === "day") rows = [...new Set(booked.map((f) => day(f.requested_at)))].sort().map((d) => row(d, d, booked.filter((f) => day(f.requested_at) === d)));
    else {
      const anchors = role === "ib" ? [me] : IB.filter((n) => n.parent_user_id == null).map((n) => n.user_id);
      rows = anchors.map((a) => { const b = branch(a); return row(String(a), IB.find((n) => n.user_id === a)!.full_name, booked.filter((f) => { const i = ibOf(f.user_id); return i != null && b.has(i); })); });
      if (role !== "ib") { const none = booked.filter((f) => ibOf(f.user_id) == null); if (none.length) rows.push(row("none", "Không thuộc IB", none)); }
    }
    const t = row("total", "Tổng", rows.length ? booked.filter((f) => by === "day" || role !== "ib" || branch(me).has(ibOf(f.user_id) ?? -1)) : []);
    return json(200, { from, to, group_by: by, rows, totals: { deposit_total: t.deposit_total, withdrawal_total: t.withdrawal_total, net: t.net, count: t.count } });
  }
  // ---- phân công, nhân viên, kiểm toán, rủi ro, mã giới thiệu (bắt chước services/api/staff) ----
  const asg = /^\/customers\/(\d+)\/assignment$/.exec(path);
  if (asg && m === "PUT") {
    if (!["admin", "manager"].includes(role)) return prob(403, "Không có quyền", "forbidden_role");
    const c = customers.find((v) => v.id === Number(asg[1]));
    if (!c) return prob(404, "Không tìm thấy khách hàng", "not_found");
    const to = body?.support_user_id == null ? null : Number(body.support_user_id);
    if (to != null && !staffUsers.some((u) => u.id === to && u.role === "support" && u.status === "active")) return prob(422, "Dữ liệu không hợp lệ", "validation_error", "Người nhận phải là nhân viên CRM (support) đang hoạt động.");
    c.assigned_to = to; return json(200, { user_id: c.id, assigned_to: to });
  }
  if (path === "/staff/users" && m === "GET") {
    if (!["admin", "manager"].includes(role)) return prob(403, "Không có quyền", "forbidden_role");
    const r = role === "manager" ? "support" : q.get("role"), s = (q.get("q") ?? "").trim().toLowerCase();
    return json(200, x.page(staffUsers.filter((u) => (!r || u.role === r) && (!s || u.full_name.toLowerCase().includes(s) || u.email.includes(s))), q));
  }
  if (path === "/staff/users" && m === "POST") {
    if (role !== "admin") return prob(403, "Không có quyền", "forbidden_role");
    const email = String(body?.email ?? "").trim().toLowerCase();
    if (staffUsers.some((u) => u.email === email)) return prob(409, "Email đã tồn tại", "email_exists");
    if (String(body?.password ?? "").length < 10) return prob(422, "Dữ liệu không hợp lệ", "validation_error", undefined, [{ field: "password", message: "Mật khẩu ít nhất 10 ký tự" }]);
    const u: S["StaffUser"] = { id: ++idSeq, email, full_name: String(body?.full_name ?? ""), role: body?.role as S["StaffUser"]["role"], status: "active", created_at: new Date().toISOString() };
    staffUsers.push(u); audit("staff.create", "user", u.id, me); return json(201, u);
  }
  const su = /^\/staff\/users\/(\d+)$/.exec(path);
  if (su && m === "PATCH") {
    if (role !== "admin") return prob(403, "Không có quyền", "forbidden_role");
    const u = staffUsers.find((v) => v.id === Number(su[1]));
    if (!u) return prob(404, "Không tìm thấy nhân viên", "not_found");
    if (u.id === me) return prob(409, "Không tự đổi chính mình", "self_change_forbidden", "Không tự đổi vai trò hoặc khóa chính mình.");
    if (body?.role && u.role === "ib") return prob(409, "IB không đổi vai trò", "ib_role_fixed");
    Object.assign(u, body?.role ? { role: body.role } : {}, body?.status ? { status: body.status } : {});
    audit("staff.update", "user", u.id, me); return json(200, u);
  }
  if (path === "/audit-log" && m === "GET") {
    if (!["admin", "manager", "risk"].includes(role)) return prob(403, "Không có quyền", "forbidden_role");
    const pre = q.get("action") ?? "";
    let l = auditRows.filter((a) => a.action.startsWith(pre));
    if (role === "risk") l = l.filter((a) => ["risk.", "trading.", "funding.", "account."].some((p) => a.action.startsWith(p)));
    return json(200, x.page(l.slice().sort((a, b) => b.id - a.id), q));
  }
  if (path === "/risk/accounts" && m === "GET") {
    if (!["admin", "manager", "risk"].includes(role)) return prob(403, "Không có quyền", "forbidden_role");
    const items = riskAccounts.slice().sort((a, b) => Number(a.margin_level) - Number(b.margin_level));
    return json(200, { total: items.length, items });
  }
  const fz = /^\/risk\/accounts\/(\d+)\/freeze$/.exec(path);
  if (fz && m === "POST") {
    if (!["admin", "manager", "risk"].includes(role)) return prob(403, "Không có quyền", "forbidden_role");
    const a = riskAccounts.find((v) => v.account_id === Number(fz[1]));
    if (!a) return prob(404, "Không tìm thấy tài khoản", "not_found");
    if (String(body?.reason ?? "").trim().length < 3) return prob(422, "Thiếu lý do", "validation_error", undefined, [{ field: "reason", message: "Bắt buộc" }]);
    a.status = body?.freeze ? "suspended" : "active"; audit(body?.freeze ? "risk.freeze" : "risk.unfreeze", "trading_account", a.account_id, me);
    return json(200, { account_id: a.account_id, status: a.status });
  }
  return null;
}
