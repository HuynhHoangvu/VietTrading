import { expect, test } from "@playwright/test";
import { signInMock } from "./helpers";

// Bảng tin vĩ mô trên dashboard (dữ liệu giả của lớp mock): lịch sắp tới đúng thứ tự, tin có link ra nguồn gốc.
test("dashboard hiển thị lịch kinh tế và tin vĩ mô", async ({ page }) => {
  await signInMock(page);
  await page.goto("/dashboard");
  await expect(page.getByText("Lịch kinh tế sắp tới")).toBeVisible();
  const ev = page.getByTestId("news-event");
  await expect(ev).toHaveCount(2);
  await expect(ev.first()).toContainText("GDP q/q"); // gần giờ hơn nên đứng trước CPI
  await expect(ev.nth(1)).toContainText("Dự báo 0.3%");
  const hl = page.getByTestId("news-headline");
  await expect(hl).toHaveCount(2);
  await expect(hl.first().locator("a")).toHaveAttribute("href", /federalreserve\.gov/);
  await expect(hl.first().locator("a")).toHaveAttribute("rel", /noopener/);
});
