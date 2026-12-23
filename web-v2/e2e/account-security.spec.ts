import { expect, test } from "@playwright/test";
import { signInMock } from "./helpers";

// 2FA, quên/đặt lại mật khẩu, xác minh email, xoá tài khoản (lớp mock; logic thật được kiểm ở tests/test_api_account_security.py).
test("đăng nhập hai bước: sai mã báo lỗi, đúng mã vào được", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("mfa@demo.vn");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("matkhau123");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Xác thực hai bước" })).toBeVisible();
  await page.getByLabel("Mã xác thực").fill("000000");
  await page.getByRole("button", { name: "Xác nhận" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Mã không đúng");
  await page.getByLabel("Mã xác thực").fill("123456");
  await page.getByRole("button", { name: "Xác nhận" }).click();
  await expect(page).not.toHaveURL(/\/login/);
});

test("quên mật khẩu không lộ email có tồn tại; đặt lại với liên kết hỏng báo lỗi, liên kết đúng thành công", async ({ page }) => {
  await page.request.get("/forgot-password");
  await page.goto("/login");
  await page.getByRole("link", { name: "Quên mật khẩu?" }).click();
  await expect(page).toHaveURL(/forgot-password/);
  await page.getByLabel("Email").fill("ai-do@example.com");
  await page.getByRole("button", { name: "Gửi liên kết" }).click();
  await expect(page.getByText("Nếu email này có tài khoản")).toBeVisible();
  await page.goto("/reset-password?token=bad-token-0123456789abcd");
  await page.getByLabel("Mật khẩu mới").fill("Mat-khau-moi-42x");
  await page.getByLabel("Nhập lại").fill("Mat-khau-moi-42x");
  await page.getByRole("button", { name: "Đặt mật khẩu" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("không hợp lệ");
  await page.goto("/reset-password?token=good-token-0123456789abc");
  await page.getByLabel("Mật khẩu mới").fill("Mat-khau-moi-42x");
  await page.getByLabel("Nhập lại").fill("Mat-khau-moi-42x");
  await page.getByRole("button", { name: "Đặt mật khẩu" }).click();
  await expect(page.getByText("Đã đặt lại mật khẩu")).toBeVisible();
});

test("liên kết xác minh email", async ({ page }) => {
  await page.goto("/verify-email?token=good-token-0123456789abc");
  await expect(page.getByText("Đã xác minh")).toBeVisible();
  await page.goto("/verify-email?token=bad-token-0123456789abcd");
  await expect(page.locator("p[role=alert]")).toContainText("không hợp lệ");
});

test("cài đặt: bật 2FA hiện mã khôi phục, tắt cần mật khẩu và mã; xoá tài khoản bị chặn khi còn vị thế", async ({ page }) => {
  await signInMock(page);
  await page.goto("/account");
  await page.getByRole("tab", { name: /Bảo mật/ }).click();
  await page.getByRole("button", { name: "Bắt đầu thiết lập" }).click();
  await expect(page.getByTestId("totp-secret")).toHaveText("JBSWY3DPEHPK3PXP");
  await page.getByLabel("Mã 6 số", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Bật 2FA" }).click();
  await expect(page.getByText("Lưu 8 mã khôi phục")).toBeVisible();
  await page.getByRole("button", { name: "Tôi đã lưu" }).click();
  await expect(page.getByText("Đang bật")).toBeVisible();
  await page.getByRole("button", { name: "Tắt 2FA" }).first().click();
  await page.getByLabel("Mật khẩu", { exact: true }).fill("matkhau123");
  await page.getByLabel("Mã 6 số hoặc mã khôi phục").fill("123456");
  await page.getByRole("button", { name: "Tắt 2FA" }).last().click();
  await expect(page.getByText("Chưa bật")).toBeVisible();
  await page.getByRole("button", { name: "Xoá tài khoản" }).click();
  await page.getByLabel("Nhập mật khẩu để xác nhận").fill("co-vi-the-mo");
  await page.getByRole("button", { name: "Xoá vĩnh viễn" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("vị thế mở");
});
