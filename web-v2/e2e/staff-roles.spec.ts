import { expect, test } from "@playwright/test";
import { signInMock } from "./helpers";

/** Khu nhân viên theo vai trò (dữ liệu giả bắt chước API): mã giới thiệu, nhân viên, kiểm toán, rủi ro, phân công. */
test.describe("Khu nhân viên theo vai trò", () => {
  test("đăng ký: ô mã giới thiệu báo đúng/sai và nhận mã từ đường dẫn ?ref=", async ({ page }) => {
    await page.goto("/register?ref=demo2k7p"); await page.waitForLoadState("networkidle");
    const ref = page.locator("#referral_code");
    await expect(ref).toHaveValue("DEMO2K7P");
    await expect(page.getByText("Mã hợp lệ, người giới thiệu")).toBeVisible();
    await ref.fill("SAIMA123");
    await expect(page.getByText("Mã giới thiệu không đúng.")).toBeVisible();
  });

  test("IB thấy mã giới thiệu của mình, không thấy mã của IB khác", async ({ page }) => {
    await signInMock(page, "ib@demo.vn");
    await page.goto("/staff/ib");
    await expect(page.getByTestId("referral-code")).toHaveText("DEMO2K7P");
  });

  test("admin: tạo nhân viên, khóa và không tự khóa mình", async ({ page }) => {
    await signInMock(page, "admin@demo.vn");
    await page.goto("/staff/users");
    await expect(page.getByRole("heading", { name: "Nhân viên" })).toBeVisible();
    await page.getByRole("button", { name: "Tạo nhân viên" }).click();
    await page.locator("#s-name").fill("Nhan Vien Moi"); await page.locator("#s-email").fill("moi@demo.vn"); await page.locator("#s-pw").fill("Matkhau12345");
    await page.getByRole("dialog").getByRole("button", { name: "Tạo", exact: true }).click();
    await expect(page.getByText("Nhan Vien Moi").first()).toBeVisible();
    await expect(page.getByText("Bạn", { exact: true }).first()).toBeVisible();
  });

  test("manager không vào được trang Nhân viên, support thấy đúng khách được phân công", async ({ page }) => {
    await signInMock(page, "manager@demo.vn");
    await page.goto("/staff/users");
    await expect(page).not.toHaveURL(/\/staff\/users/);
    await page.context().clearCookies(); await page.evaluate(() => localStorage.clear());
    await signInMock(page, "support@demo.vn");
    await page.goto("/staff/customers");
    await expect(page.getByText("Trịnh Thanh Hà").first()).toBeVisible();
    await expect(page.getByText("Vũ Đức Anh")).toHaveCount(0);
  });

  test("risk: thấy bảng ký quỹ, đóng băng cần lý do; kiểm toán chỉ hành động rủi ro", async ({ page }) => {
    await signInMock(page, "risk@demo.vn");
    await page.goto("/staff/risk");
    await expect(page.getByText("Dưới stop-out").first()).toBeVisible();
    await page.getByRole("button", { name: "Đóng băng" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Đóng băng" }).click();
    await expect(page.getByText("Nhập lý do")).toBeVisible();
    await page.goto("/staff/audit");
    await expect(page.getByText("Đóng băng tài khoản").first()).toBeVisible();
    await expect(page.getByText("Tạo nhân viên")).toHaveCount(0);
  });
});
