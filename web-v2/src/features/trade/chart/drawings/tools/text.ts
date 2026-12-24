import { hitOf, inBox, label, textBox, toPoint } from "../shape";
import type { DrawingToolModule } from "../types";
import { tr } from "@/i18n/runtime";

export const text: DrawingToolModule = {
  id: "text", get label() { return tr("ui.trade.chart.drawings.tool.text"); }, group: "annotation", points: 1,
  defaultStyle: { color: "brand", width: 1.5, dash: "solid" },
  draw(g, d, ctx) {
    const q = toPoint(g, d.anchors[0]); if (q) label(ctx, g, d.text ?? "", q.x, q.y);
  },
  hit(g, d, p) {
    const q = toPoint(g, d.anchors[0]);
    return hitOf(g, d, p, () => !!q && inBox(p, textBox(d.text ?? "", q.x, q.y)));
  },
  valid: (d) => typeof d.text === "string" && d.text.length <= 120,
};
