/** Đổi qua lại giữa thời gian (giây) và vị trí logic trên trục nến. Ngoài dãy nến thì ngoại suy theo độ dài nến, để hình vị thế đặt được vào vùng tương lai. */
export interface TimeMap { toLogical(time: number): number; toTime(logical: number): number }

export function createTimeMap(bars: readonly { time: number }[], interval: number): TimeMap {
  const n = bars.length, first = bars[0]?.time ?? 0, last = bars[n - 1]?.time ?? 0, at = (i: number) => bars[i]!.time;
  const step = interval > 0 ? interval : 60;
  return {
    toLogical(time) {
      if (n === 0) return 0;
      if (time >= last) return n - 1 + (time - last) / step;
      if (time <= first) return (time - first) / step;
      let lo = 0, hi = n - 1; // at(lo) <= time < at(hi)
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at(mid) <= time) lo = mid; else hi = mid; }
      return lo + (time - at(lo)) / (at(hi) - at(lo));
    },
    toTime(logical) {
      if (n === 0) return 0;
      const i = Math.round(logical);
      if (i >= 0 && i < n) return at(i);
      return i >= n ? last + (i - (n - 1)) * step : first + i * step;
    },
  };
}
