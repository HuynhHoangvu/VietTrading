import { hitOf, line, segDist, toPoint } from "../shape";
import type { DrawGeometry, Drawing, DrawingToolModule, Point } from "../types";
import { tr } from "@/i18n/runtime";

/** Đường song song đi qua neo thứ 3; null khi chưa có neo 3 hoặc hai neo đầu cùng cột. */
function parallel(g: DrawGeometry, d: Drawing): [Point, Point] | null {
  const a = toPoint(g, d.anchors[0]), b = toPoint(g, d.anchors[1]), c = toPoint(g, d.anchors[2]);
  if (!a || !b || !c || a.x === b.x) return null;
  const offset = c.y - (a.y + (b.y - a.y) * (c.x - a.x) / (b.x - a.x));
  return [{ x: a.x, y: a.y + offset }, { x: b.x, y: b.y + offset }];
}

export const channel: DrawingToolModule = {
  id: "channel", get label() { return tr("ui.trade.chart.drawings.tool.channel"); }, group: "line", points: 3,
  defaultStyle: { color: "brand", width: 1.5, dash: "solid" },
  draw(g, d, ctx) {
    const a = toPoint(g, d.anchors[0]), b = toPoint(g, d.anchors[1]);
    if (a && b) line(ctx, a.x, a.y, b.x, b.y);
    const par = parallel(g, d);
    if (par) line(ctx, par[0].x, par[0].y, par[1].x, par[1].y);
  },
  hit(g, d, p) {
    const a = toPoint(g, d.anchors[0]), b = toPoint(g, d.anchors[1]), par = parallel(g, d);
    return hitOf(g, d, p, () => (!!a && !!b && segDist(p, a, b) <= 6) || (!!par && segDist(p, par[0], par[1]) <= 6));
  },
};
