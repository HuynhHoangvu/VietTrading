import { describe, expect, it } from "vitest";
import { applyCandle, mergeTick, prependBars } from "./candles";
import type { Bar } from "./indicators";

const bar = (time: number, o: number, h: number, l: number, c: number, v = 0): Bar => ({ time, open: o, high: h, low: l, close: c, volume: v });
const T0 = 1_700_000_040; // chia hết 60

describe("mergeTick", () => {
  const base = [bar(T0 - 60, 10, 12, 9, 11), bar(T0, 11, 13, 10, 12, 5)];
  it("cùng nến: cập nhật close, mở rộng high/low, giữ open và volume", () => {
    const r = mergeTick(base, 14, (T0 + 30) * 1000, "1m");
    expect(r).toHaveLength(2);
    expect(r[1]).toEqual(bar(T0, 11, 14, 10, 14, 5));
    expect(mergeTick(r, 8, (T0 + 31) * 1000, "1m")[1]).toEqual(bar(T0, 11, 14, 8, 8, 5));
  });
  it("sang phút mới: thêm nến, open=high=low=close=giá tick", () => {
    const r = mergeTick(base, 12.5, (T0 + 60) * 1000, "1m");
    expect(r).toHaveLength(3);
    expect(r[2]).toEqual(bar(T0 + 60, 12.5, 12.5, 12.5, 12.5, 0));
  });
  it("không sửa mảng gốc; tick cũ hơn nến cuối bị bỏ", () => {
    const r = mergeTick(base, 99, (T0 - 10) * 1000, "1m");
    expect(r).toBe(base);
    mergeTick(base, 99, (T0 + 1) * 1000, "1m");
    expect(base[1]!.high).toBe(13);
  });
  it("khung 1h gom theo mốc giờ UTC; giá hỏng bị bỏ; dãy rỗng tạo nến đầu", () => {
    const h = 1_700_002_800; // chia hết 3600
    expect(mergeTick([], 5, (h + 1799) * 1000, "1h")[0]!.time).toBe(h);
    expect(mergeTick(base, NaN, T0 * 1000, "1m")).toBe(base);
  });
});
describe("applyCandle / prependBars", () => {
  it("nến cùng time thay thế, nến mới nối đuôi", () => {
    const bars = [bar(1, 1, 1, 1, 1), bar(2, 2, 2, 2, 2)];
    expect(applyCandle(bars, bar(2, 2, 3, 2, 3))[1]!.close).toBe(3);
    expect(applyCandle(bars, bar(3, 3, 3, 3, 3))).toHaveLength(3);
    expect(applyCandle(bars, bar(0, 0, 0, 0, 0))).toBe(bars);
  });
  it("nối nến cũ: bỏ trùng, giữ thứ tự", () => {
    const r = prependBars([bar(3, 1, 1, 1, 1), bar(4, 1, 1, 1, 1)], [bar(1, 1, 1, 1, 1), bar(2, 1, 1, 1, 1), bar(3, 9, 9, 9, 9)]);
    expect(r.map((b) => b.time)).toEqual([1, 2, 3, 4]);
    expect(r[2]!.open).toBe(1);
  });
});
