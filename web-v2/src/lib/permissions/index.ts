/** BẢN ĐỒ QUYỀN DUY NHẤT của giao diện (theo docs/MA_TRAN_QUYEN.md). Menu, nút, route chỉ hỏi ở đây.
 *  Giao diện chỉ ẩn/vô hiệu cho gọn; API (RBAC + phạm vi dữ liệu) mới là lớp bảo mật thật. */
export const ROLES = ["client", "ib", "support", "risk", "manager", "admin"] as const;
/** Hợp đồng và DB đã có đủ 6 vai trò (migration 0011). */
export type Role = (typeof ROLES)[number];
export const CONTRACT_ROLES: Role[] = [...ROLES];

export type Scope = "own" | "assigned" | "tree" | "all";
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
  "catalog.edit": { admin: g("all") },
  "policy.view": { risk: g("all"), manager: g("all"), admin: g("all") },
  "policy.edit": { admin: g("all") },
  "payouts.manage": { manager: g("all"), admin: g("all") },
} as const satisfies Record<string, Partial<Record<Role, Grant>>>;

export type Capability = keyof typeof MATRIX;
export const CAPABILITIES = Object.keys(MATRIX) as Capability[];

export function isRole(v: unknown): v is Role { return typeof v === "string" && (ROLES as readonly string[]).includes(v); }

export function grantOf(role: Role | null | undefined, cap: Capability): Grant | null {
  if (!role) return null;
  return (MATRIX[cap] as Partial<Record<Role, Grant>>)[role] ?? null;
}
export function can(role: Role | null | undefined, cap: Capability): boolean { return grantOf(role, cap) !== null; }

export const ROLE_LABEL: Record<Role, string> = { client: "Khách hàng", ib: "Môi giới (IB)", support: "Nhân viên CRM", risk: "Rủi ro / vận hành", manager: "Quản lý", admin: "Quản trị" };

/** Lý do hiện cạnh nút bị vô hiệu (nguyên tắc: không ẩn lặng lẽ khi người dùng cần biết vì sao). */
const WHY: Partial<Record<Capability, string>> = {
  "portal.trade": "Chỉ tài khoản khách hàng mới có tài khoản giao dịch để đặt lệnh. Bạn đang xem ở chế độ nhân viên.",
  "portal.funding.create": "Chỉ khách hàng mới tạo được yêu cầu nạp/rút cho tài khoản của mình.",
  "funding.decide": "Vai trò của bạn không được duyệt hoặc từ chối nạp/rút.",
  "funding.decide_large": "Khoản trên ngưỡng cần quản lý hoặc quản trị duyệt (bốn mắt).",
  "customers.create": "Vai trò của bạn không được tạo khách hàng.",
  "customers.edit": "Vai trò của bạn không được sửa hồ sơ khách hàng.",
  "ib.edit": "Chỉ quản trị mới được sửa cây IB và mức rebate.",
  "users.manage": "Chỉ quản trị mới quản lý người dùng nhân viên.",
  "policy.edit": "Chỉ quản trị mới sửa phí và mức quy định.",
  "payouts.manage": "Chỉ quản lý hoặc quản trị mới chốt và duyệt chi trả hoa hồng.",
};
export function denyReason(role: Role | null | undefined, cap: Capability): string | null {
  if (can(role, cap)) return null;
  return WHY[cap] ?? `Vai trò ${role ? ROLE_LABEL[role] : "hiện tại"} không có quyền này.`;
}
export const SELF_APPROVAL_REASON = "Bạn không thể tự duyệt yêu cầu của chính mình.";

// ---- Điều hướng theo vai trò ----
export interface NavItem { href: string; label: string; icon: string; cap: Capability }
export const CLIENT_NAV: NavItem[] = [
  { href: "/dashboard", label: "Tổng quan", icon: "home", cap: "portal.overview" },
  { href: "/markets", label: "Thị trường", icon: "chart", cap: "market.view" },
  { href: "/trade", label: "Giao dịch", icon: "swap", cap: "portal.trade" },
  { href: "/wallet", label: "Ví", icon: "wallet", cap: "portal.wallet" },
  { href: "/account", label: "Tài khoản", icon: "user", cap: "profile.self" },
];
export const STAFF_NAV: NavItem[] = [
  { href: "/staff", label: "Tổng quan", icon: "home", cap: "staff.overview" },
  { href: "/staff/queue", label: "Hàng đợi", icon: "list", cap: "queue.view" },
  { href: "/staff/customers", label: "Khách hàng", icon: "users", cap: "customers.view" },
  { href: "/staff/risk", label: "Rủi ro", icon: "shield", cap: "risk.view" },
  { href: "/staff/ib", label: "Cây IB", icon: "tree", cap: "ib.view" },
  { href: "/staff/reports", label: "Báo cáo", icon: "bars", cap: "reports.view" },
  { href: "/staff/audit", label: "Kiểm toán", icon: "log", cap: "audit.view" },
  { href: "/staff/users", label: "Nhân viên", icon: "users", cap: "users.manage" },
  { href: "/staff/payouts", label: "Chi trả hoa hồng", icon: "wallet", cap: "payouts.manage" },
  { href: "/staff/policy", label: "Phí và quy định", icon: "shield", cap: "policy.view" },
  { href: "/markets", label: "Thị trường", icon: "chart", cap: "market.view" },
  { href: "/account", label: "Tài khoản", icon: "user", cap: "profile.self" },
];
export const isStaff = (role: Role | null | undefined): boolean => !!role && role !== "client";
export const homeFor = (role: Role | null | undefined): string => (isStaff(role) ? "/staff" : "/dashboard");
export function navFor(role: Role | null | undefined): NavItem[] {
  return (isStaff(role) ? STAFF_NAV : CLIENT_NAV).filter((n) => can(role, n.cap));
}

/** Route -> capability cần có (khớp tiền tố dài nhất). Route không khai báo thì chỉ cần đăng nhập. */
const ROUTE_CAP: [string, Capability][] = [
  ["/dashboard", "portal.overview"], ["/trade", "portal.trade"], ["/wallet", "portal.wallet"], ["/requests", "portal.funding.create"],
  ["/signals", "signals.view"], ["/markets", "market.view"], ["/account", "profile.self"],
  ["/staff/queue", "queue.view"], ["/staff/customers", "customers.view"], ["/staff/risk", "risk.view"], ["/staff/ib", "ib.view"],
  ["/staff/reports", "reports.view"], ["/staff/audit", "audit.view"], ["/staff/users", "users.manage"], ["/staff/payouts", "payouts.manage"], ["/staff/policy", "policy.view"], ["/staff", "staff.overview"],
];
export function routeCap(path: string): Capability | null {
  const hit = ROUTE_CAP.filter(([p]) => path === p || path.startsWith(p + "/")).sort((a, b) => b[0].length - a[0].length)[0];
  return hit ? hit[1] : null;
}
export type RouteDecision = { allowed: true } | { allowed: false; reason: "forbidden_role"; redirectTo: string; message: string };
export function checkRoute(role: Role | null | undefined, path: string): RouteDecision {
  const cap = routeCap(path);
  if (!cap || can(role, cap)) return { allowed: true };
  const staffInPortal = isStaff(role);
  return {
    allowed: false, reason: "forbidden_role", redirectTo: homeFor(role),
    message: staffInPortal ? "Tài khoản nhân viên không có tài khoản giao dịch nên không vào được trang này. Bạn đã được chuyển về khu nhân viên." : "Trang này chỉ dành cho nhân viên. Bạn đã được chuyển về cổng khách hàng.",
  };
}
