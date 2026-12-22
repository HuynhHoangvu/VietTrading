import { describe, expect, it } from "vitest";
import { mergeStats, stats24h, tenorTag } from "./stats";

const candles = [{ time: 1, open: "100", high: "105", low: "98", close: "102", volume: "10" }, { time: 2, open: "102", high: "110", low: "101", close: "108", volume: "20" }];
describe("stats24h từ nến", () => {
  it("thay đổi, cao, thấp, khối lượng bằng Decimal", () => { const s = stats24h(candles, "109")!; expect(s).toMatchObject({ open: "100", high: "110", low: "98", volume: "30", change: "9", changePct: "9.00" }); });
  it("không có nến thì null", () => expect(stats24h([], "1")).toBeNull());
});
describe("mergeStats: số của API thắng, nến chỉ còn cho đường mini", () => {
  const c = stats24h(candles, "109")!;
  it("có API: dùng thay đổi/cao/thấp của API, giữ series của nến", () => {
    const m = mergeStats(c, { last: "109", changePct: "-1.20", high: "120", low: "90", volume: "999", turnover: null, stale: false })!;
    expect(m).toMatchObject({ changePct: "-1.20", high: "120", low: "90", volume: "999" }); expect(m.series).toEqual(c.series);
  });
  it("API thiếu trường thì rơi về nến", () => expect(mergeStats(c, { last: null, changePct: null, high: null, low: null, volume: null, turnover: null, stale: false })!.changePct).toBe("9.00"));
  it("không có API thì giữ nguyên số từ nến", () => expect(mergeStats(c, null)).toBe(c));
  it("chỉ có API, không có nến: vẫn có số, đường mini rỗng", () => expect(mergeStats(null, { last: "5", changePct: "2.00", high: "6", low: "4", volume: "1", turnover: null, stale: false })!.series).toEqual([]));
});
describe("tenorTag", () => {
  it("vĩnh cửu", () => expect(tenorTag({ kind: "perpetual", symbol: "SOL-USD-PERP", underlying: "SOL-USD" } as never)).toBe("Vĩnh cửu"));
  it("kỳ hạn lấy đuôi symbol", () => expect(tenorTag({ kind: "dated", symbol: "XAU-USD-26Z", underlying: "XAU-USD", expiry_date: "2026-12-28" } as never)).toBe("26Z"));
});
