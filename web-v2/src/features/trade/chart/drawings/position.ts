import { tr } from "@/i18n/runtime";
import { ANCHOR_R, label, line, segDist, toPoint } from "./shape";
import type { Anchor, Change, Drawing, DrawingToolModule, DrawGeometry, Hit, Point, ToolEnv } from "./types";

/** Hình vị thế: neo 0 = điểm vào (t0, giá vào); neo 1 = (t1, chốt lời); neo 2 = (t1, cắt lỗ). t1 là mép phải chung của hai hộp. */
export interface PositionLevels { entry: number; sl: number; tp: number }
export const levelsOf = (d: Drawing): PositionLevels | null => {
  const [e, t, s] = d.anchors;
  return e && t && s ? { entry: e.price, tp: t.price, sl: s.price } : null;
};

/** Số liệu hình học: khoảng cách giá, phần trăm so với giá vào, R:R = lời / lỗ. Mức sai phía trả null. */
export function metrics(side: "buy" | "sell", l: PositionLevels) {
  const dir = side === "buy" ? 1 : -1, reward = dir * (l.tp - l.entry), risk = dir * (l.entry - l.sl);
  if (!(reward > 0) || !(risk > 0) || !(l.entry > 0)) return null;
  return { reward, risk, rewardPct: reward / l.entry * 100, riskPct: risk / l.entry * 100, rr: reward / risk };
}

const decimalsOf = (tick: number) => { const s = String(tick); const e = /e-(\d+)$/.exec(s); return e ? Number(e[1]) : (s.split(".")[1]?.length ?? 0); };
export const snapTick = (price: number, tick: number) => Number((Math.round(price / tick) * tick).toFixed(Math.min(12, decimalsOf(tick))));

/** Chuẩn hoá sau mỗi lần tạo hoặc kéo: làm tròn theo tick, t1 chung, chặn mức sai phía (cắt lỗ của lệnh mua luôn dưới giá vào, chốt lời luôn trên). */
function constrain(side: "buy" | "sell") {
  const dir = side === "buy" ? 1 : -1;
  return (d: Drawing, change: Change, env: ToolEnv): Drawing | null => {
    const { tick } = env;
    if (!(tick > 0) || d.anchors.length !== 3) return null;
    const [e0, t0a, s0] = d.anchors as [Anchor, Anchor, Anchor];
    let entry = snapTick(e0.price, tick), tp = snapTick(t0a.price, tick), sl = snapTick(s0.price, tick);
    let t0 = e0.time, t1 = change !== "body" && change !== "create" && change.index === 2 ? s0.time : t0a.time;
    const minW = Math.max(1, Math.round(env.unit.time / 6));
    if (change === "body") { if (Math.min(entry, tp, sl) < tick) return null; }
    else if (change === "create") { if (dir * (tp - entry) < tick || dir * (entry - sl) < tick || Math.min(entry, tp, sl) < tick) return null; }
    else if (change.index === 0) { // kéo điểm vào: kẹp giữa cắt lỗ và chốt lời
      entry = dir > 0 ? Math.min(Math.max(entry, sl + tick), tp - tick) : Math.max(Math.min(entry, sl - tick), tp + tick);
      t0 = Math.min(t0, t1 - minW);
    } else if (change.index === 1) { tp = dir > 0 ? Math.max(tp, entry + tick) : Math.min(tp, entry - tick); t1 = Math.max(t1, t0 + minW); if (dir < 0) tp = Math.max(tp, tick); }
    else { sl = dir > 0 ? Math.min(sl, entry - tick) : Math.max(sl, entry + tick); if (dir > 0) sl = Math.max(sl, tick); t1 = Math.max(t1, t0 + minW); }
    if (dir > 0 && sl < tick) return null;
    if (dir < 0 && tp < tick) return null;
    return { ...d, anchors: [{ time: t0, price: entry }, { time: t1, price: tp }, { time: t1, price: sl }] };
  };
}

