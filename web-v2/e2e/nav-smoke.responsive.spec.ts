import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { signInMock } from "./helpers";

/** Khói toàn menu: mỗi vai trò mở từng mục menu ở 4 cỡ màn hình. Không lỗi JS, không tràn ngang, không bị đẩy về đăng nhập.
 *  Ảnh chụp lưu ở SHOTS (nếu đặt) để xem bằng mắt. Chỉ kiểm "mở được và không vỡ", logic từng màn đã có spec riêng. */
const SHOTS = process.env.SHOTS;
const CLIENT = ["/dashboard", "/markets", "/trade", "/wallet", "/partner", "/support", "/account"];
const STAFF = ["/staff", "/staff/queue", "/staff/customers", "/staff/risk", "/staff/ib", "/staff/reports", "/staff/audit", "/staff/users", "/staff/pipeline",
  "/staff/partners", "/staff/org", "/staff/commission", "/staff/products", "/staff/compliance", "/staff/support", "/staff/outbox", "/staff/finance", "/staff/payouts", "/staff/policy"];
const WHO: [string, string[]][] = [["client@demo.vn", CLIENT], ["admin@demo.vn", STAFF], ["manager@demo.vn", STAFF], ["support@demo.vn", STAFF], ["ib@demo.vn", ["/staff/ib", "/partner"]]];

async function visit(page: Page, who: string, path: string) {
  const errors: string[] = [];
  const onErr = (e: Error) => errors.push(`pageerror: ${e.message}`);
  const onMsg = (m: { type(): string; text(): string }) => { if (m.type() === "error" && !/favicon|Failed to load resource|ResizeObserver/.test(m.text())) errors.push(`console: ${m.text().slice(0, 200)}`); };
  page.on("pageerror", onErr); page.on("console", onMsg);
  await page.goto(path); await page.waitForLoadState("networkidle");
  await page.locator("main, [role=main], h1, h2").first().waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForTimeout(400);
  page.off("pageerror", onErr); page.off("console", onMsg);
  const info = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, text: document.body.innerText.slice(0, 4000) }));
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${page.viewportSize()?.width}-${who.split("@")[0]}-${path.replace(/\//g, "_")}.png`, fullPage: false }); }
  return { final: new URL(page.url()).pathname, errors, over: info.over, crashed: /Application error|Something went wrong|Unhandled Runtime Error|Đã xảy ra lỗi/.test(info.text) };
}

for (const [who, routes] of WHO) {
  test(`${who.split("@")[0]}: mở được mọi mục menu, không vỡ, không tràn ngang`, async ({ page }) => {
    test.setTimeout(240_000);
    await signInMock(page, who);
    const bad: string[] = [];
    const denied: string[] = [];
    for (const r of routes) {
      const v = await visit(page, who, r);
      if (v.final.startsWith("/login")) bad.push(`${r}: bị đẩy về đăng nhập`);
      else if (v.final !== r) denied.push(`${r} -> ${v.final}`);
      if (v.errors.length) bad.push(`${r}: ${v.errors.slice(0, 2).join(" | ")}`);
      if (v.over > 1) bad.push(`${r}: tràn ngang ${v.over}px`);
      if (v.crashed) bad.push(`${r}: hiện màn lỗi`);
    }
    console.log(`[${who} ${page.viewportSize()?.width}] không có quyền (chuyển hướng): ${denied.join(", ") || "không"}`);
    expect(bad, bad.join("\n")).toEqual([]);
  });
}

for (const [who, min] of [["client@demo.vn", 6], ["admin@demo.vn", 15], ["manager@demo.vn", 12]] as const) {
  test(`menu bên trái của ${who.split("@")[0]} có đủ nút (chỉ máy tính)`, async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1180, "menu dọc chỉ hiện ở màn rộng");
    await signInMock(page, who);
    await page.goto(who.startsWith("client") ? "/dashboard" : "/staff"); await page.waitForLoadState("networkidle");
    const hrefs = await page.locator("nav a[href^='/']").evaluateAll((a) => [...new Set(a.map((x) => (x as HTMLAnchorElement).getAttribute("href")))]);
    console.log(`[menu ${who}] ${hrefs.length}: ${hrefs.join(" ")}`);
    expect(hrefs.length, who).toBeGreaterThanOrEqual(min);
  });
}
