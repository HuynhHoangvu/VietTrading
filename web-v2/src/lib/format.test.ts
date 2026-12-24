import { describe, expect, it } from "vitest";
import { setRuntimeLocale } from "@/i18n/runtime";
import { fmtMoney, fmtNumber, fmtPercent } from "./format";
import { dec, isMultipleOf, roundToStep } from "./money";

describe("format vi-VN", () => {
  it("nhóm nghìn bằng dấu chấm, thập phân bằng dấu phẩy", () => {
    expect(fmtNumber("1234.5")).toBe("1.234,50");
    expect(fmtMoney("-10000", "USD")).toBe("-10.000,00 USD");
    expect(fmtPercent("12.5")).toBe("12,50%");
  });
  it("tiếng Anh: dấu phẩy nhóm nghìn, dấu chấm thập phân", () => {
    setRuntimeLocale("en");
    try { expect(fmtNumber("1234.5")).toBe("1,234.50"); expect(fmtMoney("-10000", "USD")).toBe("-10,000.00 USD"); expect(fmtPercent("12.5")).toBe("12.50%"); } finally { setRuntimeLocale("vi"); }
  });
  it("giá trị hỏng -> gạch ngang", () => { expect(fmtNumber(undefined)).toBe("—"); expect(fmtNumber("abc")).toBe("—"); });
});
describe("money", () => {
  it("không sai số float: 0.1 + 0.2 = 0.3 theo Decimal", () => { expect(dec("0.1")!.plus(dec("0.2")!).toString()).toBe("0.3"); });
  it("bội của bước", () => {
    expect(isMultipleOf(dec("0.3")!, dec("0.1")!)).toBe(true);
    expect(isMultipleOf(dec("0.35")!, dec("0.1")!)).toBe(false);
  });
  it("làm tròn theo bước", () => { expect(roundToStep(dec("2000.37")!, dec("0.25")!)).toBe("2000.25"); });
});
