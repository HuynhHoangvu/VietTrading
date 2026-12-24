import { hitOf, line, segDist, toPoint } from "../shape";
import type { DrawingToolModule } from "../types";
import { tr } from "@/i18n/runtime";

export const trend: DrawingToolModule = {
  id: "trend", get label() { return tr("ui.trade.chart.drawings.tool.trend"); }, group: "line", points: 2,
  defaultStyle: { color: "brand", width: 1.5, dash: "solid" },
  draw(g, d, ctx) {
    const a = toPoint(g, d.anchors[0]), b = toPoint(g, d.anchors[1]);
    if (a && b) line(ctx, a.x, a.y, b.x, b.y);
  },
  hit(g, d, p) {
    const a = toPoint(g, d.anchors[0]), b = toPoint(g, d.anchors[1]);
    return hitOf(g, d, p, () => !!a && !!b && segDist(p, a, b) <= 6);
  },
};
