import { hitOf, label, line, toPoint } from "../shape";
import type { DrawingToolModule } from "../types";

export const horizontal: DrawingToolModule = {
  id: "horizontal", label: "Đường ngang", group: "line", points: 1,
  defaultStyle: { color: "brand", width: 1.5, dash: "solid" },
  draw(g, d, ctx) {
    const a = d.anchors[0]; if (!a) return;
    const y = g.toY(a.price); if (y === null) return;
    line(ctx, 0, y, g.width, y);
    label(ctx, g, g.formatPrice(a.price), 4, y);
  },
  hit(g, d, p) {
    const q = toPoint(g, d.anchors[0]);
    const y = q?.y ?? (d.anchors[0] ? g.toY(d.anchors[0].price) : null);
    return hitOf(g, d, p, () => y !== null && Math.abs(p.y - y) <= 6);
  },
};
