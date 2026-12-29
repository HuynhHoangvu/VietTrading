import { describe, expect, it } from "vitest";
import { CAPABILITIES, can, checkRoute, denyReason, grantOf, homeFor, groupNav, navFor, NEW_ROLES, ROLES, type Capability } from "./index";

// Bảng kỳ vọng viết TAY từ docs/MA_TRAN_QUYEN.md (không sinh từ MATRIX). Thứ tự cột: client ib support risk manager admin; X = có quyền.
const EXPECT: Record<Capability, string> = {
  "portal.overview": "X-----", "portal.trade": "X-----", "portal.wallet": "X-----", "portal.funding.create": "X-----", "portal.demo": "X-----", "portal.apikeys": "X-----",
  "market.view": "XXXXXX", "signals.view": "XXXXXX", "profile.self": "XXXXXX",
  "staff.overview": "-XXXXX", "customers.view": "-XXXXX", "customers.create": "-XX-XX", "customers.edit": "--X-XX", "customers.assign": "----XX",
  "queue.view": "--XXXX", "funding.view": "-XXXXX", "funding.decide": "---XXX", "funding.decide_large": "----XX",
  "orders.view": "-XXXXX", "risk.view": "---XXX", "risk.intervene": "---XXX", "pricefeed.view": "--XXXX",
  "ib.view": "-X--XX", "ib.edit": "-----X", "commissions.view": "-X--XX", "reports.view": "-X-XXX", "audit.view": "---XXX",
  "users.manage": "-----X", "catalog.view": "---XXX", "catalog.edit": "---XXX",
  "policy.view": "---XXX", "policy.edit": "-----X", "payouts.manage": "----XX",
  "org.view": "----XX", "org.manage": "-----X",
  "pipeline.view": "--X-XX", "pipeline.edit": "--X-XX", "pipeline.assign": "----XX",
  "catalog.approve": "----XX", "risk.limits.view": "---XXX", "risk.limits.edit": "---XXX",
  "partner.apply": "X-----", "partner.view": "----XX", "partner.decide": "----XX",
  "ledger.view": "----XX", "ledger.adjust.request": "----XX", "ledger.adjust.decide": "----XX",
  "outbox.view": "----XX", "outbox.manage": "-----X",
  "portal.kyc.submit": "X-----", "portal.tickets.create": "X-----", "kyc.review": "----XX", "compliance.cases.view": "----XX", "compliance.cases.manage": "----XX",
  "support.tickets.view": "--X-XX", "support.tickets.reply": "--X-XX", "support.tickets.assign": "----XX",
  "commission.plans.view": "----XX", "commission.plans.edit": "----XX", "commission.plans.activate": "----XX", "commission.entries.review": "----XX",
};

describe("ma trận quyền", () => {
  it("bảng kỳ vọng phủ đủ mọi capability", () => { expect(Object.keys(EXPECT).sort()).toEqual([...CAPABILITIES].sort()); });
  for (const cap of CAPABILITIES) {
    ROLES.forEach((role, i) => {
      it(`${role} / ${cap} = ${EXPECT[cap][i]}`, () => { expect(can(role, cap)).toBe(EXPECT[cap][i] === "X"); });
    });
  }
  it("vai trò rỗng không có quyền nào", () => { for (const c of CAPABILITIES) { expect(can(null, c)).toBe(false); expect(can(undefined, c)).toBe(false); } });
  it("phạm vi dữ liệu: ib=tree, support=assigned, risk duyệt dưới ngưỡng", () => {
    expect(grantOf("ib", "customers.view")?.scope).toBe("tree");
    expect(grantOf("support", "customers.view")?.scope).toBe("assigned");
    expect(grantOf("risk", "funding.decide")?.belowThreshold).toBe(true);
    expect(grantOf("manager", "funding.decide")?.belowThreshold).toBeUndefined();
  });
  it("nút vô hiệu có lý do khi thiếu quyền, null khi có", () => {
    expect(denyReason("support", "funding.decide")).toMatch(/duyệt/);
    expect(denyReason("manager", "funding.decide")).toBeNull();
    expect(denyReason("risk", "ib.edit")).toMatch(/quản trị/);
  });
});

describe("điều hướng theo vai trò", () => {
  it("client vào cổng khách hàng, nhân viên vào /staff", () => {
    expect(homeFor("client")).toBe("/dashboard");
    for (const r of ROLES.filter((r) => r !== "client")) expect(homeFor(r)).toBe("/staff");
  });
  it("menu chỉ chứa mục được phép", () => {
    for (const r of ROLES) for (const n of navFor(r)) expect(can(r, n.cap)).toBe(true);
    expect(navFor("client").map((n) => n.href)).toContain("/trade");
    expect(navFor("support").map((n) => n.href)).not.toContain("/staff/risk");
    expect(navFor("admin").map((n) => n.href)).toContain("/staff/audit");
  });
  it("gom nhóm menu không làm mất hay lặp mục nào", () => {
    const all = navFor(["admin", "super_admin", "finance", "auditor"]);
    expect(groupNav(all).flatMap((x) => x.items.map((n) => n.href)).sort()).toEqual(all.map((n) => n.href).sort());
  });
  it("route trái vai trò bị chuyển hướng kèm giải thích; route đúng thì qua", () => {
    const d = checkRoute("manager", "/dashboard");
    expect(d.allowed).toBe(false);
    if (!d.allowed) { expect(d.redirectTo).toBe("/staff"); expect(d.message).toMatch(/nhân viên/); }
    const c = checkRoute("client", "/staff/queue");
    expect(c.allowed).toBe(false);
    if (!c.allowed) expect(c.redirectTo).toBe("/dashboard");
    expect(checkRoute("client", "/markets/XAU-USD").allowed).toBe(true);
    expect(checkRoute("risk", "/markets/XAU-USD").allowed).toBe(true);
    expect(checkRoute("support", "/staff/risk").allowed).toBe(false);
    expect(checkRoute("ib", "/staff/customers/12").allowed).toBe(true);
  });
  it("mọi vai trò truy cập được trang chủ của chính mình (sai thì kẹt ở màn tải sau đăng nhập)", () => { for (const r of [...ROLES, ...NEW_ROLES]) expect(checkRoute(r, homeFor(r)).allowed).toBe(true); });
});
