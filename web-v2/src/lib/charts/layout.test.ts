import { describe, expect, it } from "vitest";
import { AXIS_H, COLLAPSED_H, HARD_MIN_PANE_H, layoutPanes, MIN_PRICE_H } from "./layout";

describe("layoutPanes", () => {
  it("không có chỉ báo ngăn riêng: ngăn giá chiếm hết trừ trục thời gian", () => expect(layoutPanes(400, [], null).heights).toEqual([400 - AXIS_H]));
  it("ngăn thu gọn cao 24px, ngăn giá nhận phần còn lại", () => {
    const l = layoutPanes(500, [{ id: "a", collapsed: true }, { id: "b", collapsed: false }], null);
    expect(l.heights[1]).toBe(COLLAPSED_H);
    expect(l.heights[0]! + l.heights[1]! + l.heights[2]! + 2).toBe(500 - AXIS_H);
  });
  it("phóng to một ngăn: cao hơn ngăn thường; phóng to ngăn giá: mọi ngăn chỉ báo thu gọn", () => {
    const base = layoutPanes(700, [{ id: "a", collapsed: false }, { id: "b", collapsed: false }], null);
    const big = layoutPanes(700, [{ id: "a", collapsed: false }, { id: "b", collapsed: false }], "b");
    expect(big.heights[2]!).toBeGreaterThan(base.heights[2]!);
    expect(layoutPanes(700, [{ id: "a", collapsed: false }], "price").heights[1]).toBe(COLLAPSED_H);
  });
  it("khung thấp, nhiều ngăn: ngăn giá không nhỏ hơn mức tối thiểu và vị trí đỉnh tăng dần", () => {
    const l = layoutPanes(320, [{ id: "a", collapsed: false }, { id: "b", collapsed: false }, { id: "c", collapsed: false }], null);
    expect(l.heights[0]).toBeGreaterThanOrEqual(MIN_PRICE_H);
    expect(l.tops).toEqual([...l.tops].sort((x, y) => x - y));
    expect(l.tops[0]).toBe(0);
  });
  it("nhiều ngăn trong khung thấp (6 ngăn, 445px): ngăn giá chiếm phần lớn và tổng các ngăn đúng bằng khung, nên chú giải không lệch", () => {
    const six = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, collapsed: false }));
    for (const total of [445, 330, 700, 1000]) {
      const l = layoutPanes(total, six, null), avail = total - AXIS_H;
      expect(l.heights.reduce((x, y) => x + y, 0) + six.length).toBe(avail);
      expect(l.heights[0]).toBeGreaterThanOrEqual(Math.min(MIN_PRICE_H, avail));
      l.heights.slice(1).forEach((h) => expect(h).toBeGreaterThanOrEqual(HARD_MIN_PANE_H));
    }
    const l = layoutPanes(445, six, null);
    expect(l.heights[0]! / (445 - AXIS_H)).toBeGreaterThan(0.4); // ngăn giá không bị ép còn vài chục px như trước
  });
});
