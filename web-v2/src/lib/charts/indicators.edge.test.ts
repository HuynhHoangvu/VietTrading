/** Bài toán biên, cùng quy tắc và cùng số với tests/test_analysis_vs_libs.py (Python): chuỗi ngắn, chu kỳ 1, giá phẳng, volume 0, giá trị thiếu (null/NaN), nến thiếu theo thời gian. */
import { describe, expect, it } from "vitest";
import { atr, bollinger, cci, ema, obv, psar, rsi, sma, stoch, supertrend, vwap, vwma, wma } from "./indicators";

const N = (n: number, v: number) => new Array(n).fill(v);
const nulls = (n: number) => new Array(n).fill(null);

describe("chuỗi ngắn hơn chu kỳ: toàn null, không ném", () => {
  const c = [1, 2, 3, 4, 5];
  it("mọi chỉ báo", () => {
    for (const out of [sma(c, 10), ema(c, 10), wma(c, 10), rsi(c, 10), vwma(c, c, 10), atr(c, c, c, 10), cci(c, c, c, 10), bollinger(c, 10).mid, stoch(c, c, c, 10, 1, 1).k, supertrend(c, c, c, 10).line]) expect(out).toEqual(nulls(5));
    expect(psar([1], [1])).toEqual([null]); expect(obv([1], [1])).toEqual([null]); expect(vwap([0], [1], [1], [1], [1])).toEqual([1]);
  });
});

describe("chu kỳ 1", () => {
  const c = [3, 5, 4, 8], h = [4, 6, 5, 9], l = [2, 4, 3, 7];
  it("SMA/EMA/WMA/VWMA/Bollinger trả đúng giá; ATR = TR; RSI 100/0/100", () => {
    expect(sma(c, 1)).toEqual(c); expect(ema(c, 1)).toEqual(c); expect(wma(c, 1)).toEqual(c); expect(vwma(c, [1, 1, 1, 1], 1)).toEqual(c);
    expect(bollinger(c, 1)).toEqual({ mid: c, upper: c, lower: c });
    expect(atr(c, c, c, 1)).toEqual([0, 2, 1, 4]);
    expect(rsi(c, 1)).toEqual([null, 100, 0, 100]);
    expect(cci(h, l, c, 1)).toEqual(nulls(4));
    expect(stoch(h, l, c, 1, 1, 1).k).toEqual([50, 50, 50, 50]);
  });
  it("chu kỳ sai (0, âm, số lẻ) ném RangeError, giống ValueError của Python", () => {
    for (const bad of [0, -1, 2.5]) for (const f of [() => sma([1], bad), () => wma([1], bad), () => cci([1], [1], [1], bad), () => stoch([1], [1], [1], bad), () => atr([1], [1], [1], bad)]) expect(f).toThrow(RangeError);
  });
});

describe("giá phẳng và volume 0", () => {
  const f = N(30, 5), z = N(30, 0);
  it("RSI phẳng = 50; Bollinger co về giữa; ATR 0; Supertrend và SAR đứng yên", () => {
    expect(rsi(f, 14)[14]).toBe(50);
    const b = bollinger(f, 20); expect(b.upper[19]).toBe(5); expect(b.lower[19]).toBe(5);
    expect(atr(f, f, f, 14).slice(13)).toEqual(N(17, 0));
    expect(supertrend(f, f, f, 10).line.slice(9)).toEqual(N(21, 5));
    expect(psar(f, f).slice(1).every((x) => x === 5)).toBe(true);
  });
  it("chia cho 0 cho null: CCI, Stochastic, VWMA volume 0, VWAP volume 0", () => {
    expect(cci(f, f, f, 20)).toEqual(nulls(30)); expect(stoch(f, f, f, 14, 3, 3).k).toEqual(nulls(30));
    expect(vwma(f, z, 5)).toEqual(nulls(30)); expect(vwap(Array.from({ length: 30 }, (_, i) => i), f, f, f, z)).toEqual(nulls(30));
  });
  it("OBV giá không đổi đứng yên ở 0", () => expect(obv(f, N(30, 7))).toEqual([null, ...N(29, 0)]));
});

