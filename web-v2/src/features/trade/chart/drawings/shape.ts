import type { Anchor, Drawing, DrawGeometry, Hit, Point } from "./types";

export const ANCHOR_R = 9;
export const BODY_R = 6;

export const segDist = (p: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
export const toPoint = (g: DrawGeometry, a: Anchor | undefined): Point | null => {
  if (!a) return null;
  const x = g.toX(a.time), y = g.toY(a.price);
  return x === null || y === null ? null : { x, y };
};
/** Chỉ số neo gần con trỏ nhất trong bán kính ANCHOR_R, -1 nếu không có. */
export function nearAnchor(g: DrawGeometry, d: Drawing, p: Point): number {
  let best = -1, bestDist = ANCHOR_R;
  d.anchors.forEach((a, i) => {
    const q = toPoint(g, a); if (!q) return;
    const dd = Math.hypot(p.x - q.x, p.y - q.y);
    if (dd <= bestDist) { best = i; bestDist = dd; }
  });
  return best;
}
/** Neo trước, rồi thân nếu `onBody` đúng. Mọi công cụ dùng chung quy ước này. */
export const hitOf = (g: DrawGeometry, d: Drawing, p: Point, onBody: () => boolean): Hit => {
  const i = nearAnchor(g, d, p);
  return i >= 0 ? { kind: "anchor", index: i } : onBody() ? { kind: "body" } : null;
};

export function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}
/** Nhãn chữ nằm gọn trong khung vẽ. */
export function label(ctx: CanvasRenderingContext2D, g: DrawGeometry, text: string, x: number, y: number) {
  ctx.fillText(text, Math.max(4, Math.min(x + 4, g.width - ctx.measureText(text).width - 4)), Math.max(14, Math.min(y - 5, g.height - 5)));
}
/** Hộp gần đúng của nhãn (chỉ để chạm trúng, không cần đo canvas). */
export const textBox = (text: string, x: number, y: number) => ({ x1: x, x2: x + 4 + text.length * 7, y1: y - 18, y2: y + 4 });
export const inBox = (p: Point, b: { x1: number; x2: number; y1: number; y2: number }) => p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2;
