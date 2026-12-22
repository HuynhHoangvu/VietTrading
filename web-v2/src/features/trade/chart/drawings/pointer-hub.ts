import type { IChartApi } from "lightweight-charts";
import type { Point } from "./types";

/** Một bên muốn nhận thao tác chuột/chạm trên vùng giá (bản vẽ, đường lệnh nháp...). */
export interface PointerClient {
  /** Ưu tiên cao được hỏi trước. */
  priority(): number;
  /** Trả true để nhận cử chỉ này (biểu đồ sẽ không cuộn). */
  down(p: Point): boolean;
  move(p: Point): void;
  up(p: Point): void;
  cursor?(p: Point): string;
}
interface Hub { clients: Set<PointerClient>; dispose(): void }
const hubs = new WeakMap<IChartApi, Hub>();

function createHub(chart: IChartApi): Hub {
  const el = chart.chartElement(), clients = new Set<PointerClient>();
  let active: PointerClient | null = null, swallow = false;
  const point = (e: PointerEvent): Point => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const inPane = (p: Point) => { const s = chart.paneSize(0); return p.x >= 0 && p.y >= 0 && p.x <= s.width && p.y <= s.height; };
  const ordered = () => [...clients].sort((a, b) => b.priority() - a.priority());
  const stop = (e: Event) => { if (swallow) e.stopPropagation(); };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const p = point(e);
    if (!inPane(p)) return;
    for (const c of ordered()) if (c.down(p)) { active = c; swallow = true; e.stopPropagation(); e.preventDefault(); return; }
  };
  const onMove = (e: PointerEvent) => { if (active) active.move(point(e)); };
  const onUp = (e: PointerEvent) => {
    if (!active) return;
    const c = active; active = null; c.up(point(e));
    setTimeout(() => { swallow = false; }, 0); // chặn cả sự kiện chuột/chạm đến sau cùng cử chỉ
  };
  const onHover = (e: PointerEvent) => {
    if (active) return;
    const p = point(e); let cursor = "";
    if (inPane(p)) for (const c of ordered()) { cursor = c.cursor?.(p) ?? ""; if (cursor) break; }
    el.style.cursor = cursor;
  };
  el.addEventListener("pointerdown", onDown, true);
  el.addEventListener("mousedown", stop, true);
  el.addEventListener("touchstart", stop, true);
  el.addEventListener("pointermove", onHover);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
  return {
    clients,
    dispose() {
      el.removeEventListener("pointerdown", onDown, true); el.removeEventListener("mousedown", stop, true); el.removeEventListener("touchstart", stop, true);
      el.removeEventListener("pointermove", onHover);
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onUp);
    },
  };
}

export function addPointerClient(chart: IChartApi, client: PointerClient): () => void {
  let hub = hubs.get(chart);
  if (!hub) { hub = createHub(chart); hubs.set(chart, hub); }
  hub.clients.add(client);
  return () => {
    const h = hubs.get(chart); if (!h) return;
    h.clients.delete(client);
    if (!h.clients.size) { h.dispose(); hubs.delete(chart); }
  };
}
