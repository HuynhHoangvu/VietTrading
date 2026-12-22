import { describe, expect, it } from "vitest";
import { createInteraction } from "./interaction";
import { levelsOf, metrics, snapTick } from "./position";
import { getTool } from "./registry";
import { ENV, GEOM, px, sampleDrawing } from "./testkit";
import type { Anchor, Drawing } from "./types";

const long = getTool("long-position")!, short = getTool("short-position")!;
const pos = (tool: "long-position" | "short-position", entry: number, tp: number, sl: number, t0 = 100, t1 = 400): Drawing =>
  ({ id: "p", tool, anchors: [{ time: t0, price: entry }, { time: t1, price: tp }, { time: t1, price: sl }], style: { ...getTool(tool)!.defaultStyle } });
const prices = (d: Drawing | null) => d && { entry: d.anchors[0]!.price, tp: d.anchors[1]!.price, sl: d.anchors[2]!.price };

describe("số liệu hình học (tính tay)", () => {
  it("mua: vào 100, cắt lỗ 95, chốt lời 115 thì lời 15 (15%), lỗ 5 (5%), R:R 3", () => {
    expect(metrics("buy", { entry: 100, sl: 95, tp: 115 })).toEqual({ reward: 15, risk: 5, rewardPct: 15, riskPct: 5, rr: 3 });
  });
  it("bán: vào 100, cắt lỗ 104, chốt lời 92 thì lời 8 (8%), lỗ 4 (4%), R:R 2", () => {
    expect(metrics("sell", { entry: 100, sl: 104, tp: 92 })).toEqual({ reward: 8, risk: 4, rewardPct: 8, riskPct: 4, rr: 2 });
  });
  it("sai phía hoặc giá không dương thì null", () => {
    expect(metrics("buy", { entry: 100, sl: 101, tp: 110 })).toBeNull();
    expect(metrics("buy", { entry: 100, sl: 95, tp: 99 })).toBeNull();
    expect(metrics("sell", { entry: 100, sl: 96, tp: 90 })).toBeNull();
    expect(metrics("buy", { entry: 0, sl: -1, tp: 1 })).toBeNull();
  });
  it("làm tròn theo tick", () => {
    expect(snapTick(100.1, 0.25)).toBe(100);
    expect(snapTick(100.13, 0.25)).toBe(100.25);
    expect(snapTick(0.30000000000000004, 0.1)).toBe(0.3);
    expect(snapTick(65432.17, 0.5)).toBe(65432);
  });
});

describe("tạo bằng một cú bấm", () => {
  it("mua: cắt lỗ dưới, chốt lời trên, R:R mặc định 2, hộp rộng 3 đơn vị thời gian", () => {
    const d = sampleDrawing(long);
    expect(prices(d)).toEqual({ entry: 300, tp: 360, sl: 270 });
    expect(metrics("buy", levelsOf(d)!)!.rr).toBe(2);
    expect(d.anchors[1]!.time).toBe(d.anchors[2]!.time);
    expect(d.anchors[1]!.time).toBe(100 + 3 * ENV.unit.time);
  });
  it("bán: ngược lại", () => { expect(prices(sampleDrawing(short))).toEqual({ entry: 300, tp: 240, sl: 330 }); });
  it("giá quá thấp để đặt cắt lỗ (bán thì chốt lời) dương thì từ chối", () => {
    const clicks = [{ time: 100, price: 50 }];
    expect(short.constrain!({ ...pos("short-position", 50, 0, 0), anchors: short.expand!(clicks, ENV)! }, "create", ENV)).toBeNull();
  });
});

