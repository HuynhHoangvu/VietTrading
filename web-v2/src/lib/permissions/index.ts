import { tr } from "@/i18n/runtime";
import { NEW_ROLE_CAPS } from "./roles.generated";

/** BẢN ĐỒ QUYỀN DUY NHẤT của giao diện (theo docs/MA_TRAN_QUYEN.md). Menu, nút, route chỉ hỏi ở đây.
 *  Giao diện chỉ ẩn/vô hiệu cho gọn; API (RBAC + phạm vi dữ liệu) mới là lớp bảo mật thật. */
export const ROLES = ["client", "ib", "support", "risk", "manager", "admin"] as const;
/** Hợp đồng và DB đã có đủ 6 vai trò (migration 0011). */
export type Role = (typeof ROLES)[number];
export const CONTRACT_ROLES: Role[] = [...ROLES];
/** 10 vai trò mới của Pha 1 (DB đã có). Quyền của chúng nằm ở roles.generated.ts, sinh từ migration. */
export const NEW_ROLES = ["super_admin", "branch_manager", "sales_manager", "team_leader", "sales", "master_ib", "finance", "compliance", "customer_support", "auditor"] as const;
export type NewRole = (typeof NEW_ROLES)[number];
export type AnyRole = Role | NewRole;
/** Một vai trò, nhiều vai trò đang giữ (vai trò chính đứng đầu), hoặc chưa có. Có quyền khi BẤT KỲ vai trò nào có. */
export type RoleLike = AnyRole | readonly AnyRole[] | null | undefined;
const held = (r: RoleLike): readonly AnyRole[] => (Array.isArray(r) ? (r as readonly AnyRole[]) : r ? [r as AnyRole] : []);

export type Scope = "own" | "assigned" | "tree" | "team" | "department" | "branch" | "network" | "all";
export interface Grant { scope: Scope; /** risk chỉ duyệt khoản dưới ngưỡng bốn mắt */ belowThreshold?: boolean }

const g = (scope: Scope, extra: Partial<Grant> = {}): Grant => ({ scope, ...extra });
const ALL6 = { client: g("all"), ib: g("all"), support: g("all"), risk: g("all"), manager: g("all"), admin: g("all") };

export const MATRIX = {
  "portal.overview": { client: g("own") },
  "portal.trade": { client: g("own") },
  "portal.wallet": { client: g("own") },
  "portal.funding.create": { client: g("own") },
  "portal.demo": { client: g("own") },
  "portal.apikeys": { client: g("own") },
  "market.view": ALL6,
  "signals.view": ALL6,
  "profile.self": { client: g("own"), ib: g("own"), support: g("own"), risk: g("own"), manager: g("own"), admin: g("own") },
  "staff.overview": { ib: g("tree"), support: g("assigned"), risk: g("all"), manager: g("all"), admin: g("all") },
  "customers.view": { ib: g("tree"), support: g("assigned"), risk: g("all"), manager: g("all"), admin: g("all") },
  "customers.create": { ib: g("tree"), support: g("all"), manager: g("all"), admin: g("all") },
  "customers.edit": { support: g("assigned"), manager: g("all"), admin: g("all") },
  "customers.assign": { manager: g("all"), admin: g("all") },
  "queue.view": { support: g("own"), risk: g("all"), manager: g("all"), admin: g("all") },
  "funding.view": { ib: g("tree"), support: g("assigned"), risk: g("all"), manager: g("all"), admin: g("all") },
  "funding.decide": { risk: g("all", { belowThreshold: true }), manager: g("all"), admin: g("all") },
  "funding.decide_large": { manager: g("all"), admin: g("all") },
  "orders.view": { ib: g("tree"), support: g("assigned"), risk: g("all"), manager: g("all"), admin: g("all") },
  "risk.view": { risk: g("all"), manager: g("all"), admin: g("all") },
  "risk.intervene": { risk: g("all"), manager: g("all"), admin: g("all") },
  "pricefeed.view": { support: g("all"), risk: g("all"), manager: g("all"), admin: g("all") },
  "ib.view": { ib: g("tree"), manager: g("all"), admin: g("all") },
  "ib.edit": { admin: g("all") },
  "commissions.view": { ib: g("own"), manager: g("all"), admin: g("all") },
  "reports.view": { ib: g("own"), risk: g("all"), manager: g("all"), admin: g("all") },
  "audit.view": { risk: g("all"), manager: g("all"), admin: g("all") },
  "users.manage": { admin: g("all") },
  "catalog.view": { risk: g("all"), manager: g("all"), admin: g("all") },
  "catalog.edit": { risk: g("all"), manager: g("all"), admin: g("all") },
  "catalog.approve": { manager: g("all"), admin: g("all") },
  "risk.limits.view": { risk: g("all"), manager: g("all"), admin: g("all") },
  "risk.limits.edit": { risk: g("all"), manager: g("all"), admin: g("all") },
  "ledger.view": { manager: g("all"), admin: g("all") },
  "ledger.adjust.request": { manager: g("all"), admin: g("all") },
  "ledger.adjust.decide": { manager: g("all"), admin: g("all") },
  "policy.view": { risk: g("all"), manager: g("all"), admin: g("all") },
  "policy.edit": { admin: g("all") },
  "payouts.manage": { manager: g("all"), admin: g("all") },
  "org.view": { manager: g("all"), admin: g("all") },
  "org.manage": { admin: g("all") },
  "pipeline.view": { support: g("own"), manager: g("all"), admin: g("all") },
  "pipeline.edit": { support: g("own"), manager: g("all"), admin: g("all") },
  "pipeline.assign": { manager: g("all"), admin: g("all") },
  "partner.apply": { client: g("own") },
  "partner.view": { manager: g("all"), admin: g("all") },
  "partner.decide": { manager: g("all"), admin: g("all") },
  "commission.plans.view": { manager: g("all"), admin: g("all") },
  "commission.plans.edit": { manager: g("all"), admin: g("all") },
  "commission.plans.activate": { manager: g("all"), admin: g("all") },
  "commission.entries.review": { manager: g("all"), admin: g("all") },
  "portal.kyc.submit": { client: g("own") },
  "portal.tickets.create": { client: g("own") },
  "kyc.review": { manager: g("all"), admin: g("all") },
  "compliance.cases.view": { manager: g("all"), admin: g("all") },
  "compliance.cases.manage": { manager: g("all"), admin: g("all") },
  "support.tickets.view": { support: g("assigned"), manager: g("all"), admin: g("all") },
  "support.tickets.reply": { support: g("assigned"), manager: g("all"), admin: g("all") },
  "support.tickets.assign": { manager: g("all"), admin: g("all") },
  "outbox.view": { manager: g("all"), admin: g("all") },
  "outbox.manage": { admin: g("all") },
} as const satisfies Record<string, Partial<Record<Role, Grant>>>;

