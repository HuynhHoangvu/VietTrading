import { beforeEach, describe, expect, it } from "vitest";
import { editDrawings, emptyHistory, localStorageRepository, parseDrawing, redoDrawing, undoDrawing } from "./store";
import type { Drawing } from "./types";

const trend = (id: string, price = 100): Drawing => ({ id, tool: "trend", anchors: [{ time: 1000, price }, { time: 2000, price: price + 5 }], style: { color: "brand", width: 1.5, dash: "solid" } });

describe("lịch sử hoàn tác", () => {
  it("thêm, sửa neo, xoá, hoàn tác, làm lại", () => {
    let h = emptyHistory();
    h = editDrawings(h, [trend("a")]);
    h = editDrawings(h, [{ ...trend("a"), anchors: [{ time: 1000, price: 111 }, { time: 2000, price: 105 }] }]);
    h = editDrawings(h, []);
    expect(h.current).toEqual([]);
    h = undoDrawing(h); expect(h.current[0]!.anchors[0]!.price).toBe(111);
    h = undoDrawing(h); expect(h.current[0]!.anchors[0]!.price).toBe(100);
    h = redoDrawing(h); expect(h.current[0]!.anchors[0]!.price).toBe(111);
    h = editDrawings(h, [trend("b")]);
    expect(h.future).toEqual([]);
  });
  it("hoàn tác khi chưa có gì giữ nguyên", () => { const h = emptyHistory(); expect(undoDrawing(h)).toBe(h); expect(redoDrawing(h)).toBe(h); });
});

describe("DrawingRepository (localStorage)", () => {
  beforeEach(() => localStorage.clear());
  it("lưu rồi nạp lại bằng nhau", () => {
    const items = [trend("a"), { ...trend("b", 50), locked: true, hidden: true, style: { color: "up" as const, width: 3, dash: "dashed" as const } }];
    localStorageRepository.save("k", items);
    expect(localStorageRepository.load("k")).toEqual(items);
  });
  it("bản nạp có hình hỏng thì giữ các hình còn lại", () => {
    const raw = [trend("ok1"), { id: "x", tool: "da-go", anchors: [] }, { ...trend("sai-neo"), anchors: [{ time: 1, price: 1 }] },
      { ...trend("nan"), anchors: [{ time: 1000, price: Number.NaN }, { time: 2, price: 3 }] }, { ...trend("thoi-gian-le"), anchors: [{ time: 1.5, price: 1 }, { time: 2, price: 3 }] },
      null, 5, "x", trend("ok2")];
    localStorage.setItem("k", JSON.stringify(raw));
    expect(localStorageRepository.load("k").map((d) => d.id)).toEqual(["ok1", "ok2"]);
  });
  it("dữ liệu không phải mảng hoặc JSON hỏng thì trả rỗng", () => {
    localStorage.setItem("k", "{}"); expect(localStorageRepository.load("k")).toEqual([]);
    localStorage.setItem("k", "{hỏng"); expect(localStorageRepository.load("k")).toEqual([]);
    expect(localStorageRepository.load("khong-co")).toEqual([]);
  });
  it("hình lưu bản cũ (chưa có style) lấy style mặc định của công cụ", () => {
    const old = { id: "a", tool: "fibonacci", anchors: [{ time: 1, price: 2 }, { time: 3, price: 4 }] };
    expect(parseDrawing(old)?.style).toEqual({ color: "brand", width: 1.5, dash: "solid" });
  });
  it("style sai (màu không phải token, độ dày vô lý) bị thay bằng mặc định", () => {
    const d = parseDrawing({ ...trend("a"), style: { color: "#ff0000", width: 999, dash: "x" } });
    expect(d?.style).toEqual({ color: "brand", width: 1.5, dash: "solid" });
  });
  it("ghi chú quá 120 ký tự hoặc thiếu nội dung thì bỏ", () => {
    const t = { id: "t", tool: "text", anchors: [{ time: 1, price: 2 }] };
    expect(parseDrawing({ ...t, text: "ok" })).not.toBeNull();
    expect(parseDrawing({ ...t, text: "x".repeat(121) })).toBeNull();
    expect(parseDrawing(t)).toBeNull();
  });
});
