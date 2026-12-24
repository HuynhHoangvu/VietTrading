import { describe, expect, it } from "vitest";
import { moveCard, STAGES, type Board, type PCard } from "./pipeline";

const c = (id: number, stage: PCard["stage"]): PCard => ({ id, full_name: `K${id}`, email: null, phone: null, stage, owner_user_id: null, owner_name: null, source: "manual", client_user_id: null, open_tasks: 0, updated_at: "" });
const board = (cards: PCard[]): Board => ({ total: cards.length, stages: STAGES.map((stage) => ({ stage, cards: cards.filter((x) => x.stage === stage) })) });

describe("moveCard", () => {
  it("chuyển card sang cột đích, không nhân đôi, giữ tổng", () => {
    const b = moveCard(board([c(1, "new_lead"), c(2, "new_lead")]), 1, "funded");
    expect(b.stages.find((s) => s.stage === "new_lead")!.cards.map((x) => x.id)).toEqual([2]);
    expect(b.stages.find((s) => s.stage === "funded")!.cards.map((x) => [x.id, x.stage])).toEqual([[1, "funded"]]);
    expect(b.stages.flatMap((s) => s.cards)).toHaveLength(2);
  });
  it("cho phép đi lùi (khách ngủ đông quay lại), cột cũ không đổi khi thả cùng cột", () => {
    const b0 = board([c(1, "inactive")]);
    expect(moveCard(b0, 1, "inactive")).toBe(b0);
    expect(moveCard(b0, 1, "contacted").stages.find((s) => s.stage === "contacted")!.cards).toHaveLength(1);
  });
  it("id lạ thì giữ nguyên", () => { const b0 = board([c(1, "active")]); expect(moveCard(b0, 99, "funded")).toBe(b0); });
});