describe("chặn phía sai khi kéo", () => {
  const drag = (tool: typeof long, d: Drawing, index: number, price: number, time?: number) => {
    const a = d.anchors.map((x, i) => (i === index ? { time: time ?? x.time, price } : x));
    return tool.constrain!({ ...d, anchors: a }, { index }, ENV);
  };
  const L = pos("long-position", 100, 120, 90), S = pos("short-position", 100, 80, 110);
  it("mua: cắt lỗ kéo lên quá giá vào bị kẹp ở dưới giá vào một tick", () => { expect(prices(drag(long, L, 2, 105))!.sl).toBe(99.5); });
  it("mua: chốt lời kéo xuống dưới giá vào bị kẹp trên giá vào một tick", () => { expect(prices(drag(long, L, 1, 90))!.tp).toBe(100.5); });
  it("mua: giá vào kéo vượt chốt lời hoặc cắt lỗ bị kẹp giữa hai mức", () => {
    expect(prices(drag(long, L, 0, 130))!.entry).toBe(119.5);
    expect(prices(drag(long, L, 0, 50))!.entry).toBe(90.5);
  });
  it("bán: đối xứng", () => {
    expect(prices(drag(short, S, 2, 95))!.sl).toBe(100.5);
    expect(prices(drag(short, S, 1, 120))!.tp).toBe(99.5);
    expect(prices(drag(short, S, 0, 70))!.entry).toBe(80.5);
    expect(prices(drag(short, S, 0, 200))!.entry).toBe(109.5);
  });
  it("làm tròn theo tick khi kéo", () => { expect(prices(drag(long, L, 1, 123.37))!.tp).toBe(123.5); });
  it("kéo mép phải chốt lời hoặc cắt lỗ đổi mép chung của cả hai hộp; không lùi qua điểm vào", () => {
    const a = drag(long, L, 1, 120, 600)!; expect(a.anchors[1]!.time).toBe(600); expect(a.anchors[2]!.time).toBe(600);
    const b = drag(long, L, 2, 90, 50)!; expect(b.anchors[1]!.time).toBeGreaterThan(100); expect(b.anchors[1]!.time).toBe(b.anchors[2]!.time);
  });
  it("kéo thân giữ nguyên khoảng cách, làm tròn theo tick, từ chối nếu giá thành âm", () => {
    const moved = long.constrain!({ ...L, anchors: L.anchors.map((a) => ({ time: a.time + 30, price: a.price + 7.3 })) }, "body", ENV)!;
    expect(prices(moved)).toEqual({ entry: 107.5, tp: 127.5, sl: 97.5 });
    expect(long.constrain!({ ...L, anchors: L.anchors.map((a) => ({ ...a, price: a.price - 95 })) }, "body", ENV)).toBeNull();
  });
});

describe("hình lưu bị sai phía", () => {
  it("valid() loại hình mua có cắt lỗ trên giá vào và hình có hai mép phải lệch nhau", () => {
    expect(long.valid!(pos("long-position", 100, 120, 90))).toBe(true);
    expect(long.valid!(pos("long-position", 100, 120, 110))).toBe(false);
    expect(short.valid!(pos("short-position", 100, 120, 90))).toBe(false);
    const skew = pos("long-position", 100, 120, 90); skew.anchors[2] = { time: 401, price: 90 };
    expect(long.valid!(skew)).toBe(false);
  });
});

describe("toOrder (cho nút Đặt theo hình)", () => {
  it("trả phía, giá vào, cắt lỗ, chốt lời; sai phía thì null", () => {
    expect(long.toOrder!(pos("long-position", 100, 120, 90))).toEqual({ side: "buy", price: 100, sl: 90, tp: 120 });
    expect(short.toOrder!(pos("short-position", 100, 80, 110))).toEqual({ side: "sell", price: 100, sl: 110, tp: 80 });
    expect(long.toOrder!(pos("long-position", 100, 90, 120))).toBeNull();
  });
});

describe("tương tác: kéo cạnh trên biểu đồ", () => {
  const env = { geometry: () => GEOM, toAnchor: (p: { x: number; y: number }): Anchor | null => (p.x < 0 || p.y < 0 ? null : { time: Math.round(p.x), price: 600 - p.y }), tools: () => ENV };
  it("tạo vị thế mua bằng một cú bấm rồi kéo cạnh cắt lỗ: chỉ giá đổi, kẹp phía, một bước hoàn tác", () => {
    const c = createInteraction({ initial: [], env, newId: () => "p1" });
    c.selectTool("long-position");
    expect(c.pointerDown(px({ time: 100, price: 300 }))).toBe(true);
    expect(c.getState().history.current).toHaveLength(1);
    const d0 = c.getState().history.current[0]!;
    // cạnh cắt lỗ ở giá 270; giữa hộp theo x
    const mid = { x: 400, y: 600 - 270 };
    c.pointerDown(mid); c.pointerMove({ x: 460, y: 600 - 200 }); c.pointerUp();
    const d1 = c.getState().history.current[0]!;
    expect(d1.anchors[2]).toEqual({ time: d0.anchors[2]!.time, price: 200 });
    expect(d1.anchors[1]).toEqual(d0.anchors[1]);
    c.pointerDown({ x: 400, y: 600 - 200 }); c.pointerMove({ x: 400, y: 600 - 350 }); c.pointerUp(); // kéo lên trên giá vào
    expect(c.getState().history.current[0]!.anchors[2]!.price).toBe(299.5);
    expect(c.getState().history.past).toHaveLength(3);
  });
});
