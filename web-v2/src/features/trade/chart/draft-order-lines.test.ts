import { describe, expect, it } from "vitest";
import { checkOrder, clampDraft, draftLines, fmtPrice, inferSide, sideOfDraft, sketchToFill, type DraftOrder, type OrderRules } from "./draft-order-lines";

const rules: OrderRules = { tick: 0.5, band: { min: 95, max: 105 }, bid: 99.5, ask: 100.5 };
const draft = (p: Partial<DraftOrder> = {}): DraftOrder => ({ type: "limit", price: "100", sl: "98", tp: "104", side: "buy", ref: "", ...p });

describe("phía lệnh suy từ SL/TP", () => {
  it("SL dưới giá vào là mua, SL trên là bán, mâu thuẫn hoặc thiếu thì null", () => {
    expect(inferSide(100, 98, null)).toBe("buy");
    expect(inferSide(100, null, 96)).toBe("sell");
    expect(inferSide(100, 98, 104)).toBe("buy");
    expect(inferSide(100, 102, 96)).toBe("sell");
    expect(inferSide(100, 98, 96)).toBeNull();
    expect(inferSide(100, null, null)).toBeNull();
    expect(inferSide(null, 98, 104)).toBeNull();
  });
  it("lấy gợi ý khi chưa suy được; lệnh thị trường dùng giá tham chiếu", () => {
    expect(sideOfDraft("100", "", "", "limit", "", "sell")).toBe("sell");
    expect(sideOfDraft("", "98", "", "market", "100", null)).toBe("buy");
    expect(sideOfDraft("100", "98", "", "limit", "", "sell")).toBe("buy");
  });
});

describe("đường nháp từ phiếu lệnh", () => {
  it("giới hạn có đủ ba đường; ô trống hoặc không hợp lệ thì bỏ đường đó", () => {
    expect(draftLines(draft())).toEqual([{ kind: "entry", price: 100 }, { kind: "sl", price: 98 }, { kind: "tp", price: 104 }]);
    expect(draftLines(draft({ sl: "", tp: "abc" }))).toEqual([{ kind: "entry", price: 100 }]);
    expect(draftLines(draft({ price: "-1", sl: "0" }))).toEqual([{ kind: "tp", price: 104 }]);
  });
  it("thị trường không có đường Vào", () => { expect(draftLines(draft({ type: "market", price: "" })).map((l) => l.kind)).toEqual(["sl", "tp"]); });
  it("không có nháp thì không có đường", () => { expect(draftLines(null)).toEqual([]); });
});

describe("kéo đường nháp: làm tròn và rào", () => {
  it("làm tròn theo tick", () => { expect(clampDraft("tp", 105.26, draft({ side: null }), { ...rules, band: null })).toBe(105.5); });
  it("SL của lệnh mua không vượt lên trên giá vào, TP không xuống dưới", () => {
    expect(clampDraft("sl", 103, draft(), rules)).toBe(99.5);
    expect(clampDraft("tp", 97, draft(), rules)).toBe(100.5);
  });
  it("lệnh bán đối xứng", () => {
    const s = draft({ side: "sell", sl: "102", tp: "96" });
    expect(clampDraft("sl", 98, s, rules)).toBe(100.5);
    expect(clampDraft("tp", 103, s, rules)).toBe(99.5);
  });
  it("giá vào bị kẹp trong dải giá (invalid_price_band)", () => {
    const d = draft({ sl: "", tp: "" });
    expect(clampDraft("entry", 90, d, { ...rules, ask: undefined })).toBe(95);
    expect(clampDraft("entry", 150, d, { ...rules, ask: undefined, bid: undefined })).toBe(105);
  });
  it("lệnh mua giới hạn thấp hơn ask, lệnh bán cao hơn bid (invalid_price_side)", () => {
    expect(clampDraft("entry", 103, draft({ sl: "", tp: "" }), rules)).toBe(100);
    expect(clampDraft("entry", 97, draft({ side: "sell", sl: "", tp: "" }), rules)).toBe(100);
  });
  it("giá vào của lệnh mua nằm giữa SL và TP", () => {
    expect(clampDraft("entry", 97, draft({ side: "buy" }), { ...rules, band: null })).toBe(98.5);
    expect(clampDraft("entry", 110, draft({ side: "buy", tp: "100.5" }), { ...rules, band: null, ask: undefined })).toBe(100);
  });
  it("chưa biết phía thì SL/TP không bị kẹp phía; dải rỗng thì trả null", () => {
    expect(clampDraft("sl", 120, draft({ side: null }), rules)).toBe(120);
    expect(clampDraft("entry", 100, draft({ sl: "", tp: "" }), { ...rules, band: { min: 100.1, max: 100.2 } })).toBeNull();
  });
  it("lệnh thị trường dùng giá tham chiếu làm mốc cho SL/TP", () => {
    const m = draft({ type: "market", price: "", ref: "100.2", sl: "99", tp: "" });
    expect(clampDraft("sl", 101, m, rules)).toBe(99.5);
  });
  it("không bao giờ cho giá nhỏ hơn một tick", () => { expect(clampDraft("sl", -5, draft(), rules)).toBe(0.5); });
});

describe("kiểm lệnh theo quy tắc phiếu lệnh và máy chủ", () => {
  const ok = { side: "buy" as const, price: 100, sl: 98, tp: 104 };
  it("hợp lệ", () => { expect(checkOrder(ok, rules)).toEqual({ ok: true }); });
  it("ngoài dải giá: invalid_price_band", () => {
    const r = checkOrder({ ...ok, price: 106, tp: 110 }, { ...rules, ask: undefined });
    expect(r).toMatchObject({ ok: false, code: "invalid_price_band" });
  });
  it("mua giới hạn không thấp hơn ask: invalid_price_side; bán không cao hơn bid: invalid_price_side", () => {
    expect(checkOrder({ ...ok, price: 101, tp: 106 }, rules)).toMatchObject({ ok: false, code: "invalid_price_side" });
    expect(checkOrder({ side: "sell", price: 99, sl: 101, tp: 95 }, rules)).toMatchObject({ ok: false, code: "invalid_price_side" });
  });
  it("SL/TP sai phía: invalid_price_side", () => {
    expect(checkOrder({ ...ok, sl: 101 }, rules)).toMatchObject({ ok: false, code: "invalid_price_side" });
    expect(checkOrder({ side: "sell", price: 101, sl: 99, tp: 97 }, rules)).toMatchObject({ ok: false, code: "invalid_price_side" });
  });
  it("không có ask/bid hoặc dải thì không kiểm các rào đó", () => { expect(checkOrder({ ...ok, price: 150, tp: 160 }, { tick: 0.5, band: null })).toEqual({ ok: true }); });
});

describe("điền phiếu lệnh từ hình", () => {
  it("chuỗi theo bước giá, loại giới hạn, không có khối lượng", () => {
    expect(sketchToFill({ side: "sell", price: 65432, sl: 65500.5, tp: 65300 }, 0.5)).toEqual({ side: "sell", type: "limit", price: "65432.0", sl: "65500.5", tp: "65300.0" });
    expect(fmtPrice(0.3, 0.1)).toBe("0.3");
    expect(fmtPrice(5, 1)).toBe("5");
  });
});
