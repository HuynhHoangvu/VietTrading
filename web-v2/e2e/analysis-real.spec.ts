import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

// Panel phân tích với backend THẬT (đọc, không đặt lệnh). Chạy: playwright test -c playwright.real.config.ts e2e/analysis-real.spec.ts
// Cần REAL_EMAIL, REAL_PASSWORD, REAL_WEB_URL (server web không mock, API_INTERNAL_URL trỏ backend). Ghi e2e-screenshots/analysis-real.json.
const OUT = "e2e-screenshots", obs: Record<string, unknown> = {};
test.beforeAll(() => mkdirSync(OUT, { recursive: true }));
test.afterAll(() => writeFileSync(`${OUT}/analysis-real.json`, JSON.stringify(obs, null, 2)));

test("backend thật: đóng thì không có request phân tích; mở thì đúng 1 request cho đúng mã và khung", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const reqs: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/v1/analysis/scenario")) reqs.push(new URL(r.url()).search); });
  await page.goto("/dev/analysis");
  await page.locator("#dev-email").fill(process.env.REAL_EMAIL ?? ""); await page.locator("#dev-pw").fill(process.env.REAL_PASSWORD ?? "");
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.getByTestId("dev-chart")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#dev-sym option").first()).toBeAttached({ timeout: 20_000 });
  const sym = await page.locator("#dev-sym").inputValue(); obs.symbol = sym;
  await page.getByRole("radio", { name: "1h", exact: true }).click(); await page.waitForTimeout(1500);
  obs.requestsWhileClosed = reqs.length; expect(reqs).toHaveLength(0);
  await page.getByRole("button", { name: "Mở phân tích" }).click();
  await expect(page.getByTestId("answer").first()).not.toContainText("Đang phân tích", { timeout: 30_000 });
  obs.requestsAfterOpen = reqs.slice(); expect(reqs).toHaveLength(1);
  expect(reqs[0]).toContain(`symbol=${encodeURIComponent(sym)}`); expect(reqs[0]).toContain("timeframe=1h");
  obs.answerText = await page.getByTestId("answer").first().innerText();
  obs.hintFooter = await page.getByTestId("hint").innerText();
  await expect(page.getByTestId("hint")).toContainText("Gợi ý tham khảo");
  await expect(page.getByTestId("hint")).toContainText("Bạn tự quyết định mọi lệnh.");
  await page.screenshot({ path: `${OUT}/analysis-real-1920-dark.png` });
  // đổi khung khi mở: một request mới cho khung mới
  await page.getByRole("radio", { name: "4h", exact: true }).click();
  await expect(page.getByTestId("answer")).toHaveCount(2);
  obs.requestsAfterTfChange = reqs.slice(); expect(reqs).toHaveLength(2); expect(reqs[1]).toContain("timeframe=4h");
  await expect(page.getByTestId("answer").nth(0)).toContainText("Câu cũ");
});
