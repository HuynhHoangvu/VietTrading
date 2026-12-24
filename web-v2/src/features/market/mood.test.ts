import { describe, expect, it } from "vitest";
import { mood } from "./stats";

describe("mood (RSI 14 khung 1 giờ)", () => {
  it("chỉ giảm: RSI = 0 -> Sợ hãi", () => {
    const m = mood(Array.from({ length: 25 }, (_, i) => 100 - i));
    expect(m).toEqual({ rsi: 0, tone: "fear", label: "Sợ hãi" });
  });
  it("chỉ tăng: RSI = 100 -> Tham lam", () => {
    const m = mood(Array.from({ length: 25 }, (_, i) => 100 + i));
    expect(m).toEqual({ rsi: 100, tone: "greed", label: "Tham lam" });
  });
  it("giá phẳng: RSI = 50 -> Trung tính (quy ước của hàm RSI)", () => {
    expect(mood(Array(25).fill(5))).toEqual({ rsi: 50, tone: "neutral", label: "Trung tính" });
  });
  it("đi ngang xen kẽ -> Trung tính", () => {
    const m = mood(Array.from({ length: 25 }, (_, i) => 100 + (i % 2)));
    expect(m?.label).toBe("Trung tính");
  });
  it("không đủ 15 điểm thì không có (không bịa số)", () => {
    expect(mood(Array.from({ length: 14 }, (_, i) => 100 + i))).toBeNull();
    expect(mood([])).toBeNull();
  });
});
