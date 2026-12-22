import { expect, test } from "@playwright/test";
import { enterChartMode, pickTool, signInMock } from "./helpers";

test("tìm chỉ báo theo tên và nhóm, cấu hình sau khi thêm", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInMock(page);
  await page.goto("/trade/BTC-USD-261225");
  await enterChartMode(page, false);
  await page.getByRole("button", { name: "Chỉ báo", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Chỉ báo biểu đồ" });
  await panel.getByRole("button", { name: "Động lượng" }).click();
  const search = panel.getByRole("searchbox", { name: "Tìm chỉ báo" });
  await search.fill("suc manh");
  await expect(panel.getByRole("button", { name: "Thêm EMA" })).toHaveCount(0);
  await panel.getByRole("button", { name: "Thêm RSI" }).click();
  await panel.getByRole("button", { name: /^Đã thêm/ }).click();
  await expect(panel.getByText("RSI(14)", { exact: true })).toHaveCount(2);
  await expect(panel.getByRole("button", { name: "Ẩn RSI(14)" })).toBeVisible();
});

test("vẽ theo nến, hoàn tác, làm lại và lưu riêng từng khung", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signInMock(page);
  await page.goto("/trade/BTC-USD-261225");
  await expect(page.getByRole("button", { name: "Con trỏ (thoát công cụ)" })).toBeEnabled();
  await pickTool(page, "fibonacci");
  const chart = page.getByTestId("chart");
  const bounds = (await chart.boundingBox())!; // ngăn giá nằm trên cùng (ít nhất 59 px ở 1440x900); chỉ bấm trong ngăn này
  await page.mouse.click(bounds.x + bounds.width * 0.33, bounds.y + 20);
  await expect(page.getByRole("status").filter({ hasText: "Chọn điểm 2/2" })).toBeVisible();
  await page.mouse.click(bounds.x + bounds.width * 0.58, bounds.y + 42);
  const drawings = page.getByRole("button", { name: /Bản vẽ đã lưu/ });
  await expect(drawings).toBeVisible();
  await drawings.click();
  await expect(page.getByRole("menuitemradio").last()).toHaveText(/Fibonacci hồi quy/);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Hoàn tác bản vẽ" }).click();
  await expect(drawings).toHaveCount(0);
  await page.getByRole("button", { name: "Làm lại bản vẽ" }).click();
  await expect(drawings).toBeVisible();
  await page.getByRole("radio", { name: "15m", exact: true }).click();
  await expect(drawings).toHaveCount(0);
  await page.getByRole("radio", { name: "5m", exact: true }).click();
  await expect(drawings).toBeVisible();
  await page.reload();
  await expect(drawings).toBeVisible();
  await page.goto("/trade/XAU-USD-26Z");
  await expect(page.getByRole("button", { name: "Con trỏ (thoát công cụ)" })).toBeEnabled();
  await expect(drawings).toHaveCount(0);
  expect(errors).toEqual([]);
});
