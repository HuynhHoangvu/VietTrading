import { describe, expect, it } from "vitest";
import { bandOf, labelOf, parseSentiment } from "./sentiment";

describe("sentiment", () => {
  it("14 là Cực kỳ sợ hãi, 13 cũng vậy", () => { expect(labelOf(14)).toBe("Cực kỳ sợ hãi"); expect(labelOf(13)).toBe("Cực kỳ sợ hãi"); });
  it("các ngưỡng", () => { expect(bandOf(24)).toBe("extreme_fear"); expect(bandOf(25)).toBe("fear"); expect(bandOf(50)).toBe("neutral"); expect(bandOf(60)).toBe("greed"); expect(bandOf(80)).toBe("extreme_greed"); });
  it("nhãn của nguồn được ưu tiên khi nhận ra", () => expect(labelOf(30, "Extreme Fear")).toBe("Cực kỳ sợ hãi"));
  it("nhận đúng dạng phản hồi của máy chủ: lịch sử mới nhất trước, hôm qua = phần tử 1, tuần trước = phần tử 7", () => {
    const h = Array.from({ length: 30 }, (_, k) => ({ time: `t${k}`, value: 14 + k }));
    const s = parseSentiment({ source: "alternative.me", as_of: "2026-12-21T00:00:00Z", value: 14, classification: "Extreme Fear", classification_vi: "Cực kỳ sợ hãi", stale: false, history: h });
    expect(s).toMatchObject({ value: 14, label: "Cực kỳ sợ hãi", yesterday: 15, last_week: 21, stale: false });
    expect(s!.history[0]).toBe(43); expect(s!.history.at(-1)).toBe(14);
  });
  it("bỏ giá trị ngoài 0-100 và chấp nhận cờ stale", () => { const s = parseSentiment({ source: "x", value: 40, stale: true, history: [{ value: 40 }, { value: 200 }] }); expect(s).toMatchObject({ stale: true, yesterday: null }); expect(s!.label).toBe("Sợ hãi"); });
  it("thiếu value hoặc source thì null (không tự bịa)", () => { expect(parseSentiment({ source: "x" })).toBeNull(); expect(parseSentiment({ value: 5 })).toBeNull(); expect(parseSentiment(null)).toBeNull(); });
});
