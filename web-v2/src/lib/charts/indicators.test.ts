import { describe, expect, it } from "vitest";
import { bollinger, ema, macd, rsi, sma, volumeSeries } from "./indicators";

const close = (a: (number | null)[], b: (number | null)[], digits = 4) => {
  expect(a.length).toBe(b.length);
  a.forEach((x, i) => { if (b[i] === null) expect(x, `i=${i}`).toBeNull(); else expect(x, `i=${i}`).toBeCloseTo(b[i]!, digits); });
};

describe("SMA", () => {
  it("[1..5], n=3 -> trung bình 3 phiên: (1+2+3)/3=2, (2+3+4)/3=3, (3+4+5)/3=4", () => {
    close(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  });
  it("dữ liệu ngắn hơn chu kỳ -> toàn null", () => { close(sma([1, 2], 3), [null, null]); });
  it("giá phẳng -> bằng chính giá", () => { close(sma([7, 7, 7, 7], 2), [null, 7, 7, 7]); });
});

describe("EMA", () => {
  it("[2,4,6,8,7], n=3: hạt giống (2+4+6)/3=4; a=0.5; 0.5*8+0.5*4=6; 0.5*7+0.5*6=6.5", () => {
    close(ema([2, 4, 6, 8, 7], 3), [null, null, 4, 6, 6.5]);
  });
  it("ngắn hơn chu kỳ -> null; giá phẳng -> phẳng", () => {
    close(ema([1, 2], 3), [null, null]);
    close(ema([5, 5, 5, 5], 2), [null, 5, 5, 5]);
  });
});

describe("Bollinger", () => {
  it("[1,2,3,4], n=3, k=2: cửa sổ [1,2,3] tb 2, phương sai tổng thể (1+0+1)/3=2/3, sd=0.8165; trên=2+1.633=3.633, dưới=0.367; cửa sổ kế tb 3", () => {
    const b = bollinger([1, 2, 3, 4], 3, 2);
    close(b.mid, [null, null, 2, 3]);
    close(b.upper, [null, null, 3.63299, 4.63299], 4);
    close(b.lower, [null, null, 0.36701, 1.36701], 4);
  });
  it("giá phẳng -> dải co về đường giữa; ngắn hơn chu kỳ -> null", () => {
    const b = bollinger([5, 5, 5], 3, 2);
    close(b.upper, [null, null, 5]); close(b.lower, [null, null, 5]);
    close(bollinger([1, 2], 3).mid, [null, null]);
  });
});

describe("RSI Wilder", () => {
  it("[10,11,12,11,13], n=3: biến động +1,+1,-1,+2. TB lãi đầu=(1+1+0)/3=2/3, TB lỗ=(0+0+1)/3=1/3, RS=2, RSI=100-100/3=66.667. Bước kế: lãi=(2/3*2+2)/3=10/9, lỗ=(1/3*2+0)/3=2/9, RS=5, RSI=100-100/6=83.333", () => {
    close(rsi([10, 11, 12, 11, 13], 3), [null, null, null, 66.66667, 83.33333], 3);
  });
  it("giá phẳng -> 50; chỉ tăng -> 100; chỉ giảm -> 0; ngắn hơn chu kỳ -> null", () => {
    close(rsi([5, 5, 5, 5, 5], 3), [null, null, null, 50, 50]);
    close(rsi([1, 2, 3, 4], 3), [null, null, null, 100]);
    close(rsi([4, 3, 2, 1], 3), [null, null, null, 0]);
    close(rsi([1, 2, 3], 3), [null, null, null]);
  });
});

describe("MACD", () => {
  // Dữ liệu [1,2,4,7,11,16], chu kỳ (2,3,2):
  // EMA2 (a=2/3): i1=(1+2)/2=1.5; i2=2/3*4+1/3*1.5=3.16667; i3=2/3*7+1/3*3.16667=5.72222; i4=9.24074; i5=13.74691
  // EMA3 (a=1/2): i2=(1+2+4)/3=2.33333; i3=.5*7+.5*2.33333=4.66667; i4=7.83333; i5=11.91667
  // MACD = EMA2-EMA3: i2=0.83333; i3=1.05556; i4=1.40741; i5=1.83025
  // Tín hiệu EMA2 của MACD: i3=(0.83333+1.05556)/2=0.94444; i4=2/3*1.40741+1/3*0.94444=1.25309; i5=2/3*1.83025+1/3*1.25309=1.63786
  // Histogram = MACD - tín hiệu: i3=0.11111; i4=0.15432; i5=0.19239
  const r = macd([1, 2, 4, 7, 11, 16], 2, 3, 2);
  it("đường MACD", () => close(r.macd, [null, null, 0.83333, 1.05556, 1.40741, 1.83025], 4));
  it("đường tín hiệu", () => close(r.signal, [null, null, null, 0.94444, 1.25309, 1.63786], 4));
  it("histogram", () => close(r.hist, [null, null, null, 0.11111, 0.15432, 0.19239], 4));
  it("mặc định 12-26-9: MACD bắt đầu ở chỉ số 25, tín hiệu ở 25+8=33", () => {
    const v = Array.from({ length: 40 }, (_, i) => 100 + i);
    const m = macd(v);
    expect(m.macd.findIndex((x) => x !== null)).toBe(25);
    expect(m.signal.findIndex((x) => x !== null)).toBe(33);
  });
  it("giá phẳng -> MACD 0; ngắn hơn chu kỳ -> toàn null", () => {
    const flat = macd(new Array(40).fill(9));
    expect(flat.macd[39]).toBeCloseTo(0, 10); expect(flat.hist[39]).toBeCloseTo(0, 10);
    expect(macd([1, 2, 3]).macd.every((x) => x === null)).toBe(true);
  });
});

describe("Volume", () => {
  it("cột xanh khi đóng >= mở", () => {
    const v = volumeSeries([{ time: 1, open: 1, high: 2, low: 1, close: 2, volume: 10 }, { time: 2, open: 2, high: 2, low: 1, close: 1, volume: 5 }]);
    expect(v.map((x) => x.up)).toEqual([true, false]);
    expect(v[1]!.value).toBe(5);
  });
});
