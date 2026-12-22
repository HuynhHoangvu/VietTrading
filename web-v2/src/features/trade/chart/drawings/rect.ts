import { segDist } from "./shape";
import type { Point } from "./types";

/** Chạm vào một trong bốn cạnh của hình chữ nhật (không tính phần ruột, để kéo biểu đồ qua vùng vẫn được). */
export function rectEdgeHit(a: Point | null, b: Point | null, p: Point, r = 6): boolean {
  if (!a || !b) return false;
  const c = [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }];
  return c.some((q, i) => segDist(p, q, c[(i + 1) % 4]!) <= r);
}
