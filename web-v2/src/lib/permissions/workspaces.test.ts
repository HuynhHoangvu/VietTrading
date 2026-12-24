import { describe, expect, it } from "vitest";
import { can, checkRoute, NEW_ROLES, ROLES, type AnyRole } from "./index";
import { AREA_OF, navForWorkspace, WORKSPACE_IDS, workspaceOf, workspacesOf } from "./workspaces";

const hrefs = (roles: AnyRole[], ws: Parameters<typeof navForWorkspace>[1]) => navForWorkspace(roles, ws).map((n) => n.href);

describe("workspace", () => {
  it("mọi vai trò thuộc một workspace, ba khu có đủ workspace", () => {
    for (const r of [...ROLES, ...NEW_ROLES]) expect(WORKSPACE_IDS).toContain(workspaceOf(r));
    expect(new Set(WORKSPACE_IDS.map((w) => AREA_OF[w]))).toEqual(new Set(["portal", "backoffice", "system"]));
    expect(WORKSPACE_IDS.filter((w) => AREA_OF[w] === "backoffice")).toHaveLength(7);
  });
  it("người giữ nhiều vai trò có nhiều workspace, không trùng", () => {
    expect(workspacesOf(["client", "ib", "master_ib"])).toEqual(["trading", "partner"]);
    expect(workspacesOf(["sales", "team_leader", "finance"])).toEqual(["sales", "finance"]);
  });
  it("Finance thấy sổ cái và chi trả, không thấy hàng đợi rủi ro", () => {
    expect(hrefs(["finance"], "finance")).toEqual(expect.arrayContaining(["/staff/finance", "/staff/payouts"]));
    expect(hrefs(["finance"], "finance")).not.toContain("/staff/risk");
  });
  it("Auditor chỉ đọc: không có quyền sửa hay duyệt nào", () => {
    for (const cap of ["ledger.adjust.request", "ledger.adjust.decide", "commission.plans.edit", "catalog.edit", "catalog.approve", "org.manage", "pipeline.edit", "partner.decide", "outbox.manage", "users.manage"] as const) {
      expect(can("auditor", cap)).toBe(false);
    }
    expect(can("auditor", "ledger.view")).toBe(true);
  });
  it("Sales chỉ thấy khách của mình, không có sổ cái; Super Admin có đủ quyền quản trị", () => {
    expect(can("sales", "ledger.view")).toBe(false);
    expect(can("sales", "pipeline.view")).toBe(true);
    for (const cap of ["users.manage", "org.manage", "outbox.manage", "ledger.adjust.decide", "commission.plans.activate"] as const) expect(can("super_admin", cap)).toBe(true);
    expect(can("super_admin", "portal.trade")).toBe(false);
  });
  it("khách đã thành IB: vào Partner được, và route nhân viên mở bằng vai trò ib", () => {
    expect(hrefs(["client", "ib"], "trading")).not.toContain("/partner");
    expect(hrefs(["client", "ib"], "partner")[0]).toBe("/partner");
    expect(checkRoute(["client", "ib"], "/staff/customers").allowed).toBe(true);
    expect(checkRoute("client", "/staff/customers").allowed).toBe(false);
  });
  it("tách trách nhiệm tài chính: Finance có quyền tạo và duyệt, việc cấm tự duyệt do API kiểm theo người", () => {
    expect(can("finance", "ledger.adjust.request") && can("finance", "ledger.adjust.decide")).toBe(true);
  });
});