describe("giá trị thiếu (null, NaN, vô cực): nến đó null và chỉ báo khởi động lại", () => {
  const c = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const gapped = c.map((x, i) => (i === 5 ? null : x)), nan = c.map((x, i) => (i === 5 ? NaN : x)), inf = c.map((x, i) => (i === 5 ? Infinity : x));
  it("SMA(3) giống nhau với null/NaN/vô cực", () => {
    const want = [null, null, 2, 3, 4, null, null, null, 8, 9];
    expect(sma(gapped, 3)).toEqual(want); expect(sma(nan, 3)).toEqual(want); expect(sma(inf, 3)).toEqual(want);
  });
  it("EMA và RSI: đoạn sau khoảng trống tính như chuỗi mới", () => {
    expect(ema(gapped, 3)).toEqual([null, null, 2, 3, 4, null, null, null, 8, 9]);
    const tail = rsi([...c.slice(6), 1, 1, 1], 3);
    expect(rsi([...gapped, 1, 1, 1], 3).slice(6)).toEqual(tail);
  });
  it("ATR và OBV khởi động lại", () => {
    expect(atr(gapped, gapped, gapped, 2)[5]).toBeNull();
    const o = obv(gapped, N(10, 1)); expect(o[5]).toBeNull(); expect(o[6]).toBeNull(); expect(o[7]).toBe(1);
  });
  it("cột không cùng độ dài thì ném", () => expect(() => vwma([1, 2, 3], [1, 2], 2)).toThrow(RangeError));
});

describe("thiếu nến theo thời gian", () => {
  it("chỉ báo coi các nến còn lại là liên tiếp, giống chuỗi đã bỏ nến (engine.validate chặn dữ liệu có lỗ)", () => {
    const c = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(sma([...c.slice(0, 3), ...c.slice(4)], 3)).toEqual(sma([1, 2, 3, 5, 6, 7, 8], 3));
    const t = [0, 3600, 7200, 14400, 18000, 21600, 25200, 28800];
    expect(vwap(t, c, c, c, N(8, 1))[7]).toBe(c.reduce((a, b) => a + b, 0) / 8);
  });
  it("VWAP reset mỗi ngày UTC", () => expect(vwap([86400 - 3600, 86400, 86400 + 3600], [10, 20, 40], [10, 20, 40], [10, 20, 40], [1, 1, 1])).toEqual([10, 20, 30]));
});

describe("SAR và Supertrend", () => {
  it("SAR không nằm trong thân nến của chính nó và đảo chiều ít nhất một lần", () => {
    const n = 120, h = Array.from({ length: n }, (_, i) => 100 + Math.sin(i / 7) * 10 + 1), l = h.map((x) => x - 2), out = psar(h, l);
    for (let i = 1; i < n; i++) { expect(out[i]).not.toBeNull(); expect(out[i]! > l[i]! && out[i]! < h[i]!).toBe(false); }
    expect(out.some((x, i) => x! > h[i]!) && out.some((x, i) => x! < l[i]!)).toBe(true);
  });
  it("Supertrend: hướng đầu +1, tăng thì đường nằm dưới giá đóng", () => {
    const n = 120, c = Array.from({ length: n }, (_, i) => 100 + Math.sin(i / 7) * 10), h = c.map((x) => x + 1), l = c.map((x) => x - 1);
    const s = supertrend(h, l, c, 10, 3);
    expect(s.dir.slice(0, 9)).toEqual(nulls(9)); expect(s.dir[9]).toBe(1);
    for (let i = 9; i < n; i++) expect(s.dir[i] === -1).toBe(s.line[i]! < c[i]!);
    expect(new Set(s.dir.slice(9)).size).toBe(2);
  });
});
