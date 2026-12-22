import { expect, test } from "@playwright/test";
import { signInMock } from "./helpers";

test("cài đặt: sửa hồ sơ, đổi mật khẩu, màu tăng giảm và khung mặc định được nhớ", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInMock(page); await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Cài đặt" })).toBeVisible();
  // Hồ sơ
  const save = page.getByRole("button", { name: "Lưu thay đổi" });
  await expect(save).toBeDisabled();
  await page.locator("#st-name").fill("Nguyễn Văn Thử");
  await page.locator("#st-phone").fill("0901234567");
  await save.click();
  await expect(page.getByText("Đã lưu hồ sơ", { exact: true })).toBeVisible();
  await expect(page.locator("#st-name")).toHaveValue("Nguyễn Văn Thử");
  // Bảo mật: sai mật khẩu hiện tại báo lỗi; đúng thì đổi được
  await page.getByRole("tab", { name: "Bảo mật" }).click();
  const change = page.getByRole("button", { name: "Đổi mật khẩu", exact: true });
  await page.locator("#st-cur").fill("saimatkhau1");
  await page.locator("#st-new").fill("MatKhauMoi2026x");
  await expect(change).toBeDisabled(); // chưa nhập lại
  await page.locator("#st-again").fill("MatKhauMoi2026x");
  await change.click();
  await expect(page.getByText("Mật khẩu hiện tại không đúng.").first()).toBeVisible();
  await page.locator("#st-cur").fill("matkhau123");
  await change.click();
  await expect(page.getByText("Đã đổi mật khẩu", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Đăng xuất thiết bị khác" }).click();
  await expect(page.getByText(/thiết bị/).first()).toBeVisible();
  // Giao diện
  await page.getByRole("tab", { name: "Giao diện" }).click();
  await page.getByRole("radio", { name: "Đỏ tăng, xanh giảm" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-colors", "reverse");
  await page.getByRole("radio", { name: "1h", exact: true }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-colors", "reverse"); // không nháy: đặt trước khi trang hiện
  await page.getByRole("tab", { name: "Giao diện" }).click();
  await expect(page.getByRole("radio", { name: "1h", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: "e2e-screenshots/tmp-settings.png" });
  // Tài khoản giao dịch
  await page.getByRole("tab", { name: "Tài khoản giao dịch" }).click();
  await expect(page.getByTestId(/^acct-/).first()).toBeVisible();
});
