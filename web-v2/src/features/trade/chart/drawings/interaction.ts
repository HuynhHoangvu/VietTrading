import { getTool } from "./registry";
import { editDrawings, emptyHistory, redoDrawing, undoDrawing } from "./store";
import type { Anchor, Change, Drawing, DrawGeometry, DrawingHistory, Hit, Point, ToolEnv } from "./types";

/** Cầu nối với biểu đồ: đổi pixel sang (time, price) và ngược lại. Tách riêng để test mà không cần biểu đồ thật. */
export interface InteractionEnv {
  geometry(): DrawGeometry | null;
  /** Pixel sang neo (đã khớp nến); null khi ngoài vùng giá. */
  toAnchor(p: Point): Anchor | null;
  tools(): ToolEnv;
}
export interface InteractionState {
  history: DrawingHistory;
  tool: string;
  pending: Anchor[];
  preview: Drawing | null;
  selected: string;
  text: string;
  visible: boolean;
}
export type KeyLike = { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean };
type Drag = { id: string; hit: NonNullable<Hit>; start: Anchor; origin: Drawing; base: DrawingHistory; moved: boolean };

export function createInteraction(opts: { initial: Drawing[]; env: InteractionEnv; newId?: () => string }) {
  const { env } = opts;
  const newId = opts.newId ?? (() => globalThis.crypto?.randomUUID?.() ?? `drawing-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  let state: InteractionState = { history: emptyHistory(opts.initial), tool: "", pending: [], preview: null, selected: "", text: "", visible: true };
  let drag: Drag | null = null;
  let textEdit = "";
  const listeners = new Set<() => void>();
  const set = (patch: Partial<InteractionState>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };
  const commit = (current: Drawing[], extra: Partial<InteractionState> = {}) => set({ history: editDrawings(state.history, current), ...extra });
  const find = (id: string) => state.history.current.find((d) => d.id === id);
  const replace = (d: Drawing) => state.history.current.map((x) => (x.id === d.id ? d : x));

  /** Hình dưới con trỏ: neo của hình đang chọn trước, rồi hình vẽ sau (nằm trên) trước. */
  function hitTest(p: Point): { drawing: Drawing; hit: NonNullable<Hit> } | null {
    const g = env.geometry(); if (!g || !state.visible) return null;
    const live = state.history.current.filter((d) => !d.hidden);
    const sel = live.find((d) => d.id === state.selected), selTool = sel && getTool(sel.tool);
    const selHit = sel && selTool?.hit(g, sel, p);
    if (sel && selHit?.kind === "anchor") return { drawing: sel, hit: selHit };
    for (const drawing of live.slice().reverse()) {
      const hit = getTool(drawing.tool)?.hit(g, drawing, p);
      if (hit) return { drawing, hit };
    }
    return null;
  }

  function moved(origin: Drawing, hit: NonNullable<Hit>, start: Anchor, cur: Anchor): Drawing | null {
    const tool = getTool(origin.tool); if (!tool) return null;
    let anchors: Anchor[], change: Change;
    if (hit.kind === "anchor") {
      anchors = origin.anchors.map((a, i) => i !== hit.index ? a : { time: hit.axis === "price" ? a.time : cur.time, price: hit.axis === "time" ? a.price : cur.price });
      change = { index: hit.index };
    } else {
      const dt = cur.time - start.time, dp = cur.price - start.price;
      anchors = origin.anchors.map((a) => ({ time: a.time + dt, price: a.price + dp }));
      change = "body";
    }
    const next = { ...origin, anchors };
    return tool.constrain ? tool.constrain(next, change, env.tools()) : next;
  }

  const api = {
    getState: () => state,
    subscribe(l: () => void) { listeners.add(l); return () => void listeners.delete(l); },
    selectTool(id: string) {
      drag = null;
      set({ tool: id, pending: [], preview: null, ...(id ? { visible: true } : {}) });
    },
    setText: (text: string) => set({ text }),
    setVisible(visible: boolean) { set({ visible, tool: "", pending: [], preview: null }); },
    select: (id: string) => set({ selected: id }),
    undo: () => set({ history: undoDrawing(state.history) }),
    redo: () => set({ history: redoDrawing(state.history) }),
    clicksNeeded(): number { const t = getTool(state.tool); return t ? t.clicks ?? t.points : 0; },
    /** Trả true nếu sự kiện đã được dùng (biểu đồ không được kéo cuộn). */
    pointerDown(p: Point): boolean {
      const a = env.toAnchor(p);
      if (state.tool) {
        const tool = getTool(state.tool);
        if (!tool || !a || (state.tool === "text" && !state.text.trim())) return false;
        const clicks = [...state.pending, a];
        if (clicks.length < (tool.clicks ?? tool.points)) { set({ pending: clicks }); return true; }
        const anchors = tool.expand ? tool.expand(clicks, env.tools()) : clicks;
        if (!anchors) return true;
        const base: Drawing = { id: newId(), tool: tool.id, anchors, style: { ...tool.defaultStyle }, ...(tool.id === "text" ? { text: state.text.trim() } : {}) };
        const made = tool.constrain ? tool.constrain(base, "create", env.tools()) : base;
        if (!made) return true;
        commit([...state.history.current, made], { selected: made.id, tool: "", pending: [], preview: null });
        return true;
      }
      const found = hitTest(p);
      if (!found) { if (state.selected) set({ selected: "" }); return false; }
      set({ selected: found.drawing.id });
      if (found.drawing.locked || !a) return true;
      drag = { id: found.drawing.id, hit: found.hit, start: a, origin: found.drawing, base: state.history, moved: false };
      return true;
    },
    pointerMove(p: Point) {
      if (drag) {
        const a = env.toAnchor(p); if (!a) return;
        const next = moved(drag.origin, drag.hit, drag.start, a);
        if (!next || !find(drag.id)) return;
        drag.moved = true;
        set({ history: { ...state.history, current: replace(next) } });
        return;
      }
      const tool = getTool(state.tool);
      if (!tool || !state.pending.length) return;
      const a = env.toAnchor(p);
      set({ preview: a ? { id: "", tool: tool.id, anchors: [...state.pending, a], style: { ...tool.defaultStyle } } : null });
    },
    pointerUp() {
      if (!drag) return;
      const d = drag; drag = null;
      if (d.moved) set({ history: { past: [...d.base.past, d.base.current], current: state.history.current, future: [] } });
    },
    /** Con trỏ gợi ý khi đưa chuột qua: "" nếu không có gì. */
    cursor(p: Point): string {
      if (state.tool) return "crosshair";
      const f = hitTest(p); if (!f) return "";
      return f.drawing.locked ? "not-allowed" : f.hit.kind === "anchor" ? "pointer" : "move";
    },
    key(e: KeyLike): boolean {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape") {
        if (drag) { const d = drag; drag = null; set({ history: d.base }); return true; }
        if (state.tool || state.pending.length) { api.selectTool(""); return true; }
        if (state.selected) { set({ selected: "" }); return true; }
        return false;
      }
      if (e.key === "Delete" || e.key === "Backspace") { return state.selected ? api.remove(state.selected) : false; }
      const k = e.key.toLowerCase();
      if (mod && k === "z") { if (e.shiftKey) api.redo(); else api.undo(); return true; }
      if (mod && k === "y") { api.redo(); return true; }
      return false;
    },
    remove(id: string): boolean {
      const d = find(id); if (!d || d.locked) return false;
      commit(state.history.current.filter((x) => x.id !== id), { selected: state.selected === id ? "" : state.selected });
      return true;
    },
    /** Sửa thuộc tính. `coalesce` gộp các lần gõ liên tiếp của nhãn vào một bước hoàn tác. */
    patch(id: string, change: Partial<Pick<Drawing, "style" | "text" | "locked" | "hidden">>, coalesce = false) {
      const d = find(id); if (!d) return;
      const next: Drawing = { ...d, ...change, style: { ...d.style, ...change.style } };
      if (!next.locked) delete next.locked;
      if (!next.hidden) delete next.hidden;
      if (coalesce && textEdit === id) { set({ history: { ...state.history, current: replace(next) } }); return; }
      textEdit = coalesce ? id : "";
      commit(replace(next));
    },
    duplicate(id: string): string {
      const d = find(id), tool = d && getTool(d.tool); if (!d || !tool) return "";
      const u = env.tools().unit, copy: Drawing = { ...d, id: newId(), anchors: d.anchors.map((a) => ({ time: a.time + Math.round(u.time / 2), price: a.price - u.price / 2 })) };
      delete copy.locked; delete copy.hidden;
      const made = (tool.constrain ? tool.constrain(copy, "body", env.tools()) : copy) ?? { ...copy, anchors: d.anchors };
      commit([...state.history.current, made], { selected: made.id });
      return made.id;
    },
  };
  return api;
}
export type Interaction = ReturnType<typeof createInteraction>;
