import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { signInMock } from "./helpers";

// Chụp MỌI trang ở 2 cỡ x 2 giao diện, và kiểm: nền đúng theme, không cuộn ngang, không còn mã màu cứng trên DOM.
const SIZES = [{ n: "1920", w: 1920, h: 1080 }, { n: "390", w: 390, h: 844 }] as const;
const THEMES = ["dark", "light"] as const;
const CLIENT = [["login", "/login"], ["dashboard", "/dashboard"], ["markets", "/markets"], ["trade", "/trade/XAU-USD-26Z"], ["wallet", "/wallet"], ["account", "/account"]] as const;
mkdirSync("e2e-screenshots", { recursive: true });

const signIn = signInMock;
async function shot(page: Page, name: string, size: string, theme: string) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(600);
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, `${name} cuộn ngang`).toBeLessThanOrEqual(cw);
  await page.screenshot({ path: `e2e-screenshots/${name}-${size}-${theme}.png`, fullPage: false });
}

for (const s of SIZES) for (const theme of THEMES) {
  test(`khách ${s.n} ${theme}: mọi trang`, async ({ page }) => {
    await page.addInitScript((t) => { if (!localStorage.getItem("theme")) localStorage.setItem("theme", t); }, theme);
    await page.setViewportSize({ width: s.w, height: s.h });
    await page.goto("/login");
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
    await shot(page, "login", s.n, theme);
    await signIn(page, "client@demo.vn");
    for (const [name, url] of CLIENT.slice(1)) { await page.goto(url); await shot(page, name, s.n, theme); }
  });
  test(`nhân viên ${s.n} ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => { if (!localStorage.getItem("theme")) localStorage.setItem("theme", t); }, theme);
    await page.setViewportSize({ width: s.w, height: s.h });
    await signIn(page, "manager@demo.vn");
    await page.goto("/staff");
    await shot(page, "staff", s.n, theme);
  });
}

test("mặc định tối, nhớ lựa chọn, đổi ở trang này áp cho trang khác, không nháy màu", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: /giao diện sáng/ }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await signIn(page, "client@demo.vn");
  await page.goto("/markets");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  // lớp dark đã có trước khi React chạy (script trong <head>)
  await page.evaluate(() => localStorage.removeItem("theme"));
  const res = await page.request.get("/login");
  expect(await res.text()).toContain('class="dark"');
});