export type Capability = keyof typeof MATRIX;
export const CAPABILITIES = Object.keys(MATRIX) as Capability[];

export function isRole(v: unknown): v is Role { return typeof v === "string" && (ROLES as readonly string[]).includes(v); }
export function isAnyRole(v: unknown): v is AnyRole { return isRole(v) || (typeof v === "string" && (NEW_ROLES as readonly string[]).includes(v)); }

function grantOfOne(role: AnyRole, cap: Capability): Grant | null {
  const base = (MATRIX[cap] as Partial<Record<string, Grant>>)[role];
  if (base) return base;
  const row = (NEW_ROLE_CAPS as Record<string, Record<string, readonly [string, boolean]>>)[role]?.[cap];
  return row ? g(row[0] as Scope, row[1] ? { belowThreshold: true } : {}) : null;
}
export function grantOf(role: RoleLike, cap: Capability): Grant | null {
  for (const r of held(role)) { const x = grantOfOne(r, cap); if (x) return x; }
  return null;
}
export function can(role: RoleLike, cap: Capability): boolean { return grantOf(role, cap) !== null; }

/** Nhãn vai trò theo ngôn ngữ hiện tại (khoá role.<vai trò>). */
export const roleLabel = (r: AnyRole): string => tr(`role.${r}`);

/** Lý do hiện cạnh nút bị vô hiệu (nguyên tắc: không ẩn lặng lẽ khi người dùng cần biết vì sao). Khoá perm.why.<capability, dấu chấm thành gạch dưới>. */
export function denyReason(role: RoleLike, cap: Capability): string | null {
  if (can(role, cap)) return null;
  const k = `perm.why.${cap.replace(/\./g, "_")}`, v = tr(k);
  const first = held(role)[0];
  return v !== k ? v : tr("perm.roleDenied", { role: first ? roleLabel(first) : tr("perm.roleCurrent") });
}
export const selfApprovalReason = (): string => tr("perm.selfApproval");

