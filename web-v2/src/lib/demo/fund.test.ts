import { describe, expect, it } from "vitest";
import { Decimal } from "@/lib/money";
import { DEMO_FUND_LIMIT, fundView, grantAmount, parseFundStatus } from "./fund";

describe("grantAmount (hạn mức 10.000)", () => {
  it("lần đầu cấp đủ một bước", () => expect(grantAmount("0").toFixed(2)).toBe("5000.00"));
  it("còn 4.000 thì chỉ nhận 4.000", () => expect(grantAmount("6000").toFixed(2)).toBe("4000.00"));
  it("chạm trần thì nhận 0", () => expect(grantAmount("10000").isZero()).toBe(true));
  it("đã vượt (dữ liệu lỗi) vẫn không âm", () => expect(grantAmount("12000").isZero()).toBe(true));
  it("nhận lặp: tổng không bao giờ vượt hạn mức", () => {
    let got = new Decimal(0);
    for (let n = 0; n < 10; n++) got = got.plus(grantAmount(got));
    expect(got.toFixed(2)).toBe(DEMO_FUND_LIMIT);
  });
  it("lãi giao dịch không đổi phần còn lại: chỉ tổng NHẬN được truyền vào", () => expect(grantAmount("5000").toFixed(2)).toBe("5000.00"));
});

describe("parseFundStatus / fundView", () => {
  it("nhận phản hồi đủ trường", () => expect(parseFundStatus({ received_total: "5000", limit: "10000", remaining: "5000" })).toEqual({ received_total: "5000.00", limit: "10000.00", remaining: "5000.00" }));
  it("thiếu trường hoặc sai kiểu thì null", () => { expect(parseFundStatus({ received_total: "5000" })).toBeNull(); expect(parseFundStatus(null)).toBeNull(); expect(parseFundStatus({ received_total: "x", limit: "1", remaining: "1" })).toBeNull(); });
  it("remaining âm bị kẹp về 0", () => expect(parseFundStatus({ received_total: "11000", limit: "10000", remaining: "-1000" })!.remaining).toBe("0.00"));
  it("chưa chạm trần: còn nhận được, nút mở", () => { const v = fundView({ received_total: "5000.00", limit: "10000.00", remaining: "5000.00" })!; expect(v.reached).toBe(false); expect(v.pct).toBe(50); expect(v.label).toContain("5.000"); expect(v.label).toContain("10.000"); });
  it("chạm trần: khóa và có chữ giải thích", () => { const v = fundView({ received_total: "10000.00", limit: "10000.00", remaining: "0.00" })!; expect(v.reached).toBe(true); expect(v.pct).toBe(100); expect(v.hint).toMatch(/Đặt lại tài khoản demo/); });
  it("không có thông tin: null (giao diện không tự bịa số)", () => expect(fundView(undefined)).toBeNull());
});