const EDGE_R = 6;
function hit(g: DrawGeometry, d: Drawing, p: Point): Hit {
  const e = toPoint(g, d.anchors[0]), t = toPoint(g, d.anchors[1]), s = toPoint(g, d.anchors[2]);
  if (!e || !t || !s) return null;
  for (const [i, q] of [[0, e], [1, t], [2, s]] as const) if (Math.hypot(p.x - q.x, p.y - q.y) <= ANCHOR_R) return { kind: "anchor", index: i };
  const left = Math.min(e.x, t.x), right = Math.max(e.x, t.x);
  // cạnh ngang của hộp: kéo chỉ đổi giá
  for (const [i, y] of [[1, t.y], [2, s.y], [0, e.y]] as const) if (segDist(p, { x: left, y }, { x: right, y }) <= EDGE_R) return { kind: "anchor", index: i, axis: "price" };
  return p.x >= left && p.x <= right && p.y >= Math.min(t.y, s.y) && p.y <= Math.max(t.y, s.y) ? { kind: "body" } : null;
}

function draw(side: "buy" | "sell") {
  return (g: DrawGeometry, d: Drawing, ctx: CanvasRenderingContext2D) => {
    const l = levelsOf(d), e = toPoint(g, d.anchors[0]), t = toPoint(g, d.anchors[1]), s = toPoint(g, d.anchors[2]);
    if (!l || !e || !t || !s) return;
    const left = Math.min(e.x, t.x), w = Math.abs(t.x - e.x), m = metrics(side, l), fmt = g.formatPrice;
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = g.colors.up; ctx.fillRect(left, Math.min(e.y, t.y), w, Math.abs(t.y - e.y));
    ctx.fillStyle = g.colors.down; ctx.fillRect(left, Math.min(e.y, s.y), w, Math.abs(s.y - e.y));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = g.colors.up; line(ctx, left, t.y, left + w, t.y);
    ctx.strokeStyle = g.colors.down; line(ctx, left, s.y, left + w, s.y);
    ctx.strokeStyle = g.colors[d.style.color]; line(ctx, left, e.y, left + w, e.y);
    ctx.fillStyle = g.colors.text;
    const pct = (v: number) => v.toFixed(2);
    const inside = (edge: number) => (edge < e.y ? edge + 17 : edge + 1); // nhãn nằm trong hộp, sát cạnh
    label(ctx, g, `${tr("ui.trade.chart.drawings.position.tp")} ${fmt(l.tp)}${m ? ` · +${fmt(m.reward)} (+${pct(m.rewardPct)}%)` : ""}`, left, inside(t.y));
    label(ctx, g, `${tr("ui.trade.chart.drawings.position.sl")} ${fmt(l.sl)}${m ? ` · -${fmt(m.risk)} (-${pct(m.riskPct)}%)` : ""}`, left, inside(s.y));
    label(ctx, g, `${side === "buy" ? tr("ui.trade.chart.drawings.position.buy") : tr("ui.trade.chart.drawings.position.sell")} ${fmt(l.entry)}${m ? ` · R:R ${m.rr.toFixed(2)}` : ""}`, left, e.y);
  };
}

/** Dựng công cụ vị thế mua hoặc bán. Hai file `tools/long-position.ts` và `short-position.ts` chỉ gọi hàm này. */
export function makePositionTool(side: "buy" | "sell", id: string): DrawingToolModule {
  const dir = side === "buy" ? 1 : -1;
  return {
    id, get label() { return tr(`ui.trade.chart.drawings.tool.${id}`); }, group: "position", points: 3, clicks: 1,
    defaultStyle: { color: "text", width: 1.5, dash: "solid" },
    /** Một cú bấm đặt giá vào; cắt lỗ cách 30 px, chốt lời cách 60 px (R:R mặc định 2) và hộp rộng 180 px. */
    expand(clicks, env) {
      const c = clicks[0]; if (!c) return null;
      const entry = snapTick(c.price, env.tick), risk = Math.max(env.tick, snapTick(env.unit.price / 2, env.tick));
      const t1 = c.time + Math.max(1, env.unit.time * 3);
      return [{ time: c.time, price: entry }, { time: t1, price: snapTick(entry + dir * 2 * risk, env.tick) }, { time: t1, price: snapTick(entry - dir * risk, env.tick) }];
    },
    constrain: constrain(side),
    draw: draw(side),
    hit,
    valid(d) { const l = levelsOf(d); return !!l && metrics(side, l) !== null && d.anchors[1]!.time === d.anchors[2]!.time && d.anchors[1]!.time > d.anchors[0]!.time; },
    toOrder(d) { const l = levelsOf(d); return l && metrics(side, l) ? { side, price: l.entry, sl: l.sl, tp: l.tp } : null; },
  };
}
