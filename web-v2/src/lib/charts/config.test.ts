import { describe, expect, it } from "vitest";
import { CATALOG, computeIndicator, DEFAULT_PREFS, ENGINE_PIVOT_AVAILABLE, indLabel, isListed, sanitizePrefs, validateParams, type IndConfig, type IndKind } from "./config";
import type { Bar } from "./indicators";
import { isVerified, VERIFICATION } from "./verified";

const bars = (cl: number[]): Bar[] => cl.map((c, i) => ({ time: 1000 + i * 60, open: c, high: c, low: c, close: c, volume: 10 + i }));
const cfg = (kind: IndConfig["kind"], params: IndConfig["params"]): IndConfig => ({ id: kind, kind, params, color: "series-8", visible: true });

describe("tham số chỉ báo", () => {
  it("chấp nhận mặc định, từ chối ngoài khoảng, số lẻ, MACD nhanh >= chậm", () => {
    for (const k of Object.keys(CATALOG) as (keyof typeof CATALOG)[]) expect(validateParams(k, CATALOG[k].defaults)).toBeNull();
    expect(validateParams("ema", { period: 1 })).toMatch(/từ 2/);
    expect(validateParams("ema", { period: 20.5 })).toMatch(/nguyên/);
    expect(validateParams("macd", { fast: 26, slow: 12, signal: 9 })).toMatch(/nhanh/);
    expect(validateParams("bb", { period: 20, k: 9 })).toMatch(/0.5 đến 5/);
  });
  it("nhãn chỉ báo", () => { expect(indLabel(cfg("ema", { period: 20 }))).toBe("EMA(20)"); expect(indLabel(cfg("macd", { fast: 12, slow: 26, signal: 9 }))).toBe("MACD(12,26,9)"); });
  it("nhãn đã kiểm chứng khớp registry sinh từ test đối chiếu: true khi và chỉ khi có >= 2 nguồn độc lập đạt dung sai", () => {
    for (const k of Object.keys(CATALOG) as (keyof typeof CATALOG)[]) {
      const e = VERIFICATION[k];
      expect(e, `${k} thiếu trong verification.generated.json (chạy UPDATE_VERIFICATION=1 npx vitest run verification)`).toBeDefined();
      const proven = e!.sources.length >= 2 && e!.sources.every((s) => s.maxDev <= s.tol && s.points > 100);
      expect(CATALOG[k].verified, k).toBe(proven);
      expect(isVerified(k), k).toBe(proven);
    }
  });
  it("chỉ báo chưa kiểm chứng không bao giờ được liệt kê hay nạp lại từ cấu hình lưu", () => {
    for (const k of Object.keys(CATALOG) as IndKind[]) expect(isListed(k), k).toBe(CATALOG[k].available && isVerified(k));
    expect(isListed("sr")).toBe(false);
  });
  it("mục pivot bị ẩn khi engine chưa có và không có nhãn kiểm chứng ở web", () => {
    expect(ENGINE_PIVOT_AVAILABLE).toBe(false);
    expect(CATALOG.sr.available).toBe(false);
    expect(CATALOG.sr.verified).toBe(false);
  });
  it("chỉ báo mới: tham số mặc định hợp lệ, SAR bước đầu không vượt mức tối đa", () => {
    expect(validateParams("sar", { step: 0.3, inc: 0.02, max: 0.2 })).toMatch(/gia tốc/);
    expect(validateParams("supertrend", { period: 1, factor: 3 })).toMatch(/từ 2/);
    expect(indLabel(cfg("supertrend", { period: 10, factor: 3 }))).toBe("ST(10,3)");
    expect(indLabel(cfg("stoch", { k: 14, smooth: 3, d: 3 }))).toBe("STOCH(14,3,3)");
  });
});

describe("tính chỉ báo trên nến", () => {
  it("SMA(3) của 1..5: null, null, 2, 3, 4", () => expect(computeIndicator(cfg("sma", { period: 3 }), bars([1, 2, 3, 4, 5])).lines[0]!.values).toEqual([null, null, 2, 3, 4]));
  it("EMA(3) của 1..5 (hạt giống SMA=2, alpha 0.5): 2, 3, 4", () => expect(computeIndicator(cfg("ema", { period: 3 }), bars([1, 2, 3, 4, 5])).lines[0]!.values).toEqual([null, null, 2, 3, 4]));
  it("Volume theo hợp đồng và theo giá trị", () => {
    const b = bars([2, 4]);
    expect(computeIndicator(cfg("volume", { mode: 0 }), b).lines[0]!.values).toEqual([10, 11]);
    expect(computeIndicator(cfg("volume", { mode: 1 }), b).lines[0]!.values).toEqual([20, 44]);
  });
  it("Bollinger ba đường cùng độ dài; MACD hist = macd - tín hiệu", () => {
    const cl = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 3) * 5);
    expect(computeIndicator(cfg("bb", { period: 20, k: 2 }), bars(cl)).lines.map((l) => l.values.length)).toEqual([60, 60, 60]);
    const m = computeIndicator(cfg("macd", { fast: 12, slow: 26, signal: 9 }), bars(cl)).lines, i = 59;
    expect(m[0]!.values[i]).toBeCloseTo(m[1]!.values[i]! - m[2]!.values[i]!, 10);
  });
});

