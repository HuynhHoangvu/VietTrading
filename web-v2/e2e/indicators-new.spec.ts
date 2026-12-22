import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { signInMock } from "./helpers";

// Chỉ báo mới của T6 trên terminal: SAR (chấm), Supertrend (màu theo hướng), ATR/CCI/OBV/Stochastic (ngăn riêng). Chụp ảnh xác nhận.
mkdirSync("e2e-screenshots", { recursive: true });
test("thêm SAR, Supertrend, ATR, CCI, OBV, Stochastic: mỗi chỉ báo dưới giá có ngăn riêng, SAR là chấm", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInMock(page); await page.goto("/trade/XAU-USD-26Z");
  await expect(page.getByTestId("last-price")).not.toHaveText("—");
  const add = async (names: string[]) => {
    await page.getByRole("button", { name: /Chỉ báo/ }).first().click();
    for (const name of names) await page.getByRole("button", { name: `Thêm ${name}`, exact: true }).click();
    await page.keyboard.press("Escape"); await page.waitForTimeout(1500);
  };
  const rows = () => page.evaluate(() => document.querySelectorAll('[data-panel="chart"] table tr').length);
  // A: hai chỉ báo phủ lên giá (SAR chấm, Supertrend đổi màu theo hướng)
  await add(["Parabolic SAR", "Supertrend"]);
  await page.locator('[data-panel="chart"]').screenshot({ path: "e2e-screenshots/chart-sar-supertrend-dark.png" });
  // B: bốn chỉ báo ngăn riêng
  const before = await rows();
  await add(["ATR", "CCI", "OBV", "Stochastic"]);
  expect(await rows()).toBeGreaterThanOrEqual(before + 4);
  await page.locator('[data-panel="chart"]').screenshot({ path: "e2e-screenshots/chart-new-indicators-dark.png" });
});
