import { expect, test } from "@playwright/test";

test("vào thử một chạm đi thẳng tới trang của vai trò", async ({ page }) => {
  await page.request.get("/dashboard"); await page.request.get("/staff");
  await page.goto("/login");
  await page.getByTestId("demo-client").click();
  await expect(page).toHaveURL(/\/(dashboard|trade)/);
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await page.goto("/login");
  await page.getByTestId("demo-ib").click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await page.goto("/login");
  await page.getByTestId("demo-manager").click();
  await expect(page).toHaveURL(/\/staff/);
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await page.goto("/login");
  await page.getByTestId("demo-admin").click();
  await expect(page).toHaveURL(/\/staff/);
});
