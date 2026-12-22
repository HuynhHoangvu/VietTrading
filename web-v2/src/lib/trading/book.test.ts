import { describe, expect, it } from "vitest";
import { buyRatio, groupLevels, groupSteps, withTotals } from "./book";

describe("sổ lệnh", () => {
  it("gộp theo bước 0.5: bán làm tròn lên, mua làm tròn xuống, cộng khối lượng", () => {
    expect(groupLevels([{ price: "100.10", size: "1" }, { price: "100.40", size: "2" }, { price: "100.60", size: "4" }], "0.5", "ask")).toEqual([{ price: "100.5", size: "3" }, { price: "101.0", size: "4" }]);
    expect(groupLevels([{ price: "99.90", size: "1" }, { price: "99.60", size: "2" }, { price: "99.40", size: "4" }], "0.5", "bid")).toEqual([{ price: "99.5", size: "3" }, { price: "99.0", size: "4" }]);
  });
  it("tổng luỹ kế và độ sâu so với tổng lớn nhất", () => {
    const r = withTotals([{ price: "1", size: "1" }, { price: "2", size: "3" }]);
    expect(r.map((x) => x.total)).toEqual(["1", "4"]); expect(r.map((x) => x.depth)).toEqual([0.25, 1]);
  });
  it("tỉ lệ mua/bán: mua 61 trên 100", () => {
    expect(buyRatio([{ price: "1", size: "61" }], [{ price: "2", size: "39" }])).toBe(61);
    expect(buyRatio([], [])).toBeNull();
  });
  it("bước gộp là bội của tick", () => expect(groupSteps("0.05")).toEqual(["0.05", "0.10", "0.25", "0.50", "2.50", "5.00"]));
});