export interface NavItem { href: string; id: string; label: string; icon: string; cap: Capability }
type NavDef = Omit<NavItem, "label">;
const CLIENT_NAV: NavDef[] = [
  { href: "/dashboard", id: "overview", icon: "home", cap: "portal.overview" },
  { href: "/markets", id: "markets", icon: "chart", cap: "market.view" },
  { href: "/trade", id: "trade", icon: "swap", cap: "portal.trade" },
  { href: "/wallet", id: "wallet", icon: "wallet", cap: "portal.wallet" },
  { href: "/partner", id: "partner", icon: "tree", cap: "partner.apply" },
  { href: "/support", id: "support", icon: "users", cap: "portal.tickets.create" },
  { href: "/account", id: "account", icon: "user", cap: "profile.self" },
];
const STAFF_NAV: NavDef[] = [
  { href: "/staff", id: "overview", icon: "home", cap: "staff.overview" },
  { href: "/staff/queue", id: "queue", icon: "list", cap: "queue.view" },
  { href: "/staff/customers", id: "customers", icon: "users", cap: "customers.view" },
  { href: "/staff/risk", id: "risk", icon: "shield", cap: "risk.view" },
  { href: "/staff/ib", id: "ib", icon: "tree", cap: "ib.view" },
  { href: "/staff/reports", id: "reports", icon: "bars", cap: "reports.view" },
  { href: "/staff/audit", id: "audit", icon: "log", cap: "audit.view" },
  { href: "/staff/users", id: "users", icon: "users", cap: "users.manage" },
  { href: "/staff/pipeline", id: "pipeline", icon: "list", cap: "pipeline.view" },
  { href: "/staff/partners", id: "partners", icon: "users", cap: "partner.view" },
  { href: "/staff/org", id: "org", icon: "tree", cap: "org.view" },
  { href: "/staff/commission", id: "commission", icon: "bars", cap: "commission.plans.view" },
  { href: "/staff/products", id: "products", icon: "list", cap: "catalog.view" },
  { href: "/staff/compliance", id: "compliance", icon: "shield", cap: "compliance.cases.view" },
  { href: "/staff/support", id: "support", icon: "users", cap: "support.tickets.view" },
  { href: "/staff/outbox", id: "outbox", icon: "log", cap: "outbox.view" },
  { href: "/staff/finance", id: "finance", icon: "wallet", cap: "ledger.view" },
  { href: "/staff/payouts", id: "payouts", icon: "wallet", cap: "payouts.manage" },
  { href: "/staff/policy", id: "policy", icon: "shield", cap: "policy.view" },
  { href: "/markets", id: "markets", icon: "chart", cap: "market.view" },
  { href: "/account", id: "account", icon: "user", cap: "profile.self" },
];
export const isStaff = (role: RoleLike): boolean => held(role).some((r) => r !== "client");
/** Trang chủ theo vai trò chính (phần tử đầu): mục menu đầu tiên vai trò đó được mở, để không chuyển hướng về chính trang bị chặn. */
export const homeFor = (role: RoleLike): string => (isStaff(held(role)[0]) ? STAFF_NAV.find((n) => can(role, n.cap))?.href ?? "/account" : "/dashboard");
export function navFor(role: RoleLike): NavItem[] {
  return (isStaff(role) ? STAFF_NAV : CLIENT_NAV).filter((n) => can(role, n.cap)).map((n) => ({ ...n, label: tr(`nav.${n.id}`) }));
}

/** Nhóm mục cho menu nhân viên dài. Thứ tự STAFF_NAV vẫn quyết định trang chủ và thanh dưới trên điện thoại. */
const NAV_GROUPS = [
  ["work", ["overview", "queue", "support", "reports"]],
  ["customers", ["customers", "pipeline", "compliance"]],
  ["partners", ["ib", "partners", "commission", "payouts"]],
  ["trading", ["risk", "products", "policy", "markets", "finance"]],
  ["system", ["org", "users", "audit", "outbox", "account"]],
] as const;
export interface NavGroup { id: string; label: string; items: NavItem[] }
export function groupNav(items: NavItem[]): NavGroup[] {
  return NAV_GROUPS
    .map(([id, ids]) => ({ id, label: tr(`nav.group.${id}`), items: ids.flatMap((x) => items.filter((n) => n.id === x)) }))
    .filter((x) => x.items.length > 0);
}

/** Route -> capability cần có (khớp tiền tố dài nhất). Route không khai báo thì chỉ cần đăng nhập. */
const ROUTE_CAP: [string, Capability][] = [
  ["/dashboard", "portal.overview"], ["/trade", "portal.trade"], ["/wallet", "portal.wallet"], ["/requests", "portal.funding.create"],
  ["/signals", "signals.view"], ["/markets", "market.view"], ["/account", "profile.self"],
  ["/staff/queue", "queue.view"], ["/staff/customers", "customers.view"], ["/staff/risk", "risk.view"], ["/staff/ib", "ib.view"],
  ["/staff/reports", "reports.view"], ["/staff/audit", "audit.view"], ["/staff/users", "users.manage"], ["/staff/org", "org.view"], ["/staff/pipeline", "pipeline.view"], ["/staff/partners", "partner.view"], ["/staff/commission", "commission.plans.view"], ["/staff/products", "catalog.view"], ["/staff/finance", "ledger.view"], ["/staff/outbox", "outbox.view"], ["/staff/compliance", "compliance.cases.view"], ["/staff/support", "support.tickets.view"], ["/support", "portal.tickets.create"], ["/partner", "partner.apply"], ["/staff/payouts", "payouts.manage"], ["/staff/policy", "policy.view"], ["/staff", "staff.overview"],
];
export function routeCap(path: string): Capability | null {
  const hit = ROUTE_CAP.filter(([p]) => path === p || path.startsWith(p + "/")).sort((a, b) => b[0].length - a[0].length)[0];
  return hit ? hit[1] : null;
}
export type RouteDecision = { allowed: true } | { allowed: false; reason: "forbidden_role"; redirectTo: string; message: string };
export function checkRoute(role: RoleLike, path: string): RouteDecision {
  const cap = routeCap(path);
  if (!cap || can(role, cap)) return { allowed: true };
  const staffInPortal = isStaff(held(role)[0]);
  return {
    allowed: false, reason: "forbidden_role", redirectTo: homeFor(role),
    message: tr(staffInPortal ? "perm.routeStaff" : "perm.routeClient"),
  };
}
