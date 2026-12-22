import { getTool } from "./registry";
import { COLOR_TOKENS, type Anchor, type Drawing, type DrawingHistory, type DrawingRepository, type DrawingStyle } from "./types";

export const emptyHistory = (current: Drawing[] = []): DrawingHistory => ({ past: [], current, future: [] });
export function editDrawings(h: DrawingHistory, current: Drawing[]): DrawingHistory {
  return { past: [...h.past, h.current], current, future: [] };
}
export function undoDrawing(h: DrawingHistory): DrawingHistory {
  const previous = h.past.at(-1);
  return previous ? { past: h.past.slice(0, -1), current: previous, future: [h.current, ...h.future] } : h;
}
export function redoDrawing(h: DrawingHistory): DrawingHistory {
  const [next, ...future] = h.future;
  return next ? { past: [...h.past, h.current], current: next, future } : h;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
/** Đọc một hình lưu cũ; trả null nếu hỏng (công cụ đã gỡ, số neo sai, số không hợp lệ). Hình cũ chưa có style thì lấy style mặc định của công cụ. */
export function parseDrawing(raw: unknown): Drawing | null {
  const r = raw as Partial<Drawing> | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || typeof r.tool !== "string") return null;
  const tool = getTool(r.tool);
  if (!tool || !Array.isArray(r.anchors) || r.anchors.length !== tool.points) return null;
  if (!r.anchors.every((a: Anchor) => a && Number.isInteger(a.time) && finite(a.price))) return null;
  if (r.text !== undefined && (typeof r.text !== "string" || r.text.length > 120)) return null;
  const s = r.style as Partial<DrawingStyle> | undefined;
  const style: DrawingStyle = {
    color: COLOR_TOKENS.includes(s?.color as never) ? s!.color! : tool.defaultStyle.color,
    width: finite(s?.width) && s!.width >= 0.5 && s!.width <= 6 ? s!.width : tool.defaultStyle.width,
    dash: s?.dash === "dashed" || s?.dash === "solid" ? s.dash : tool.defaultStyle.dash,
  };
  const d: Drawing = { id: r.id, tool: r.tool, anchors: r.anchors.map((a: Anchor) => ({ time: a.time, price: a.price })), style, ...(r.locked ? { locked: true } : {}), ...(r.hidden ? { hidden: true } : {}), ...(r.text !== undefined ? { text: r.text } : {}) };
  return tool.valid && !tool.valid(d) ? null : d;
}

export const drawingsKey = (user: number | undefined, symbol: string, timeframe: string) =>
  `chart-drawings:v1:${JSON.stringify([user ?? null, symbol, timeframe])}`;

/** Lưu ở localStorage của trình duyệt. Hình hỏng bị bỏ riêng từng hình. Sau này thay bằng bản gọi API cùng interface. */
export const localStorageRepository: DrawingRepository = {
  load(key) {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(data) ? data.flatMap((item) => parseDrawing(item) ?? []) : [];
    } catch { return []; }
  },
  save(key, items) {
    try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* lưu là tuỳ chọn */ }
  },
};
