import { describe, expect, it } from "vitest";
import { createInteraction } from "./interaction";
import { ENV, GEOM, px } from "./testkit";
import type { Anchor, Drawing } from "./types";

const env = { geometry: () => GEOM, toAnchor: (p: { x: number; y: number }): Anchor | null => (p.x < 0 || p.y < 0 ? null : { time: Math.round(p.x), price: 600 - p.y }), tools: () => ENV };
const make = (initial: Drawing[]) => { let n = 0; return createInteraction({ initial, env, newId: () => `id${++n}` }); };
const at = (time: number, price: number) => px({ time, price });
const style = { color: "brand", width: 1.5, dash: "solid" } as const;
const trend = (extra: Partial<Drawing> = {}): Drawing => ({ id: "t1", tool: "trend", anchors: [{ time: 100, price: 300 }, { time: 400, price: 150 }], style, ...extra });
const anchorsOf = (c: ReturnType<typeof make>) => c.getState().history.current[0]!.anchors;

describe("kéo neo và thân", () => {
  it("kéo neo đổi đúng (time, price) theo toạ độ, một bước hoàn tác cho cả lần kéo", () => {
    const c = make([trend()]);
    expect(c.pointerDown(at(400, 150))).toBe(true);
    c.pointerMove(at(450, 130)); c.pointerMove(at(500, 100));
    c.pointerUp();
    expect(anchorsOf(c)).toEqual([{ time: 100, price: 300 }, { time: 500, price: 100 }]);
    expect(c.getState().history.past).toHaveLength(1);
    c.undo();
    expect(anchorsOf(c)).toEqual([{ time: 100, price: 300 }, { time: 400, price: 150 }]);
  });
  it("kéo thân dời cả hình theo cùng một độ lệch", () => {
    const c = make([trend()]);
    c.pointerDown(at(250, 225));
    c.pointerMove(at(270, 245)); // +20 giây, +20 giá
    c.pointerUp();
    expect(anchorsOf(c)).toEqual([{ time: 120, price: 320 }, { time: 420, price: 170 }]);
  });
  it("bấm rồi thả không dịch chuyển thì không thêm bước hoàn tác", () => {
    const c = make([trend()]);
    c.pointerDown(at(250, 225)); c.pointerUp();
    expect(c.getState().history.past).toHaveLength(0);
  });
  it("hình khoá không kéo được nhưng vẫn chọn được", () => {
    const c = make([trend({ locked: true })]);
    expect(c.pointerDown(at(400, 150))).toBe(true);
    c.pointerMove(at(500, 100)); c.pointerUp();
    expect(c.getState().selected).toBe("t1");
    expect(anchorsOf(c)[1]).toEqual({ time: 400, price: 150 });
  });
  it("neo của hình đang chọn được ưu tiên dù hình khác nằm đè", () => {
    const other: Drawing = { id: "t2", tool: "trend", anchors: [{ time: 400, price: 150 }, { time: 700, price: 50 }], style };
    const c = make([trend(), other]);
    c.select("t1");
    c.pointerDown(at(400, 150)); c.pointerMove(at(420, 150)); c.pointerUp();
    expect(c.getState().history.current[0]!.anchors[1]!.time).toBe(420);
    expect(c.getState().history.current[1]!.anchors[0]!.time).toBe(400);
  });
  it("kéo neo ngoài vùng giá bị bỏ qua, không hỏng hình", () => {
    const c = make([trend()]);
    c.pointerDown(at(400, 150)); c.pointerMove({ x: -10, y: 50 }); c.pointerUp();
    expect(anchorsOf(c)[1]).toEqual({ time: 400, price: 150 });
  });
  it("Esc khi đang kéo trả hình về chỗ cũ", () => {
    const c = make([trend()]);
    c.pointerDown(at(400, 150)); c.pointerMove(at(500, 100));
    expect(c.key({ key: "Escape" })).toBe(true);
    expect(anchorsOf(c)[1]).toEqual({ time: 400, price: 150 });
    expect(c.getState().history.past).toHaveLength(0);
  });
});

describe("phím tắt", () => {
  it("Delete xoá hình đang chọn; hình khoá thì không xoá", () => {
    const c = make([trend()]);
    c.select("t1");
    expect(c.key({ key: "Delete" })).toBe(true);
    expect(c.getState().history.current).toHaveLength(0);
    const d = make([trend({ locked: true })]); d.select("t1");
    expect(d.key({ key: "Delete" })).toBe(false);
    expect(d.getState().history.current).toHaveLength(1);
  });
  it("Delete khi không chọn gì thì không làm gì", () => { expect(make([trend()]).key({ key: "Delete" })).toBe(false); });
  it("Ctrl+Z hoàn tác, Ctrl+Shift+Z và Ctrl+Y làm lại", () => {
    const c = make([trend()]); c.select("t1"); c.key({ key: "Delete" });
    expect(c.key({ key: "z", ctrlKey: true })).toBe(true);
    expect(c.getState().history.current).toHaveLength(1);
    c.key({ key: "Z", ctrlKey: true, shiftKey: true });
    expect(c.getState().history.current).toHaveLength(0);
    c.key({ key: "z", ctrlKey: true }); c.key({ key: "z", ctrlKey: true, shiftKey: true }); c.key({ key: "z", ctrlKey: true });
    c.key({ key: "y", ctrlKey: true });
    expect(c.getState().history.current).toHaveLength(0);
  });
});

describe("thuộc tính, ẩn, khoá, nhân bản", () => {
  it("đổi màu, độ dày, kiểu nét, khoá, ẩn qua patch; hoàn tác được", () => {
    const c = make([trend()]);
    c.patch("t1", { style: { color: "up", width: 3, dash: "dashed" } });
    c.patch("t1", { locked: true }); c.patch("t1", { hidden: true });
    expect(c.getState().history.current[0]).toMatchObject({ style: { color: "up", width: 3, dash: "dashed" }, locked: true, hidden: true });
    c.patch("t1", { locked: false, hidden: false });
    expect(c.getState().history.current[0]).not.toHaveProperty("locked");
    c.undo();
    expect(c.getState().history.current[0]!.locked).toBe(true);
  });
  it("gõ nhãn liên tiếp gộp thành một bước hoàn tác", () => {
    const c = make([trend()]);
    for (const t of ["a", "ab", "abc"]) c.patch("t1", { text: t }, true);
    expect(c.getState().history.past).toHaveLength(1);
    expect(c.getState().history.current[0]!.text).toBe("abc");
  });
  it("nhân bản tạo hình mới lệch một đoạn, chọn hình mới, bỏ khoá và ẩn", () => {
    const c = make([trend({ locked: true })]);
    const id = c.duplicate("t1");
    const s = c.getState();
    expect(id).toBe("id1");
    expect(s.selected).toBe("id1");
    expect(s.history.current).toHaveLength(2);
    expect(s.history.current[1]!.locked).toBeUndefined();
    expect(s.history.current[1]!.anchors[0]).toEqual({ time: 200, price: 270 });
  });
  it("xoá bằng remove cập nhật vùng chọn", () => {
    const c = make([trend()]); c.select("t1"); c.remove("t1");
    expect(c.getState().selected).toBe("");
  });
});
