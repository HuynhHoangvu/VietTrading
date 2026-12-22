import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { enterChartMode, signInMock } from "./helpers";

// Panel phân tích gắn vào terminal: mở từ nút Phân tích trên thanh thông tin, lớp đường kịch bản bật/tắt, điền phiếu lệnh (không điền khối lượng, không gửi).
// Chạy 2 chế độ: dữ liệu giả (mặc định) hoặc API thật (đặt REAL_EMAIL, REAL_PASSWORD, REAL_SYMBOL và dùng playwright.real.config.ts).
const OUT = "e2e-screenshots", REAL = !!process.env.REAL_EMAIL, SYM = process.env.REAL_SYMBOL ?? "XAU-USD-26Z", TAG = REAL ? "real" : "mock";
mkdirSync(OUT, { recursive: true });
async function login(page: Page) {
  if (!REAL) return signInMock(page);
  await expect(async () => {
    await page.goto("/login"); await page.waitForLoadState("networkidle");
    await page.locator("#email").fill(process.env.REAL_EMAIL!); await page.locator("#password").fill(process.env.REAL_PASSWORD ?? "");
    await page.getByRole("button", { name: "Đăng nhập" }).click(); await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 8_000 });
  }).toPass({ timeout: 60_000, intervals: [500, 1000] });
}
const chartPng = (page: Page) => page.getByTestId("chart").screenshot();

for (const [name, vp, theme] of [["1920-dark", { width: 1920, height: 1080 }, "dark"], ["1920-light", { width: 1920, height: 1080 }, "light"], ["390-dark", { width: 390, height: 844 }, "dark"]] as const) {
  test(`terminal + phân tích ${TAG} ${name}`, async ({ page }) => {
    await page.setViewportSize(vp); await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
    await login(page); await page.goto(`/trade/${SYM}`);
    await enterChartMode(page, false);
    await expect(page.getByTestId("last-price")).not.toHaveText("—", { timeout: 30_000 });
    await expect(page.getByTestId("analysis-dock")).toHaveCount(0);
    await page.getByTestId("open-analysis").click();
    const dock = page.getByTestId("analysis-dock"); await expect(dock).toBeVisible();
    await expect(page.getByTestId("answer").first()).toHaveAttribute("data-symbol", SYM, { timeout: 30_000 });
    await expect(page.getByTestId("answer").first()).toHaveAttribute("data-tf", "5m");
    await expect(page.getByTestId("hint")).toContainText("Gợi ý tham khảo");
    // lớp đường kịch bản: bật thì biểu đồ đổi, tắt thì về như cũ
    const dockText = await dock.innerText(); // điện thoại: ngăn đóng sau khi điền phiếu nên đọc trước
    const insufficient = dockText.includes("Không đủ dữ liệu"); // vd BTC-USDT thật: DB chưa có nến nên engine trả insufficient_data, đúng thiết kế
    const sw = dock.getByRole("switch");
    const hasSwitch = insufficient || vp.width <= 600 ? 0 : await sw.count(); // điện thoại: ngăn phân tích phủ lên biểu đồ, không bật tắt lớp để so ảnh
    let layerChanged: boolean | null = null, layerOff: boolean | null = null;
    if (hasSwitch && await sw.isEnabled()) {
      const wasOn = (await sw.getAttribute("aria-checked")) === "true";
      if (wasOn) await sw.click();
      await page.mouse.move(2, 2); const off = await chartPng(page);
      await sw.click(); await expect(sw).toHaveAttribute("aria-checked", "true"); await page.waitForTimeout(500); await page.mouse.move(2, 2);
      const on = await chartPng(page); layerChanged = !off.equals(on);
      await sw.click(); await page.waitForTimeout(500); await page.mouse.move(2, 2); layerOff = (await chartPng(page)).equals(off); // chỉ ghi nhận: giá chạy nên có thể khác từng điểm ảnh
      await sw.click(); await page.waitForTimeout(300);
    }
    // stale_feed / insufficient_data: công tắc tắt, không có đường kẻ, không có gợi ý (đúng thiết kế); chỉ khi có kịch bản mới bắt buộc lớp đổi
    if (vp.width > 600 && hasSwitch && (await sw.isEnabled())) expect(layerChanged).toBe(true); // điện thoại: ngăn phân tích phủ lên biểu đồ nên không so ảnh được
    // điền phiếu: giá/SL/TP được điền, khối lượng để trống, không có hộp thoại xác nhận
    const fillBtn = dock.getByRole("button", { name: "Điền phiếu lệnh" });
    let filled = false;
    if (!insufficient && await fillBtn.isEnabled()) {
      if (vp.width > 600) await page.locator("#t-qty").fill(""); await fillBtn.click(); // điện thoại: phiếu ở chế độ Đặt lệnh, khối lượng mặc định đã trống
      await expect(page.getByTestId("scenario-fill-note")).toBeVisible({ timeout: 10_000 });
      await expect(page.locator("#t-price")).not.toHaveValue(""); await expect(page.locator("#t-sl")).not.toHaveValue(""); await expect(page.locator("#t-tp")).not.toHaveValue("");
      await expect(page.locator("#t-qty")).toHaveValue(""); await expect(page.getByRole("dialog")).toHaveCount(0); filled = true;
    }
    console.log(`[analysis-terminal ${TAG} ${name}] status=${insufficient ? "insufficient" : dockText.includes("đã cũ hơn") ? "stale_feed" : "scenario"} layerSwitch=${hasSwitch} layerChanged=${layerChanged} layerOff=${layerOff} filled=${filled}`);
    await page.screenshot({ path: `${OUT}/terminal-analysis-${TAG}-${name}.png` });
  });
}
