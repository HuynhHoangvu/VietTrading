import { hitOf, label, line, toPoint } from "../shape";
import type { DrawingToolModule } from "../types";
import { tr } from "@/i18n/runtime";

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const retracementPrice = (start: number, end: number, ratio: number) => end + (start - end) * ratio;

export const fibonacci: DrawingToolModule = {
  id: "fibonacci", get label() { return tr("ui.trade.chart.drawings.tool.fibonacci"); }, group: "fib", points: 2,
  defaultStyle: { color: "brand", width: 1.5, dash: "solid" },
  draw(g, d, ctx) {
    const [a, b] = d.anchors, p = toPoint(g, a), q = toPoint(g, b); if (!a || !b || !p || !q) return;
    for (const ratio of FIB_LEVELS) {
      const price = retracementPrice(a.price, b.price, ratio), y = g.toY(price);
      if (y === null) continue;
      line(ctx, Math.min(p.x, q.x), y, Math.max(p.x, q.x), y);
      label(ctx, g, `${Number((ratio * 100).toFixed(1))}% · ${g.formatPrice(price)}`, Math.max(p.x, q.x), y);
    }
  },
  hit(g, d, p) {
    const [a, b] = d.anchors, q = toPoint(g, a), r = toPoint(g, b);
    return hitOf(g, d, p, () => !!a && !!b && !!q && !!r && p.x >= Math.min(q.x, r.x) - 6 && p.x <= Math.max(q.x, r.x) + 6
      && FIB_LEVELS.some((l) => { const y = g.toY(retracementPrice(a.price, b.price, l)); return y !== null && Math.abs(p.y - y) <= 6; }));
  },
};
