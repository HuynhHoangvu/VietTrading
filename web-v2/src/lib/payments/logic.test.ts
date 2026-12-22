import { describe, expect, it } from "vitest";
import { Decimal } from "@/lib/money";
import { checkAmount, estimateUsd, fmtUsd, fmtVnd, formatVndInput, isTerminal, parseVnd, PAYMENT_STATUS, pollDelay, POLL_MAX_MS, readResultParams, safeRedirectUrl } from "./logic";

describe("định dạng VND", () => {
  it("nhóm nghìn, bỏ ký tự lạ và số 0 đầu", () => {
    expect(formatVndInput("1500000")).toBe("1.500.000");
    expect(formatVndInput("1.500.000đ")).toBe("1.500.000");
    expect(formatVndInput("0012")).toBe("12");
    expect(formatVndInput("abc")).toBe("");
    expect(formatVndInput("000")).toBe("");
  });
  it("parseVnd: chỉ số nguyên dương", () => {
    expect(parseVnd("1.500.000")?.toFixed(0)).toBe("1500000");
    expect(parseVnd("")).toBeNull();
    expect(parseVnd("0")).toBeNull();
  });
  it("fmtVnd từ chuỗi thập phân hợp đồng", () => {
    expect(fmtVnd("100000.00")).toBe("100.000");
    expect(fmtVnd("100000000")).toBe("100.000.000");
    expect(fmtVnd(null)).toBe("—");
  });
});

describe("ước tính USD bằng Decimal", () => {
  it("chia đúng, không sai số float", () => {
    expect(estimateUsd(new Decimal(100000), "25000")?.toFixed(8)).toBe("4.00000000");
    expect(estimateUsd(new Decimal(123456), "25000")?.toFixed(8)).toBe("4.93824000");
    // 0.1 + 0.2 kiểu float: 30000 / 25000 = 1.2 chính xác
    expect(estimateUsd(new Decimal(30000), "25000")?.toFixed(8)).toBe("1.20000000");
  });
  it("làm tròn 8 chữ số thập phân (half-even)", () => {
    expect(estimateUsd(new Decimal(100000), "30000")?.toFixed(8)).toBe("3.33333333");
    expect(estimateUsd(new Decimal(200000), "30000")?.toFixed(8)).toBe("6.66666667");
  });
  it("ca biên: thiếu số liệu hoặc tỷ giá không dương", () => {
    expect(estimateUsd(null, "25000")).toBeNull();
    expect(estimateUsd(new Decimal(1000), "0")).toBeNull();
    expect(estimateUsd(new Decimal(1000), "-1")).toBeNull();
    expect(estimateUsd(new Decimal(1000), undefined)).toBeNull();
    expect(estimateUsd(new Decimal(1), "25000")?.toFixed(8)).toBe("0.00004000");
  });
  it("fmtUsd: tối thiểu 2, tối đa 8 chữ số thập phân", () => {
    expect(fmtUsd("4.00000000")).toBe("4,00");
    expect(fmtUsd("4.93824000")).toBe("4,93824");
    expect(fmtUsd("1234.5")).toBe("1.234,50");
    expect(fmtUsd(new Decimal("0.00004"))).toBe("0,00004");
    expect(fmtUsd("abc")).toBe("—");
  });
});

describe("kiểm số tiền theo cấu hình", () => {
  const cfg = { min_vnd: "100000", max_vnd: "100000000" };
  it("đúng biên thì hợp lệ", () => { expect(checkAmount(new Decimal(100000), cfg)).toBeNull(); expect(checkAmount(new Decimal(100000000), cfg)).toBeNull(); });
  it("dưới min và trên max bị báo", () => {
    expect(checkAmount(new Decimal(99999), cfg)).toMatch(/tối thiểu là 100\.000 VND/);
    expect(checkAmount(new Decimal(100000001), cfg)).toMatch(/tối đa mỗi lần là 100\.000\.000 VND/);
  });
  it("rỗng thì yêu cầu nhập", () => expect(checkAmount(null, cfg)).toMatch(/Nhập/));
});

describe("ánh xạ trạng thái", () => {
  it("nhãn tiếng Việt đúng", () => {
    expect(Object.fromEntries(Object.entries(PAYMENT_STATUS).map(([k, v]) => [k, v.label]))).toEqual({ created: "Đang chờ", paid: "Đã nạp", failed: "Thất bại", expired: "Hết hạn", cancelled: "Đã huỷ" });
  });
  it("chỉ created là chưa xong", () => { expect(isTerminal("created")).toBe(false); expect(isTerminal(undefined)).toBe(false); for (const s of ["paid", "failed", "expired", "cancelled"] as const) expect(isTerminal(s)).toBe(true); });
});

describe("poll", () => {
  it("2 giây một lần khi chưa xong", () => { expect(pollDelay(undefined, 0)).toBe(2000); expect(pollDelay("created", 28_000)).toBe(2000); });
  it("dừng khi đơn ở trạng thái cuối", () => { for (const s of ["paid", "failed", "expired", "cancelled"] as const) expect(pollDelay(s, 1000)).toBe(false); });
  it("dừng khi quá 30 giây", () => { expect(pollDelay("created", POLL_MAX_MS - 1)).toBe(2000); expect(pollDelay("created", POLL_MAX_MS)).toBe(false); });
});

describe("an toàn chuyển hướng và tham số URL", () => {
  it("chỉ http(s) hoặc đường dẫn nội bộ", () => {
    expect(safeRedirectUrl("https://sandbox.vnpayment.vn/pay?x=1")).toBe("https://sandbox.vnpayment.vn/pay?x=1");
    expect(safeRedirectUrl("/dev/fake-vnpay?a=1")).toBe("/dev/fake-vnpay?a=1");
    for (const bad of ["javascript:alert(1)", "//evil.example", "/\\evil.example", "data:text/html,x", "", null, undefined, "not a url"]) expect(safeRedirectUrl(bad as string)).toBeNull();
  });
  it("readResultParams gom vnp_* và id hợp lệ", () => {
    const r = readResultParams(new URLSearchParams("vnp_TxnRef=T1&vnp_ResponseCode=00&vnp_SecureHash=h&id=7&x=1"));
    expect(r).toEqual({ txnRef: "T1", id: 7, vnp: { vnp_TxnRef: "T1", vnp_ResponseCode: "00", vnp_SecureHash: "h" } });
    expect(readResultParams(new URLSearchParams("id=abc")).id).toBeNull();
    expect(readResultParams(new URLSearchParams("id=-3")).id).toBeNull();
  });
});
