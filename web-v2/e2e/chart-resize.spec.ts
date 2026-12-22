import { expect, test } from "@playwright/test";
import { signInMock } from "./helpers";

const h = async (page: import("@playwright/test").Page, panel: string) => (await page.locator(`[data-panel="${panel}"]`).boundingBox())!.height;

test("kéo thanh chia đổi chiều cao biểu đồ, nhấp đúp đặt lại, toàn màn hình thoát bằng Esc", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInMock(page); await page.goto("/trade/XAU-USD-26Z");
  const sep = page.getByRole("separator", { name: /chiều cao biểu đồ/ });
  const h0 = await h(page, "chart"), b0 = await h(page, "bottom");
  const box = (await sep.boundingBox())!;
  await page.mouse.move(box.x + 200, box.y + box.height / 2);
  await page.mouse.down(); await page.mouse.move(box.x + 200, box.y + 250, { steps: 6 }); await page.mouse.up();
  const h1 = await h(page, "chart");
  expect(h1).toBeGreaterThan(h0 + 150);
  expect(Math.abs((await h(page, "bottom")) - b0)).toBeLessThan(2); // bảng lệnh giữ cỡ, không bị ép
  const scroller = page.locator("[data-terminal-grid]").locator("xpath=..");
  expect(await scroller.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(100); // khung dài hơn màn hình: cuộn xuống được
  await scroller.evaluate((e) => e.scrollTo(0, e.scrollHeight));
  const bb = (await page.locator('[data-panel="bottom"]').boundingBox())!;
  expect(bb.y + bb.height).toBeLessThanOrEqual(1081); // cuộn xuống thì thấy trọn bảng lệnh
  await page.reload();
  expect(Math.abs((await h(page, "chart")) - h1)).toBeLessThan(2); // nhớ lại sau khi tải lại
  await page.getByRole("separator", { name: /chiều cao biểu đồ/ }).dblclick({ force: true });
  expect(Math.abs((await h(page, "chart")) - h0)).toBeLessThan(1.5);
  await page.getByRole("button", { name: "Xem biểu đồ toàn màn hình" }).click();
  const full = await page.locator('[data-panel="chart"]').boundingBox();
  expect(full!.width).toBeGreaterThanOrEqual(1919); expect(full!.height).toBeGreaterThanOrEqual(1079);
  await page.screenshot({ path: "e2e-screenshots/tmp-fullscreen.png" });
  await page.keyboard.press("Escape");
  expect(Math.abs((await h(page, "chart")) - h0)).toBeLessThan(1.5);
});
