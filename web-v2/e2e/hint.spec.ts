import { expect, test } from "@playwright/test";

test("dấu ? hiện giải thích khi bấm và đóng bằng Esc", async ({ page }) => {
  await page.goto("/login");
  await page.getByTestId("demo-client").click();
  await expect(page).toHaveURL(/\/(dashboard|trade)/);
  await page.goto("/dashboard");
  const h = page.getByRole("button", { name: "Giải thích" }).first();
  await h.click();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});
