import { expect, type Page } from "@playwright/test";

/** Đăng nhập bằng dữ liệu giả. Dev server có thể chưa hydrate khi bấm nút, nên thử lại cả chuỗi (mở trang, điền, bấm) cho tới khi rời /login. */
export async function signInMock(page: Page, email = "client@demo.vn") {
  await expect(async () => {
    await page.goto("/login"); await page.waitForLoadState("networkidle");
    await page.locator("#email").fill(email); await page.locator("#password").fill("matkhau123");
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 8000 });
  }).toPass({ timeout: 60_000, intervals: [500, 1000] });
}

/** Chọn công cụ vẽ trên thanh dọc: mở từng nhóm cho tới khi thấy công cụ rồi bấm; id rỗng = Con trỏ (thoát công cụ). */
/** Điện thoại (<1024px) mở màn Đặt lệnh trước: chuyển sang chế độ Biểu đồ và bật thanh Vẽ. Máy tính thì không làm gì. */
export async function enterChartMode(page: Page, tools = true) {
  if ((page.viewportSize()?.width ?? 1920) >= 1024) return;
  await page.getByRole("radio", { name: "Biểu đồ" }).click();
  const draw = page.getByRole("button", { name: "Vẽ", exact: true });
  if (tools && (await draw.getAttribute("aria-pressed")) !== "true") await draw.click();
}
export async function pickTool(page: Page, id: string) {
  if (!id) { await page.getByRole("button", { name: "Con trỏ (thoát công cụ)" }).click(); return; }
  const t = page.locator(`[data-tool="${id}"]`);
  for (const g of await page.locator("[data-tool-group]").all()) {
    if (await t.isVisible()) break;
    await g.click();
  }
  await t.click();
}
