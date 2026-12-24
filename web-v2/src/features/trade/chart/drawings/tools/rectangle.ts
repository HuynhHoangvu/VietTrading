import { hitOf, toPoint } from "../shape";
import { rectEdgeHit } from "../rect";
import type { DrawingToolModule } from "../types";
import { tr } from "@/i18n/runtime";

export const rectangle: DrawingToolModule = {
  id: "rectangle", get label() { return tr("ui.trade.chart.drawings.tool.rectangle"); }, group: "shape", points: 2,
  defaultStyle: { color: "brand", width: 1.5, dash: "solid" },
  draw(g, d, ctx) {
    const a = toPoint(g, d.anchors[0]), b = toPoint(g, d.anchors[1]); if (!a || !b) return;
    const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    ctx.globalAlpha = 0.12; ctx.fillRect(left, top, w, h); ctx.globalAlpha = 1;
    ctx.strokeRect(left, top, w, h);
  },
  hit: (g, d, p) => hitOf(g, d, p, () => rectEdgeHit(toPoint(g, d.anchors[0]), toPoint(g, d.anchors[1]), p)),
};
