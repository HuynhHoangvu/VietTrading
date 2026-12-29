import { expect, test } from "@playwright/test";
import { signInMock } from "./helpers";

// Báo cáo giao dịch (mock): tổng, biểu đồ ECharts có canvas, danh sách báo cáo tự động, khách không vào được khu nhân viên.
test("quản lý xem báo cáo giao dịch với biểu đồ và bản chụp tự động", async ({ page }) => {
  await signInMock(page, "manager@demo.vn");
  await page.goto("/staff/reports");
  await page.getByRole("tab", { name: "Giao dịch" }).click();
  await expect(page.getByText("Số lệnh khớp")).toBeVisible();
  await expect(page.getByRole("img", { name: /phí thu và lãi lỗ/ }).locator("canvas")).toBeVisible();
  await expect(page.getByRole("img", { name: /phân bố lãi lỗ/ }).locator("canvas")).toBeVisible();
  await expect(page.getByText("Báo cáo tự động")).toBeVisible();
  await expect(page.getByText("21 thg 12, 2026")).toBeVisible();
  await page.getByRole("tab", { name: "Nạp/rút" }).click();
  await expect(page.getByText("Chỉ tính yêu cầu đã ghi sổ cái").first()).toBeVisible();
});
