import type { components } from "@/lib/api/schema";
import { Decimal, dec } from "@/lib/money";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];
export type Tab = "fav" | "all" | "crypto" | "altcoin" | "commodity" | "equity" | "index" | "fx" | "dated";
/** Nhãn là khoá dịch: gọi tr() lúc render. */
export const TABS: [Tab, string][] = (["fav", "all", "crypto", "altcoin", "commodity", "equity", "index", "fx", "dated"] as Tab[]).map((t) => [t, `ui.market.filter.tab.${t}`]);
/** BTC và ETH không tính là altcoin. */
const MAJORS = new Set(["BTC-USD", "ETH-USD"]);
const isDated = (i: Instrument) => i.kind === "dated" || !!i.expiry_date;

export function inTab(i: Instrument, tab: Tab, favs: readonly string[]): boolean {
  switch (tab) {
    case "all": return true;
    case "fav": return favs.includes(i.symbol);
    case "crypto": return i.grp === "crypto";
    case "altcoin": return i.grp === "crypto" && !isDated(i) && !MAJORS.has(i.underlying ?? i.symbol);
    case "commodity": return i.grp === "metal" || i.grp === "energy" || i.grp === "agri";
    case "equity": return i.grp === "equity";
    case "index": return i.grp === "index";
    case "fx": return i.grp === "fx";
    case "dated": return isDated(i);
  }
}
/** Tìm theo mã, underlying hoặc tên, không phân biệt hoa thường và dấu cách thừa. */
export function matchesSearch(i: Instrument, q: string): boolean {
  const n = q.trim().toLowerCase(); if (!n) return true;
  return [i.symbol, i.underlying ?? "", i.name].some((x) => x.toLowerCase().includes(n));
}

export type SortKey = "none" | "price" | "change" | "turnover" | "name";
export interface Sort { key: SortKey; dir: "asc" | "desc" }
export interface SortRow { i: Instrument; price: string | null; changePct: string | null; turnover: string | null }
const val = (r: SortRow, k: SortKey): Decimal | null => (k === "price" ? dec(r.price) : k === "change" ? dec(r.changePct) : k === "turnover" ? dec(r.turnover) : null);
/** Sắp xếp ổn định; giá trị thiếu luôn xuống cuối dù chiều nào. */
export function sortRows<T extends SortRow>(rows: T[], s: Sort): T[] {
  if (s.key === "none") return rows;
  const sign = s.dir === "asc" ? 1 : -1;
  return rows.map((r, k) => ({ r, k })).sort((a, b) => {
    if (s.key === "name") return a.r.i.symbol.localeCompare(b.r.i.symbol) * sign || a.k - b.k;
    const x = val(a.r, s.key), y = val(b.r, s.key);
    if (!x && !y) return a.k - b.k; if (!x) return 1; if (!y) return -1;
    return x.comparedTo(y) * sign || a.k - b.k;
  }).map((e) => e.r);
}
/** Doanh số 24h xấp xỉ (USD) = tổng(giá đóng x khối lượng nến) x contract_size, từ 24 nến 1 giờ. */
export function turnover24h(candles: { close: string; volume: string }[] | undefined, contractSize: string | undefined): string | null {
  const cs = dec(contractSize); if (!candles?.length || !cs) return null;
  let t = new Decimal(0);
  for (const c of candles) { const p = dec(c.close), v = dec(c.volume); if (p && v) t = t.plus(p.mul(v)); }
  return t.mul(cs).toFixed(2);
}
/** 1,2 Tr / 3,4 Tỷ: gọn cho bảng. */
export function compactUsd(v: string | null | undefined): string {
  const d = dec(v); if (!d) return "—";
  const [div, suf] = d.gte(1e9) ? [1e9, tr("ui.market.filter.ty")] : d.gte(1e6) ? [1e6, " Tr"] : d.gte(1e3) ? [1e3, " N"] : [1, ""];
  return `${d.div(div).toFixed(d.div(div).gte(100) ? 0 : 2).replace(".", ",")}${suf}`;
}
export const PAGE_SIZE = 25;
export function paginate<T>(rows: T[], page: number, size = PAGE_SIZE): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size)), p = Math.min(Math.max(1, page), pages);
  return { items: rows.slice((p - 1) * size, p * size), page: p, pages };
}
