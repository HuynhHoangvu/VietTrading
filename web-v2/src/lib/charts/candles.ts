import type { Bar } from "./indicators";
import type { components } from "@/lib/api/schema";

export type Timeframe = components["schemas"]["Timeframe"];
export const TIMEFRAMES: Timeframe[] = ["1m", "5m", "15m", "1h", "4h", "1d"];
export const TF_SECONDS: Record<Timeframe, number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };

export const toBar = (c: components["schemas"]["Candle"]): Bar =>
  ({ time: c.time, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close), volume: Number(c.volume) });

/** Gộp một tick vào dãy nến (tăng dần theo time). Trả về dãy mới; tick cũ hơn nến cuối bị bỏ (không sửa lịch sử). */
export function mergeTick(bars: Bar[], price: number, tsMs: number, tf: Timeframe): Bar[] {
  if (!Number.isFinite(price)) return bars;
  const step = TF_SECONDS[tf];
  const bucket = Math.floor(tsMs / 1000 / step) * step;
  const last = bars[bars.length - 1];
  if (!last) return [{ time: bucket, open: price, high: price, low: price, close: price, volume: 0 }];
  if (bucket < last.time) return bars;
  if (bucket === last.time) {
    return [...bars.slice(0, -1), { ...last, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price }];
  }
  return [...bars, { time: bucket, open: price, high: price, low: price, close: price, volume: 0 }];
}

/** Áp nến từ gateway (đang chạy hoặc đã đóng): thay nến cùng time, hoặc thêm nếu mới hơn nến cuối. Nến cũ hơn nến cuối mà không có trong dãy thì bỏ. */
export function applyCandle(bars: Bar[], c: Bar): Bar[] {
  const i = bars.findIndex((b) => b.time === c.time);
  if (i >= 0) { const out = bars.slice(); out[i] = c; return out; }
  const last = bars[bars.length - 1];
  return !last || c.time > last.time ? [...bars, c] : bars;
}

/** Nối trang nến cũ (tải thêm khi kéo lùi) vào đầu dãy, bỏ trùng time, giữ thứ tự tăng dần. */
export function prependBars(bars: Bar[], older: Bar[]): Bar[] {
  const have = new Set(bars.map((b) => b.time));
  return [...older.filter((b) => !have.has(b.time)), ...bars].sort((a, b) => a.time - b.time);
}
