import { describe, expect, it } from "vitest";
import type { components } from "@/lib/api/schema";
import { compactUsd, inTab, matchesSearch, paginate, sortRows, turnover24h, type SortRow } from "./filter";

type I = components["schemas"]["Instrument"];
const mk = (symbol: string, over: Partial<I> = {}): I => ({ id: 1, symbol, name: symbol, grp: "crypto", quote_currency: "USD", contract_size: "1", tick_size: "0.01", qty_step: "0.01", min_qty: "0.01", max_qty: "10", margin_rate: "0.1", commission_per_lot: "1", underlying: symbol.replace(/-(PERP|\d+\w*)$/, ""), kind: "perpetual", expiry_date: null, status: "active", ...over } as I);
const btc = mk("BTC-USD-261225", { kind: "dated", expiry_date: "2026-12-25" }), sol = mk("SOL-USD-PERP", { name: "Solana vĩnh cửu" }), xau = mk("XAU-USD-26Z", { grp: "metal", kind: "dated", expiry_date: "2026-12-28" }), ng = mk("NG-USD-PERP", { grp: "energy" });

describe("tab", () => {
  it("altcoin: crypto vĩnh cửu, không có BTC/ETH, không có kỳ hạn", () => { expect([btc, sol, xau, ng].filter((i) => inTab(i, "altcoin", []))).toEqual([sol]); });
  it("crypto gồm cả BTC kỳ hạn và altcoin", () => expect([btc, sol, xau].filter((i) => inTab(i, "crypto", []))).toEqual([btc, sol]));
  it("cổ phiếu và chỉ số theo grp", () => {
    const stock = { ...btc, symbol: "AAPL-USDT-SWAP", grp: "equity" } as typeof btc, idx = { ...btc, symbol: "US500-USDT-SWAP", grp: "index" } as typeof btc;
    expect([btc, stock, idx].filter((i) => inTab(i, "equity", []))).toEqual([stock]);
    const eur = { ...btc, symbol: "EURUSD", grp: "fx" } as typeof btc;
    expect([btc, stock, eur].filter((i) => inTab(i, "fx", []))).toEqual([eur]);
    expect([btc, stock, idx].filter((i) => inTab(i, "index", []))).toEqual([idx]);
    expect(inTab(stock, "commodity", [])).toBe(false);
  });
  it("hàng hóa: kim loại và năng lượng", () => expect([btc, xau, ng].filter((i) => inTab(i, "commodity", []))).toEqual([xau, ng]));
  it("có kỳ hạn", () => expect([btc, sol, xau].filter((i) => inTab(i, "dated", []))).toEqual([btc, xau]));
  it("yêu thích theo danh sách", () => expect([btc, sol].filter((i) => inTab(i, "fav", ["SOL-USD-PERP"]))).toEqual([sol]));
});
describe("tìm kiếm", () => {
  it("theo mã, underlying, tên; không phân biệt hoa thường", () => { expect(matchesSearch(sol, "sol")).toBe(true); expect(matchesSearch(sol, " SOLANA ")).toBe(true); expect(matchesSearch(sol, "btc")).toBe(false); expect(matchesSearch(sol, "")).toBe(true); });
});
describe("sắp xếp", () => {
  const r = (i: I, price: string | null, changePct: string | null, turnover: string | null): SortRow => ({ i, price, changePct, turnover });
  const rows = [r(btc, "45000", "-1.5", "900"), r(sol, "57", "3.2", null), r(xau, "3600", "0.4", "50")];
  it("giảm dần theo thay đổi 24h", () => expect(sortRows(rows, { key: "change", dir: "desc" }).map((x) => x.i.symbol)).toEqual(["SOL-USD-PERP", "XAU-USD-26Z", "BTC-USD-261225"]));
  it("giá trị thiếu luôn xuống cuối, kể cả tăng dần", () => { expect(sortRows(rows, { key: "turnover", dir: "asc" }).map((x) => x.i.symbol)).toEqual(["XAU-USD-26Z", "BTC-USD-261225", "SOL-USD-PERP"]); expect(sortRows(rows, { key: "turnover", dir: "desc" }).at(-1)!.i.symbol).toBe("SOL-USD-PERP"); });
  it("so sánh số, không so chuỗi ('9' < '10')", () => expect(sortRows([r(btc, "9", null, null), r(sol, "10", null, null)], { key: "price", dir: "desc" })[0]!.i).toBe(sol));
  it("none giữ thứ tự gốc", () => expect(sortRows(rows, { key: "none", dir: "asc" })).toBe(rows));
});
describe("doanh số 24h và định dạng gọn", () => {
  it("tổng(giá đóng x khối lượng) x contract_size", () => expect(turnover24h([{ close: "100", volume: "2" }, { close: "110", volume: "1" }], "0.1")).toBe("31.00"));
  it("thiếu nến hoặc contract_size thì null", () => { expect(turnover24h([], "1")).toBeNull(); expect(turnover24h([{ close: "1", volume: "1" }], undefined)).toBeNull(); });
  it("compactUsd", () => { expect(compactUsd("2500000000")).toBe("2,50 Tỷ"); expect(compactUsd("1234567")).toBe("1,23 Tr"); expect(compactUsd("999")).toBe("999"); expect(compactUsd(null)).toBe("—"); });
});
describe("phân trang", () => {
  const all = Array.from({ length: 110 }, (_, k) => k);
  it("110 dòng, 25 dòng mỗi trang: 5 trang, trang cuối 10 dòng", () => { expect(paginate(all, 1).pages).toBe(5); expect(paginate(all, 5).items).toHaveLength(10); });
  it("trang ngoài khoảng bị kẹp", () => { expect(paginate(all, 99).page).toBe(5); expect(paginate(all, 0).page).toBe(1); expect(paginate([], 1)).toEqual({ items: [], page: 1, pages: 1 }); });
});
