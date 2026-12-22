import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

// Luồng với backend THẬT (không mock). Ghi quan sát vào e2e-screenshots/real-api.json.
const OUT = "e2e-screenshots";
const obs: Record<string, unknown> = {};
test.beforeAll(() => mkdirSync(OUT, { recursive: true }));
test.afterAll(() => writeFileSync(`${OUT}/real-api.json`, JSON.stringify(obs, null, 2)));

async function signIn(page: Page) {
  // dev server có thể chưa hydrate khi bấm nút: thử lại cả chuỗi
  await expect(async () => {
    await page.goto("/login"); await page.waitForLoadState("networkidle");
    await page.locator("#email").fill(process.env.REAL_EMAIL ?? ""); await page.locator("#password").fill(process.env.REAL_PASSWORD ?? "");
    await page.getByRole("button", { name: "Đăng nhập" }).click(); await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 8_000 });
  }).toPass({ timeout: 60_000, intervals: [500, 1000] });
}

test("backend thật: đăng nhập, bảng giá, ví, terminal, lệnh thị trường, lệnh chờ, đóng vị thế", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const bad: string[] = [];
  page.on("response", (r) => { if (r.url().includes("/v1/") && r.status() >= 400) bad.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  await signIn(page); obs.login = "ok";
  await page.goto("/markets");
  await expect(page.getByText(/^[1-9]\d* hợp đồng$/)).toBeVisible({ timeout: 40_000 }); await page.waitForTimeout(500);
  obs.markets = { count: await page.getByText(/^\d+ hợp đồng$/).innerText(), mockBadges: await page.getByText("Dữ liệu mẫu", { exact: true }).count(), okxBadges: await page.getByText("OKX", { exact: true }).count(), simBadges: await page.getByText("Mô phỏng", { exact: true }).count(), firstRows: await page.locator("tbody tr").evaluateAll((r) => r.slice(0, 3).map((x) => (x as HTMLElement).innerText.replace(/\s+/g, " "))) };
  await page.screenshot({ path: `${OUT}/real-markets.png` });
  await page.goto("/wallet");
  const st = page.getByTestId("fund-status").first(); await expect(st).toBeVisible({ timeout: 15_000 });
  obs.walletBefore = await st.innerText();
  const btn = page.getByRole("button", { name: "Nhận tiền ảo" }).first();
  if (await btn.isEnabled()) { await btn.click(); await page.waitForTimeout(1500); }
  obs.walletAfter = await st.innerText();
  await page.screenshot({ path: `${OUT}/real-wallet.png` });
  await page.goto("/trade/XAU-USD-26Z");
  await expect(page.getByTestId("last-price")).not.toHaveText("—", { timeout: 20_000 });
  // giá trực tiếp: đọc giá nhiều lần trong 6 giây, đếm số giá khác nhau
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) { seen.add(await page.getByTestId("last-price").innerText()); await page.waitForTimeout(500); }
  obs.livePriceDistinctIn6s = seen.size; obs.livePriceSamples = [...seen].slice(0, 6);
  { const t = await page.locator("body").innerText(); obs.sourceLabelsOnTrade = Object.fromEntries(["Dữ liệu mẫu", "OKX", "Mô phỏng", "Giá cũ", "Đang kết nối"].map((k) => [k, t.includes(k)])); }
  await page.screenshot({ path: `${OUT}/real-trade.png` });
  // lệnh thị trường
  await page.locator("#t-qty").fill("0.10");
  await page.getByRole("button", { name: "Mua / Long" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận đặt lệnh" }).click();
  await expect(page.getByText("Lệnh đã khớp").first()).toBeVisible({ timeout: 15_000 }); obs.marketOrder = "khớp";
  await page.getByRole("tab", { name: "Vị thế mở" }).click();
  await expect(page.getByRole("button", { name: /^Đóng/ }).first()).toBeVisible({ timeout: 10_000 }); obs.positionOpen = "có";
  await page.screenshot({ path: `${OUT}/real-position.png` });
  // lệnh chờ dưới thị trường 2% rồi huỷ
  await page.getByRole("radio", { name: "Giới hạn" }).click();
  const last = Number((await page.getByTestId("last-price").innerText()).replace(/\./g, "").replace(",", "."));
  await page.locator("#t-price").fill((Math.round((last * 0.98) / 0.05) * 0.05).toFixed(2));
  await page.locator("#t-qty").fill("0.10");
  await page.getByRole("button", { name: "Mua / Long" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận đặt lệnh" }).click();
  await expect(page.getByText("Đã đặt lệnh chờ", { exact: true })).toBeVisible({ timeout: 15_000 }); obs.limitOrder = "chờ";
  await page.getByRole("tab", { name: "Lệnh chờ khớp" }).click();
  await page.getByRole("button", { name: /^Huỷ lệnh #/ }).first().click();
  await expect(page.getByText("Đã huỷ lệnh chờ", { exact: true })).toBeVisible({ timeout: 15_000 }); obs.cancel = "ok";
  await page.getByRole("tab", { name: "Vị thế mở" }).click();
  await page.getByRole("button", { name: /^Đóng vị thế XAU-USD-26Z/ }).last().click();
  await expect(page.getByText("Đã đóng vị thế XAU-USD-26Z", { exact: true })).toBeVisible({ timeout: 15_000 }); obs.close = "ok";
  obs.httpErrors = bad;
  // BTC-USDT: giá OKX thật qua API (gateway của stack này chỉ phát XAU-USD)
  await page.goto("/trade/BTC-USDT");
  await expect(page.getByTestId("last-price")).not.toHaveText("—", { timeout: 40_000 });
  // đếm số lần giá đổi trong 10 giây (lấy mẫu mỗi 100 ms) và số lần sổ lệnh đổi
  const btc = new Set<string>(); let changes = 0, prev = "", bookChanges = 0, prevBook = "";
  for (let i = 0; i < 100; i++) {
    const v = await page.getByTestId("last-price").innerText(); btc.add(v); if (prev && v !== prev) changes++; prev = v;
    const bk = await page.locator('[aria-label="Giá mua"] li').first().innerText().catch(() => ""); if (prevBook && bk !== prevBook) bookChanges++; prevBook = bk;
    await page.waitForTimeout(100);
  }
  const body = await page.locator("body").innerText();
  obs.btcUsdt = { distinctIn10s: btc.size, priceChangesIn10s: changes, bookBestBidChangesIn10s: bookChanges, samples: [...btc].slice(0, 5), okxLabel: body.includes("OKX"), mockLabel: body.includes("Dữ liệu mẫu") };
  await page.screenshot({ path: `${OUT}/real-trade-btc.png` });
});
