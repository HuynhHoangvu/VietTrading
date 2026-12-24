import { tr } from "@/i18n/runtime";
import { navFor, type AnyRole, type NavItem } from "./index";

/** Ba khu giao diện và 10 workspace. Mỗi vai trò thuộc đúng một workspace; người giữ nhiều vai trò thì được chuyển qua lại.
 *  Workspace chỉ chọn menu nào hiện. Quyền thật vẫn do bản đồ quyền và API kiểm. */
export type Area = "portal" | "backoffice" | "system";
export const WORKSPACE_IDS = ["trading", "partner", "sales", "management", "operations", "finance", "risk", "compliance", "support", "admin"] as const;
export type WorkspaceId = (typeof WORKSPACE_IDS)[number];

export const AREA_OF: Record<WorkspaceId, Area> = {
  trading: "portal", partner: "portal",
  sales: "backoffice", management: "backoffice", operations: "backoffice", finance: "backoffice", risk: "backoffice", compliance: "backoffice", support: "backoffice",
  admin: "system",
};
const WS_OF: Record<AnyRole, WorkspaceId> = {
  client: "trading", ib: "partner", master_ib: "partner",
  sales: "sales", team_leader: "sales", sales_manager: "sales",
  manager: "management", branch_manager: "management", admin: "operations",
  finance: "finance", risk: "risk", compliance: "compliance", auditor: "compliance",
  support: "support", customer_support: "support", super_admin: "admin",
};
export const workspaceOf = (r: AnyRole): WorkspaceId => WS_OF[r];

const WS_LABEL: Record<WorkspaceId, string> = {
  trading: "ui.workspace.trading", partner: "ui.workspace.partner", sales: "ui.workspace.sales", management: "ui.workspace.management", operations: "ui.workspace.operations",
  finance: "ui.workspace.finance", risk: "ui.workspace.risk", compliance: "ui.workspace.compliance", support: "ui.workspace.support", admin: "ui.workspace.admin",
};
const AREA_LABEL: Record<Area, string> = { portal: "ui.workspace.area.portal", backoffice: "ui.workspace.area.backoffice", system: "ui.workspace.area.system" };
export const workspaceLabel = (w: WorkspaceId): string => tr(WS_LABEL[w]);
export const areaLabel = (a: Area): string => tr(AREA_LABEL[a]);

/** Các workspace của người dùng theo thứ tự vai trò (vai trò chính trước), không trùng. */
export function workspacesOf(roles: readonly AnyRole[]): WorkspaceId[] {
  return [...new Set(roles.map((r) => WS_OF[r]))];
}

/** Menu của một workspace: chỉ mục mà các vai trò thuộc workspace đó cho phép. Mục /partner chỉ nằm ở workspace Partner. */
export function navForWorkspace(roles: readonly AnyRole[], ws: WorkspaceId): NavItem[] {
  const items = navFor(roles.filter((r) => WS_OF[r] === ws)).filter((n) => n.href !== "/partner");
  const partner = roles.includes("client") ? navFor(["client"]).find((n) => n.href === "/partner") : undefined;
  return ws === "partner" && partner ? [partner, ...items] : items;
}
