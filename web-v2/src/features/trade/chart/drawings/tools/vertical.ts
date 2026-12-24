import { hitOf, line } from "../shape";
import type { DrawingToolModule } from "../types";
import { tr } from "@/i18n/runtime";

export const vertical: DrawingToolModule = {
  id: "vertical", get label() { return tr("ui.trade.chart.drawings.tool.vertical"); }, group: "line", points: 1,
  defaultStyle: { color: "brand", width: 1.5, dash: "solid" },
  draw(g, d, ctx) {
    const a = d.anchors[0]; const x = a && g.toX(a.time); if (x === null || x === undefined) return;
    line(ctx, x, 0, x, g.height);
  },
  hit(g, d, p) {
    const a = d.anchors[0]; const x = a ? g.toX(a.time) : null;
    return hitOf(g, d, p, () => x !== null && Math.abs(p.x - x) <= 6);
  },
};
