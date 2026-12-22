import type { IPrimitivePaneRenderer, ISeriesPrimitive } from "lightweight-charts";
import { getTool } from "./registry";
import { label, toPoint } from "./shape";
import type { Colors, Drawing, DrawGeometry } from "./types";

export interface LayerView { drawings: Drawing[]; preview: Drawing | null; selected: string; visible: boolean; colors: Colors }

/** Vẽ một hình bằng module của nó. Lỗi ở một hình không làm mất các hình khác. */
export function paintDrawing(g: DrawGeometry, d: Drawing, ctx: CanvasRenderingContext2D, o: { selected: boolean; dashed: boolean }) {
  const tool = getTool(d.tool); if (!tool) return;
  ctx.save();
  try {
    ctx.strokeStyle = ctx.fillStyle = g.colors[d.style.color];
    ctx.lineWidth = d.style.width + (o.selected ? 1.5 : 0);
    ctx.setLineDash(o.dashed || d.style.dash === "dashed" ? [5, 4] : []);
    tool.draw(g, d, ctx);
    const first = toPoint(g, d.anchors[0]);
    if (d.text && tool.id !== "text" && first) { ctx.setLineDash([]); label(ctx, g, d.text, first.x, first.y); }
    if (o.selected) {
      ctx.setLineDash([]); ctx.lineWidth = 1.5; ctx.fillStyle = g.colors.bg;
      for (const a of d.anchors) { const q = toPoint(g, a); if (q) { ctx.fillRect(q.x - 4, q.y - 4, 8, 8); ctx.strokeRect(q.x - 4, q.y - 4, 8, 8); } }
    }
  } catch { /* hình hỏng: bỏ qua riêng hình này */ }
  ctx.restore();
}

/** MỘT primitive cho mọi công cụ: chỉ lặp qua registry. Không tạo dữ liệu chuỗi và không ảnh hưởng tự co giãn. */
export function createDrawingLayer(makeGeometry: (width: number, height: number, colors: Colors) => DrawGeometry) {
  let view: LayerView | null = null;
  let requestUpdate = () => {};
  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      const v = view; if (!v || !v.visible) return;
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width, height } }) => {
        const g = makeGeometry(width, height, v.colors);
        ctx.font = "12px system-ui";
        for (const d of v.drawings) if (!d.hidden) paintDrawing(g, d, ctx, { selected: d.id === v.selected, dashed: false });
        if (v.preview) paintDrawing(g, v.preview, ctx, { selected: false, dashed: true });
      });
    },
  };
  const pane = { renderer: () => renderer };
  const primitive: ISeriesPrimitive = {
    attached: (params) => { requestUpdate = params.requestUpdate; },
    detached: () => { requestUpdate = () => {}; },
    paneViews: () => [pane],
  };
  return { primitive, update(next: LayerView) { view = next; requestUpdate(); } };
}