describe("chỉ báo mới tính được trên nến", () => {
  const cl = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 4) * 8 + i * 0.1);
  const b = cl.map((c, i) => ({ time: 86400 * 20000 + i * 3600, open: c - 0.3, high: c + 1, low: c - 1, close: c, volume: 5 + (i % 7) }));
  it("mọi chỉ báo khả dụng cho đường cùng độ dài nến và có giá trị ở cuối", () => {
    for (const k of Object.keys(CATALOG) as (keyof typeof CATALOG)[]) {
      if (!CATALOG[k].available) continue;
      const r = computeIndicator(cfg(k, CATALOG[k].defaults), b);
      expect(r.lines.length, k).toBeGreaterThan(0);
      for (const l of r.lines) { expect(l.values.length, `${k}/${l.key}`).toBe(80); expect(l.values[79], `${k}/${l.key}`).not.toBeNull(); }
    }
  });
  it("WMA(3) của 1..5 = (1*a+2*b+3*c)/6: 2.3333, 3.3333, 4.3333", () => {
    const v = computeIndicator(cfg("wma", { period: 3 }), bars([1, 2, 3, 4, 5])).lines[0]!.values;
    expect(v.slice(2).map((x) => Number(x!.toFixed(4)))).toEqual([2.3333, 3.3333, 4.3333]);
  });
});

describe("lưu và đọc cấu hình", () => {
  it("dữ liệu hỏng thì về mặc định, không ném", () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_PREFS());
    expect(sanitizePrefs({ indicators: "x" })).toEqual(DEFAULT_PREFS());
  });
  it("bỏ chỉ báo lạ, tham số sai, trùng id, mục không khả dụng (sr); sửa màu sai; bỏ trạng thái trỏ tới id không còn", () => {
    const p = sanitizePrefs({
      indicators: [
        { id: "a", kind: "ema", params: { period: 9 }, color: "đỏ", visible: false },
        { id: "a", kind: "sma", params: { period: 5 } },
        { id: "b", kind: "foo", params: {} },
        { id: "c", kind: "ema", params: { period: 0 } },
        { id: "d", kind: "sr", params: { strength: 10 } },
      ],
      collapsed: { a: true, zzz: true }, maximized: "zzz",
    });
    expect(p.indicators).toHaveLength(1);
    expect(p.indicators[0]).toMatchObject({ id: "a", params: { period: 9 }, color: "series-1", visible: false });
    expect(p.collapsed).toEqual({ a: true });
    expect(p.maximized).toBeNull();
  });
});

import { moveIndicator, removeIndicator, toggleMaximized } from "./config";
describe("thao tác cấu hình", () => {
  const base = { indicators: [cfg("ema", { period: 20 }), cfg("volume", { mode: 0 }), cfg("rsi", { period: 14 }), cfg("sma", { period: 50 })].map((c, i) => ({ ...c, id: `i${i}` })), collapsed: { i1: true }, maximized: null };
  it("đổi chỗ chỉ với chỉ báo cùng loại: RSI xuống không vượt qua EMA/SMA phủ giá", () => {
    expect(moveIndicator(base, "i2", -1).indicators.map((x) => x.id)).toEqual(["i0", "i2", "i1", "i3"]);
    expect(moveIndicator(base, "i2", 1).indicators.map((x) => x.id)).toEqual(["i0", "i1", "i2", "i3"]); // không còn ngăn riêng nào ở dưới
    expect(moveIndicator(base, "i0", 1).indicators.map((x) => x.id)).toEqual(["i3", "i1", "i2", "i0"]);
  });
  it("xoá chỉ báo dọn luôn trạng thái thu gọn và phóng to", () => {
    const m = removeIndicator(toggleMaximized(base, "i1"), "i1");
    expect(m.indicators).toHaveLength(3); expect(m.collapsed).toEqual({}); expect(m.maximized).toBeNull();
  });
});
