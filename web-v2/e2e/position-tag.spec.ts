import { expect, test } from "@playwright/test";
import { signInMock } from "./helpers";

test("nhãn vị thế trên biểu đồ: hiện hướng, khối lượng, lãi/lỗ; bấm 2 lần để đóng nhanh", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInMock(page); await page.goto("/trade/XAU-USD-26Z");
  await expect(page.getByTestId("last-price")).not.toHaveText("—");
  await page.locator("#t-qty").fill("0.10");
  await page.getByRole("button", { name: "Bán / Short" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận đặt lệnh" }).click();
  await expect(page.getByText("Lệnh đã khớp").first()).toBeVisible({ timeout: 8000 });
  const tag = page.locator('[data-testid^="pos-tag-"]:not([data-testid^="pos-tag-pnl"])').filter({ hasText: "Short 0,1" }).first();
  await expect(tag).toBeVisible();
  const id = (await tag.getAttribute("data-testid"))!;
  await expect(tag.locator('[data-testid^="pos-tag-pnl-"]')).toBeVisible();
  const x = tag.getByRole("button", { name: /Chốt lệnh \d+/ });
  await expect(x).toHaveCSS("opacity", "0"); // chưa rê chuột: ẩn
  await tag.hover();
  await expect(x).toHaveCSS("opacity", "1");
  await page.locator('[data-panel="chart"]').screenshot({ path: "e2e-screenshots/tmp-pos-tag.png" });
  await x.click(); // hỏi lại, chưa đóng
  await expect(tag.getByText("Chốt lệnh này?")).toBeVisible();
  await tag.getByRole("button", { name: "Không" }).click();
  await expect(tag).toBeVisible();
  await tag.hover(); await x.click();
  await tag.getByRole("button", { name: "Chốt", exact: true }).click();
  await expect(page.getByText(/Đã đóng vị thế/).first()).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId(id)).toHaveCount(0);
});
