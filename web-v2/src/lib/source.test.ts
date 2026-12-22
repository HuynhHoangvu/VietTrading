import { describe, expect, it } from "vitest";
import { sourceInfo } from "./source";

describe("sourceInfo", () => {
  it("OKX chỉ khi dữ liệu thật báo price_source=okx và không giả lập", () => expect(sourceInfo({ source: "okx", simulated: false }).label).toBe("OKX"));
  it("is_simulated thắng price_source", () => expect(sourceInfo({ source: "okx", simulated: true }).label).toBe("Mô phỏng"));
  it("sim hoặc thiếu nguồn: Mô phỏng", () => { expect(sourceInfo({ source: "sim" }).label).toBe("Mô phỏng"); expect(sourceInfo({}).label).toBe("Mô phỏng"); });
  it("yahoo: nhãn trễ ~15 phút, tông cảnh báo, không phải Mô phỏng", () => { const i = sourceInfo({ source: "yahoo", simulated: false }); expect(i.label).toBe("Trễ ~15 phút"); expect(i.tone).toBe("warn"); });
  it("vàng kỳ hạn okx_basis: ghi rõ là giá OKX cộng chênh lệch kỳ hạn, không phải Mô phỏng", () => { const i = sourceInfo({ source: "okx_basis", simulated: false }); expect(i.label).toBe("Giá OKX + chênh lệch kỳ hạn"); expect(i.tone).toBe("brand"); });
  it("chế độ mock luôn là Dữ liệu mẫu, không bao giờ ghi OKX", () => { expect(sourceInfo({ source: "okx", simulated: false, mock: true }).label).toBe("Dữ liệu mẫu"); expect(sourceInfo({ source: "sim", mock: true }).label).toBe("Dữ liệu mẫu"); });
});
