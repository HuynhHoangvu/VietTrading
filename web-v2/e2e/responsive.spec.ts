import { expect, test } from "@playwright/test";

// Chạy ở 3 project cỡ màn hình (phone, tablet-portrait, tablet-landscape) cộng desktop, xem playwright.config.ts.
const noSideScroll = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const path of ["/login", "/register"]) {
  test(`${path}: không tràn ngang, đổi vi/en`, async ({ page, context }) => {
    await context.clearCookies();
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("lang", "vi");
    expect(await noSideScroll(page)).toBeLessThanOrEqual(0);

    const toggle = page.getByRole("group", { name: "Ngôn ngữ" });
    await expect(toggle).toBeVisible();
    await toggle.getByRole("button", { name: "EN" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("group", { name: "Language" })).toBeVisible();
    expect(await noSideScroll(page)).toBeLessThanOrEqual(0);

    // Lựa chọn nhớ qua lần tải lại (cookie).
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });
}

test("/login tiếng Anh: tiêu đề và lỗi nhập đã dịch", async ({ page, context }) => {
  await context.addCookies([{ name: "vt.locale", value: "en", url: `http://localhost:${process.env.PW_PORT ?? "3101"}` }]);
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await page.getByRole("form", { name: "Sign in" }).getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Enter your email")).toBeVisible();
  await expect(page.getByText("Enter your password")).toBeVisible();
});
