import { expect, test, type Page } from "@playwright/test";
import { signInMock } from "./helpers";

const DIR = process.env.SHOT_DIR;
const shot = async (page: Page, name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png` }); };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const width of [360, 390]) {
  test(`điện thoại ${width}px: đặt lệnh rồi đóng vị thế`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signInMock(page);
    await page.goto("/trade");
    const m = page.getByTestId("mobile-terminal");
    await expect(m).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("book-compact")).toBeVisible();
    await page.waitForTimeout(1500);
    await noSideScroll(page);
    await shot(page, `${width}-dat-lenh`);
    await page.locator("#t-qty").fill("1");
    const buy = page.getByRole("button", { name: /Mua \/ Long/ });
    await buy.scrollIntoViewIfNeeded();
    await shot(page, `${width}-nut-mua`);
    await buy.click();
    await shot(page, `${width}-xac-nhan`);
    await page.getByRole("dialog").getByRole("button", { name: /Xác nhận/ }).click();
    const close = page.getByRole("button", { name: /^Đóng vị thế / }).first();
    await expect(close).toBeVisible({ timeout: 20_000 });
    await close.scrollIntoViewIfNeeded();
    await shot(page, `${width}-vi-the`);
    const before = await page.getByRole("button", { name: /^Đóng vị thế / }).count();
    await close.click();
    await page.getByRole("dialog").getByRole("button", { name: "Xác nhận đóng" }).click();
    await expect(page.getByRole("button", { name: /^Đóng vị thế / })).toHaveCount(before - 1, { timeout: 20_000 });

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole("radio", { name: "Biểu đồ" }).click();
    await expect(page.getByTestId("chart")).toHaveAttribute("data-count", /[1-9]/, { timeout: 30_000 });
    await page.waitForTimeout(1200);
    await noSideScroll(page);
    await shot(page, `${width}-bieu-do`);
    await page.getByRole("button", { name: /Đổi hợp đồng/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, `${width}-chon-hop-dong`);
  });
}

test("nhân viên trên điện thoại có đủ mục trong Thêm", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInMock(page, "manager@demo.vn");
  await page.goto("/staff");
  await page.getByRole("button", { name: "Thêm", exact: true }).click();
  const menu = page.getByRole("navigation", { name: "Menu thêm" });
  await expect(menu.getByRole("link")).not.toHaveCount(0);
  await page.waitForTimeout(500);
  await shot(page, "390-nhan-vien-them");
});

test("điện thoại: biểu đồ nhỏ ở màn đặt lệnh mở, phóng to và ghim được", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInMock(page); await page.goto("/trade");
  const box = page.getByTestId("mini-chart");
  await expect(box).toBeVisible({ timeout: 60_000 });
  await box.getByRole("button", { name: /^Biểu đồ / }).click();
  await expect(box.getByTestId("chart")).toBeVisible();
  const h0 = (await box.boundingBox())!.height;
  await box.getByRole("button", { name: "Phóng to biểu đồ" }).click();
  await expect.poll(async () => (await box.boundingBox())!.height).toBeGreaterThan(h0 + 100);
  await box.getByRole("button", { name: "Ghim biểu đồ" }).click();
  await expect(box).toHaveAttribute("data-pinned", "true");
  await page.evaluate(() => window.scrollTo(0, 0));
  const b = (await box.boundingBox())!; // ghim: vẫn nằm trong khung nhìn dù cuộn
  expect(b.y + b.height).toBeLessThanOrEqual(844);
  await expect(page.locator("#t-qty")).toBeVisible();
  await shot(page, "390-bieu-do-ghim");
});
