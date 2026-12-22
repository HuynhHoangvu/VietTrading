import { Decimal, dec } from "@/lib/money";

export interface Level { price: string; size: string }
export interface Row { price: string; size: string; total: string; /** tỉ lệ 0..1 của tổng lớn nhất, để vẽ thanh độ sâu */ depth: number }

/** Gộp các mức giá theo bước (bội số của tick): bán làm tròn LÊN, mua làm tròn XUỐNG, để giá gộp không tốt hơn giá thật. Giữ thứ tự của đầu vào. */
export function groupLevels(levels: Level[], step: string, side: "bid" | "ask"): Level[] {
  const st = dec(step); if (!st || st.lte(0)) return levels;
  const dp = st.decimalPlaces(), out = new Map<string, Decimal>(), order: string[] = [];
  for (const l of levels) {
    const p = dec(l.price), s = dec(l.size); if (!p || !s) continue;
    const g = (side === "ask" ? p.div(st).ceil() : p.div(st).floor()).mul(st).toFixed(dp);
    if (!out.has(g)) { out.set(g, new Decimal(0)); order.push(g); }
    out.set(g, out.get(g)!.plus(s));
  }
  return order.map((p) => ({ price: p, size: out.get(p)!.toString() }));
}
/** Thêm cột Tổng (luỹ kế từ giá gần giá giữa ra xa) và độ sâu. `levels` phải xếp từ gần giá giữa ra xa. */
export function withTotals(levels: Level[]): Row[] {
  let acc = new Decimal(0);
  const rows = levels.map((l) => { acc = acc.plus(l.size); return { price: l.price, size: l.size, total: acc.toString(), depth: 0 }; });
  const max = acc.isZero() ? new Decimal(1) : acc;
  return rows.map((r) => ({ ...r, depth: new Decimal(r.total).div(max).toNumber() }));
}
/** Tỉ lệ mua/bán theo tổng khối lượng hai phía: phần trăm mua (0..100), null nếu không có dữ liệu. */
export function buyRatio(bids: Level[], asks: Level[]): number | null {
  const sum = (l: Level[]) => l.reduce((a, x) => a.plus(dec(x.size) ?? 0), new Decimal(0));
  const b = sum(bids), a = sum(asks), t = b.plus(a);
  return t.isZero() ? null : b.div(t).mul(100).toDecimalPlaces(0).toNumber();
}
/** Các bước gộp cho phép: tick x 1, 2, 5, 10, 50, 100. */
export const groupSteps = (tick: string): string[] => { const t = dec(tick); return t ? [1, 2, 5, 10, 50, 100].map((k) => t.mul(k).toFixed(t.decimalPlaces())) : []; };
