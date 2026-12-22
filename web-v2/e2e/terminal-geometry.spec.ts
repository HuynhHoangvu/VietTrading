import { signInMock } from "./helpers";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { FOOTER_H, GAP, panelRects, type PanelId } from "../src/features/trade/layout-spec";

mkdirSync("e2e-screenshots", { recursive: true });
const SYM = "/trade/BTC-USD-261225";
const IDS: PanelId[] = ["info", "chart", "book", "bottom", "ticket"];
const signIn = (page: Page) => signInMock(page);

for (const [w, h] of [[1920, 1080], [1366, 768]] as const) {
  test(`terminal ${w}x${h}: 5 panel khớp bảng spec trong 8 px, không cuộn trang`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await signIn(page); await page.goto(SYM); await page.waitForLoadState("networkidle"); await page.waitForTimeout(2000);
    const m = await page.evaluate((ids) => {
      const box = (e: Element | null) => { const b = e?.getBoundingClientRect(); return b ? { x: b.x, y: b.y, w: b.width, h: b.height } : null; };
      return { grid: box(document.querySelector("[data-terminal-grid]")), panels: Object.fromEntries(ids.map((id) => [id, box(document.querySelector(`[data-panel=${id}]`))])), sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight };
    }, IDS);
    const g = m.grid!, exp = panelRects(Math.round(g.w), Math.round(g.h) - FOOTER_H - GAP);
    const diffs: Record<string, number> = {};
    for (const id of IDS) {
      const p = m.panels[id]!, e = exp[id], d = [p.x - g.x - e.x, p.y - g.y - e.y, p.x + p.w - g.x - (e.x + e.w), p.y + p.h - g.y - (e.y + e.h)].map(Math.abs);
      diffs[id] = Math.round(Math.max(...d) * 10) / 10;
    }
    writeFileSync(`e2e-screenshots/terminal-geometry-${w}.json`, JSON.stringify({ viewport: [w, h], grid: g, diffsPx: diffs, scrollHeight: m.sh, clientHeight: m.ch }, null, 1));
    await page.screenshot({ path: `e2e-screenshots/trade-${w}-dark.png` });
    for (const id of IDS) expect(diffs[id], `${id} lệch ${diffs[id]} px`).toBeLessThanOrEqual(8);
    expect(m.sh).toBeLessThanOrEqual(m.ch);
  });
}

test("terminal 390x844: màn điện thoại, không cuộn ngang, chuyển được Đặt lệnh và Biểu đồ", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page); await page.goto(SYM); await page.waitForLoadState("networkidle"); await page.waitForTimeout(1500);
  await expect(page.getByTestId("mobile-terminal")).toBeVisible();
  await expect(page.getByTestId("book-compact")).toBeVisible();
  await page.getByRole("radio", { name: "Biểu đồ" }).click();
  await expect(page.getByTestId("chart")).toBeVisible();
  await page.getByRole("radio", { name: "Đặt lệnh" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: "e2e-screenshots/trade-390-dark.png" });
  await page.screenshot({ path: "e2e-screenshots/trade-390-dark-full.png", fullPage: true });
});
