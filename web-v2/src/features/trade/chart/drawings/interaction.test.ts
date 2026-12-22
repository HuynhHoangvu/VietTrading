import { describe, expect, it } from "vitest";
import { createInteraction } from "./interaction";
import { ENV, GEOM, px } from "./testkit";
import type { Anchor, Drawing } from "./types";

/** Môi trường giả: pixel x = time, y = 600 - price (cùng hệ với GEOM). */
const env = { geometry: () => GEOM, toAnchor: (p: { x: number; y: number }): Anchor | null => (p.x < 0 || p.y < 0 ? null : { time: Math.round(p.x), price: 600 - p.y }), tools: () => ENV };
const make = (initial: Drawing[] = []) => { let n = 0; return createInteraction({ initial, env, newId: () => `id${++n}` }); };
const at = (time: number, price: number) => px({ time, price });
const style = { color: "brand", width: 1.5, dash: "solid" } as const;
const trend = (id = "t1"): Drawing => ({ id, tool: "trend", anchors: [{ time: 100, price: 300 }, { time: 400, price: 150 }], style });

describe("tạo hình", () => {
  it("bấm đủ số điểm thì tạo, chọn hình mới và thoát chế độ vẽ", () => {
    const c = make();
    c.selectTool("trend");
    expect(c.pointerDown(at(100, 300))).toBe(true);
    expect(c.getState().pending).toHaveLength(1);
    c.pointerMove(at(400, 150));
    expect(c.getState().preview?.anchors).toEqual([{ time: 100, price: 300 }, { time: 400, price: 150 }]);
    c.pointerDown(at(400, 150));
    const s = c.getState();
    expect(s.history.current).toEqual([{ id: "id1", tool: "trend", anchors: [{ time: 100, price: 300 }, { time: 400, price: 150 }], style }]);
    expect([s.selected, s.tool, s.pending.length, s.preview]).toEqual(["id1", "", 0, null]);
  });
  it("công cụ ghi chú cần nội dung mới nhận cú bấm", () => {
    const c = make();
    c.selectTool("text");
    expect(c.pointerDown(at(100, 300))).toBe(false);
    c.setText("  hỗ trợ  ");
    expect(c.pointerDown(at(100, 300))).toBe(true);
    expect(c.getState().history.current[0]!.text).toBe("hỗ trợ");
  });
  it("Esc huỷ khi đang vẽ dở rồi mới bỏ chọn", () => {
    const c = make([trend()]);
    c.selectTool("channel"); c.pointerDown(at(100, 300));
    expect(c.key({ key: "Escape" })).toBe(true);
    expect([c.getState().tool, c.getState().pending.length]).toEqual(["", 0]);
    expect(c.key({ key: "Escape" })).toBe(false);
  });
  it("bấm ngoài vùng giá (toạ độ âm) không tạo gì", () => {
    const c = make(); c.selectTool("horizontal");
    expect(c.pointerDown({ x: -5, y: 10 })).toBe(false);
    expect(c.getState().history.current).toHaveLength(0);
  });
});

describe("chọn", () => {
  it("bấm vào hình thì chọn, bấm ra ngoài thì bỏ chọn và để biểu đồ cuộn", () => {
    const c = make([trend()]);
    expect(c.pointerDown(at(250, 225))).toBe(true); // giữa đường
    c.pointerUp();
    expect(c.getState().selected).toBe("t1");
    expect(c.pointerDown(at(700, 500))).toBe(false);
    expect(c.getState().selected).toBe("");
  });
  it("hình ẩn và toàn bộ khi bật chế độ ẩn thì không chạm được", () => {
    const c = make([{ ...trend(), hidden: true }]);
    expect(c.pointerDown(at(250, 225))).toBe(false);
    const d = make([trend()]); d.setVisible(false);
    expect(d.pointerDown(at(250, 225))).toBe(false);
  });
});
