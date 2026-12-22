import { describe, expect, it } from "vitest";
import { passwordOk, passwordRules, strength } from "./password";

describe("quy tắc mật khẩu (khớp máy chủ)", () => {
  it("chấp nhận mật khẩu đủ dài, có chữ và số", () => { expect(passwordOk("Tr0ng-mat-khau-2026", "a@b.co")).toBe(true); });
  it.each([["short1", "len"], ["passwordpassword", "mix"], ["1234567890", "mix"], ["aaaaaaaaaa1", "common"]])("%s vi phạm %s", (pw, id) => {
    const bad = passwordRules(pw).filter((r) => !r.ok).map((r) => r.id);
    expect(bad).toContain(id);
    expect(passwordOk(pw)).toBe(false);
  });
  it("không chứa phần tên email từ 4 ký tự trở lên", () => {
    expect(passwordOk("nguyenvan1234", "nguyenvan@x.co")).toBe(false);
    expect(passwordOk("abc12345678x", "abc@x.co")).toBe(true); // phần tên chỉ 3 ký tự: không áp dụng
  });
  it("mật khẩu phổ biến bị chặn không phân biệt hoa thường", () => { expect(passwordOk("Password123")).toBe(false); });
  it("thanh độ mạnh: rỗng 0, vi phạm tối đa 2, đạt đủ 3, đạt đủ và từ 14 ký tự 4", () => {
    expect(strength("")).toBe(0);
    expect(strength("abc")).toBeLessThanOrEqual(2);
    expect(strength("Matkhau-moi-12")).toBe(4);
    expect(strength("Kh0ngdoan10x")).toBe(3);
  });
});
