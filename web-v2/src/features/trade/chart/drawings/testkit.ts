import type { Colors, DrawGeometry, Drawing, DrawingToolModule, ToolEnv } from "./types";

/** Công cụ dùng chung cho test: khung vẽ 800x600, một pixel = một giây = một đơn vị giá (trục y đảo). */
export const COLORS: Colors = { bg: "#bg", bgAlt: "#bgAlt", border: "#border", text: "#text", muted: "#muted", up: "#up", down: "#down", ref: "#ref", brand: "#brand", series: [] };
export const GEOM: DrawGeometry = { toX: (t) => t, toY: (p) => 600 - p, width: 800, height: 600, formatPrice: (p) => p.toFixed(2), colors: COLORS };
export const ENV: ToolEnv = { tick: 0.5, unit: { time: 200, price: 60 } };
export const px = (a: { time: number; price: number }) => ({ x: a.time, y: 600 - a.price });

/** Canvas giả: ghi lại tên các hàm đã gọi. */
export function fakeCanvas() {
  const calls: string[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(t, k: string) { if (k in t) return t[k]; if (k === "measureText") return () => ({ width: 50 }); return (...a: unknown[]) => { calls.push(k); void a; }; },
    set(t, k: string, v) { t[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const POINTS = [{ time: 100, price: 300 }, { time: 400, price: 150 }, { time: 300, price: 100 }];
/** Hình mẫu hợp lệ cho một công cụ (đi qua expand và constrain như lúc tạo thật). */
export function sampleDrawing(tool: DrawingToolModule, id = "d1"): Drawing {
  const clicks = POINTS.slice(0, tool.clicks ?? tool.points);
  const anchors = tool.expand ? tool.expand(clicks, ENV) : clicks;
  if (!anchors) throw new Error(`${tool.id}: expand từ chối hình mẫu`);
  const base: Drawing = { id, tool: tool.id, anchors, style: { ...tool.defaultStyle }, ...(tool.id === "text" ? { text: "ghi chú" } : {}) };
  const made = tool.constrain ? tool.constrain(base, "create", ENV) : base;
  if (!made) throw new Error(`${tool.id}: constrain từ chối hình mẫu`);
  return made;
}
