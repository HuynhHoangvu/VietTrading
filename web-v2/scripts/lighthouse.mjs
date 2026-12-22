// Lighthouse mobile (giả lập mặc định) cho /login, /markets, /trade/XAU-USD-26Z.
// Cần server đang chạy ở BASE (mặc định http://localhost:3101, chế độ dữ liệu giả). Đăng nhập khách demo bằng Playwright trong cùng trình duyệt
// (phiên dữ liệu giả nằm ở localStorage của trình duyệt nên Lighthouse dùng chung, không xoá bộ nhớ).
import lighthouse from "lighthouse";
import { launch } from "chrome-launcher";
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const base = process.env.BASE ?? "http://localhost:3101";
const pages = [["/login", false], ["/markets", true], ["/trade/XAU-USD-26Z", true]];
mkdirSync("lighthouse", { recursive: true });
const chrome = await launch({ chromeFlags: ["--headless=new", "--no-sandbox"] });
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${chrome.port}`);
const page = browser.contexts()[0].pages()[0] ?? (await browser.contexts()[0].newPage());
const out = {};
for (const [path, authed] of pages) {
  if (authed) {
    await page.goto(base + "/login"); await page.locator("#email").fill("client@demo.vn"); await page.locator("#password").fill("matkhau123");
    await page.getByRole("button", { name: "Đăng nhập" }).click(); await page.waitForURL(/dashboard/);
  } else { await page.goto(base + "/login"); await page.evaluate(() => localStorage.clear()); }
  const r = await lighthouse(base + path, { port: chrome.port, output: "html", onlyCategories: ["performance", "accessibility", "best-practices"], disableStorageReset: true, formFactor: "mobile" });
  const s = Object.fromEntries(Object.entries(r.lhr.categories).map(([k, v]) => [k, Math.round((v.score ?? 0) * 100)]));
  const a = r.lhr.audits;
  out[path] = { scores: s, finalUrl: r.lhr.finalDisplayedUrl, lcpMs: Math.round(a["largest-contentful-paint"].numericValue), tbtMs: Math.round(a["total-blocking-time"].numericValue), cls: +a["cumulative-layout-shift"].numericValue.toFixed(3) };
  writeFileSync(`lighthouse/${path.slice(1).replace(/\//g, "_")}.html`, r.report);
  console.log(path, JSON.stringify(out[path]));
}
writeFileSync("lighthouse/summary.json", JSON.stringify(out, null, 1));
await browser.close(); await chrome.kill();
