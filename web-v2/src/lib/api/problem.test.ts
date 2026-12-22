import { describe, expect, it } from "vitest";
import { ApiError, friendly } from "./problem";

describe("friendly", () => {
  it("mã nghiệp vụ -> lời giải thích, kèm detail nếu có ích", () => {
    const f = friendly({ type: "x", title: "t", status: 422, code: "insufficient_margin", detail: "cần 10, khả dụng 5" });
    expect(f.message).toMatch(/Không đủ ký quỹ/); expect(f.message).toMatch(/cần 10/);
  });
  it("lỗi theo ô", () => { expect(friendly(new ApiError({ type: "x", title: "t", status: 422, code: "validation_error", errors: [{ field: "qty", message: "sai" }] })).fields).toEqual({ qty: "sai" }); });
  it("lỗi mạng (không phải Problem) -> thông báo mạng, không ném", () => { expect(friendly(new TypeError("fetch failed")).message).toMatch(/kết nối/); expect(friendly(undefined).status).toBe(0); });
  it("404 không mã = endpoint mới chưa có; 403 đánh dấu forbidden", () => {
    expect(friendly({ type: "x", title: "Not Found", status: 404 }).message).toMatch(/chưa có/);
    expect(friendly({ type: "x", title: "t", status: 403, code: "forbidden_scope" }).forbidden).toBe(true);
  });
  it("lỗi thanh toán: câu trung tính tiếng Việt, không lộ mã hay chi tiết kỹ thuật", () => {
    for (const code of ["account_not_live", "payment_amount_out_of_range", "payment_expired", "payment_signature_invalid", "payments_disabled"]) {
      const f = friendly({ type: "x", title: "t", status: 422, code, detail: "SELECT secret FROM payment_intents" });
      expect(f.message, code).toMatch(/[ạảãàáâăêôơưđ]/i); expect(f.message).not.toMatch(code); expect(f.message).not.toMatch(/SELECT|payment_intents/);
    }
  });
});
