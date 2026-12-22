import { describe, expect, it } from "vitest";
import { GAP, INFO_H, panelRects, REF, type PanelId, type Rect } from "./layout-spec";

describe("panelRects khớp bảng Pixel spec", () => {
  it("ở khung tham chiếu 2186x1220 đúng từng số của bảng", () => {
    expect(panelRects(REF.w, REF.h)).toEqual({
      info: { x: 0, y: 0, w: 1746, h: 42 }, chart: { x: 0, y: 45, w: 1351, h: 563 }, book: { x: 1354, y: 45, w: 392, h: 563 },
      bottom: { x: 0, y: 611, w: 1746, h: 608 }, ticket: { x: 1749, y: 0, w: 437, h: 1219 },
    });
  });
});

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
describe.each([[1920, 1004], [1366, 700], [2560, 1300], [1024, 600]])("%ix%i", (w, h) => {
  const r = panelRects(w, h), ids = Object.keys(r) as PanelId[];
  it("các panel không chồng nhau", () => { for (const a of ids) for (const b of ids) if (a < b) expect(overlap(r[a], r[b]), `${a} x ${b}`).toBe(false); });
  it("thanh info luôn cao 42 và khe giữa các panel là 3 px", () => {
    expect(r.info.h).toBe(INFO_H); expect(r.chart.y - (r.info.y + r.info.h)).toBe(GAP); expect(r.book.x - (r.chart.x + r.chart.w)).toBe(GAP);
    expect(r.bottom.y - (r.chart.y + r.chart.h)).toBe(GAP); expect(r.ticket.x - (r.book.x + r.book.w)).toBe(GAP);
  });
  it("phủ kín khung: cột phải chạm mép phải, hàng dưới chạm mép dưới (chừa 1 px của bảng tham chiếu)", () => {
    expect(r.ticket.x + r.ticket.w).toBe(w); expect(r.bottom.y + r.bottom.h).toBe(h - 1); expect(r.ticket.y + r.ticket.h).toBe(h - 1);
  });
  it("ticket chiếm trọn cột phải, từ đỉnh tới đáy", () => { expect(r.ticket.y).toBe(0); expect(r.ticket.y + r.ticket.h).toBe(r.bottom.y + r.bottom.h); });
});
