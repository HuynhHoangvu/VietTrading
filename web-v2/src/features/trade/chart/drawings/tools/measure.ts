import { rectEdgeHit } from "../rect";
import { hitOf, label, toPoint } from "../shape";
import type { DrawingToolModule } from "../types";
import { tr } from "@/i18n/runtime";

export const measure: DrawingToolModule = {
  id: "measure", get label() { return tr("ui.trade.chart.drawings.tool.measure"); }, group: "measure", points: 2,
  defaultStyle: { color: "ref", width: 1.5, dash: "solid" },
  draw(g, d, ctx) {
    const [a, b] = d.anchors, p = toPoint(g, a), q = toPoint(g, b); if (!a || !b || !p || !q) return;
    const left = Math.min(p.x, q.x), top = Math.min(p.y, q.y);
    ctx.globalAlpha = 0.12; ctx.fillRect(left, top, Math.abs(q.x - p.x), Math.abs(q.y - p.y)); ctx.globalAlpha = 1;
    ctx.strokeRect(left, top, Math.abs(q.x - p.x), Math.abs(q.y - p.y));
    const delta = b.price - a.price;
    const percent = a.price === 0 ? "" : ` (${(delta / a.price * 100).toFixed(2)}%)`;
    const minutes = Math.round(Math.abs(b.time - a.time) / 60);
    label(ctx, g, `${delta >= 0 ? "+" : ""}${g.formatPrice(delta)}${percent} · ${tr("ui.trade.chart.drawings.measure.minutes", { n: minutes })}`, left, top);
  },
  hit: (g, d, p) => hitOf(g, d, p, () => rectEdgeHit(toPoint(g, d.anchors[0]), toPoint(g, d.anchors[1]), p)),
};
