import { describe, expect, it } from "vitest";
import { branchClients, decisionBlock, drillDown, filterFromSearch, filterToSearch, flattenTree, monthToDate, type IbNode } from "./crm";
import { SELF_APPROVAL_REASON } from "@/lib/permissions";

const pending = { status: "pending" as const, user_id: 40, amount: "500.00" };

describe("decisionBlock: ai được duyệt yêu cầu nạp/rút", () => {
  it("quản lý và quản trị duyệt được yêu cầu đang chờ", () => {
    expect(decisionBlock("manager", 2, pending)).toBeNull();
    expect(decisionBlock("admin", 1, pending)).toBeNull();
  });
  it("IB, CRM và khách không duyệt được, kèm lý do", () => {
    for (const r of ["ib", "support", "client"] as const) expect(decisionBlock(r, 3, pending)).toMatch(/duyệt/);
  });
  it("không tự duyệt yêu cầu của chính mình", () => expect(decisionBlock("manager", 40, pending)).toBe(SELF_APPROVAL_REASON));
  it("yêu cầu đã xử lý thì không duyệt lại", () => expect(decisionBlock("admin", 1, { ...pending, status: "completed" })).toMatch(/đã được xử lý/));
  it("rủi ro chỉ duyệt khoản không vượt ngưỡng bốn mắt", () => {
    expect(decisionBlock("risk", 6, { ...pending, amount: "10000.00" })).toBeNull();
    expect(decisionBlock("risk", 6, { ...pending, amount: "10000.01" })).toMatch(/bốn mắt/);
    expect(decisionBlock("manager", 2, { ...pending, amount: "250000" })).toBeNull();
  });
});

const n = (user_id: number, parent_user_id: number | null, full_name: string, client_count = 0): IbNode =>
  ({ user_id, parent_user_id, full_name, depth: 0, rebate_per_lot: "1.00", client_count });

describe("flattenTree: cây IB", () => {
  it("cha đứng trước con, anh em theo tên, có đường dẫn tổ tiên", () => {
    const rows = flattenTree([n(9, 3, "Bảo"), n(3, null, "Lê"), n(8, 3, "An"), n(12, 8, "Cường")]);
    expect(rows.map((r) => r.user_id)).toEqual([3, 8, 12, 9]);
    expect(rows.find((r) => r.user_id === 12)!.path).toEqual([3, 8]);
    expect(rows.find((r) => r.user_id === 3)!.children).toBe(2);
  });
  it("cha nằm ngoài phạm vi được xem thì nút thành gốc (IB chỉ thấy nhánh của mình)", () => {
    expect(flattenTree([n(8, 3, "An"), n(12, 8, "Cường")]).map((r) => [r.user_id, r.path.length])).toEqual([[8, 0], [12, 1]]);
  });
  it("dữ liệu vòng không làm treo", () => expect(flattenTree([n(1, 2, "A"), n(2, 1, "B")]).length).toBeLessThanOrEqual(2));
  it("đếm khách của cả nhánh", () => {
    const rows = flattenTree([n(3, null, "Lê", 2), n(8, 3, "An", 5), n(12, 8, "Cường", 1), n(9, 3, "Bảo", 4)]);
    expect(branchClients(rows, 3)).toBe(12);
    expect(branchClients(rows, 8)).toBe(6);
  });
});

describe("báo cáo và bộ lọc", () => {
  it("từ đầu tháng tới hôm nay theo UTC", () => expect(monthToDate(new Date("2026-12-22T03:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-22" }));
  it("drill-down theo ngày và theo IB", () => {
    expect(drillDown("day", "2026-12-05", "2026-12-01", "2026-12-22")).toEqual({ status: "completed", from: "2026-12-05", to: "2026-12-05" });
    expect(drillDown("ib", "8", "2026-12-01", "2026-12-22")).toEqual({ status: "completed", ib_user_id: 8, from: "2026-12-01", to: "2026-12-22" });
    expect(drillDown("ib", "none", "2026-12-01", "2026-12-22")).toBeNull(); // dòng "Không thuộc IB" của API
  });
  it("bộ lọc đi qua URL và loại giá trị rác", () => {
    const f = { status: "completed" as const, ib_user_id: 8, from: "2026-12-01", to: "2026-12-22" };
    expect(filterFromSearch(new URLSearchParams(filterToSearch(f)))).toEqual(f);
    expect(filterFromSearch(new URLSearchParams("status=hacked&user_id=-1&from=12/01/2026&kind=deposit"))).toEqual({ kind: "deposit" });
  });
});
