import { expect, test } from "@playwright/test";

test("đăng nhập: có nút Google (tắt khi máy chủ chưa cấu hình), liên kết tạo tài khoản, lỗi từ callback hiện thành câu thân thiện", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/login?error=account_exists_password"); await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tiếp tục với Google" })).toBeDisabled();
  await expect(page.getByText("đã có tài khoản đăng nhập bằng mật khẩu")).toBeVisible();
  await page.request.get("/register"); // làm nóng route: dev server biên dịch lần đầu khi bấm sẽ nạp lại trang giữa chừng
  await page.getByRole("link", { name: "Tạo tài khoản" }).click();
  await expect(page).toHaveURL(/\/register$/);
});

test("đăng ký: kiểm tra phía trình duyệt, báo thiếu điều khoản, rồi vào được ứng dụng", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/register"); await page.waitForLoadState("networkidle");
  const submit = page.getByRole("button", { name: "Tạo tài khoản" });
  await submit.click();
  await expect(page.getByText("Vui lòng nhập họ và tên")).toBeVisible();
  await expect(page.getByText("Vui lòng nhập email")).toBeVisible();
  await page.getByLabel("Họ và tên").fill("Nguyen Van Thu");
  await page.getByLabel("Email").fill("nguyenvan@example.com");
  const pw = page.getByRole("textbox", { name: "Mật khẩu" });
  await pw.fill("nguyenvan1234");
  const rules = page.getByRole("list", { name: "Yêu cầu mật khẩu" });
  await expect(rules.locator("li[data-ok='false']")).toContainText("Không chứa phần tên của email");
  await submit.click();
  await expect(page.getByText("Mật khẩu chưa đạt các yêu cầu bên dưới")).toBeVisible();
  await pw.fill("Tr0ng-mat-khau-2026");
  await expect(rules.locator("li[data-ok='false']")).toHaveCount(0);
  await submit.click();
  await expect(page.getByText("Vui lòng xác nhận để tiếp tục")).toBeVisible();
  await page.getByRole("checkbox").check();
  await submit.click();
  await page.waitForURL((u) => !u.pathname.startsWith("/register"), { timeout: 10_000 });
});

test("đăng ký: email đã tồn tại báo 409 thân thiện", async ({ page }) => {
  await page.goto("/register"); await page.waitForLoadState("networkidle");
  await page.getByLabel("Họ và tên").fill("Khach Cu");
  await page.getByLabel("Email").fill("client@demo.vn");
  await page.getByRole("textbox", { name: "Mật khẩu" }).fill("Tr0ng-mat-khau-2026");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByText("Email này đã có tài khoản", { exact: false })).toBeVisible();
});

test("điện thoại 390px: không cuộn ngang, ẩn khối giới thiệu, vẫn có nút Google và biểu mẫu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/login", "/register"]) {
    await page.goto(path); await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.getByRole("complementary", { name: "Giới thiệu" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Tiếp tục với Google" })).toBeVisible();
  }
});
