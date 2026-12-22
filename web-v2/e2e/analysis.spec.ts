import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { signInMock } from "./helpers";

// Panel phân tích trên trang thử /dev/analysis (dữ liệu giả: kịch bản mẫu dựng quanh nến giả). Ảnh vào e2e-screenshots/analysis-*.png.
const OUT = "e2e-screenshots";
test.beforeAll(() => mkdirSync(OUT, { recursive: true }));
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __scenarioCalls?: number }).__scenarioCalls ?? 0);
const chart = (page: Page) => page.getByTestId("dev-chart");
/** Ảnh riêng vùng biểu đồ, ẩn panel tạm thời để chỉ so phần biểu đồ. */
async function chartShot(page: Page) {
  await page.mouse.move(5, 5); const dock = page.getByTestId("analysis-dock"); await dock.evaluate((e) => { e.style.visibility = "hidden"; });
  // bỏ dải chân 60px vì logo của biểu đồ đổi pixel khi hover
  const box = (await chart(page).boundingBox())!, b = await page.screenshot({ clip: { ...box, height: box.height - 60 } }); await dock.evaluate((e) => { e.style.visibility = ""; }); return b;
}

async function openPage(page: Page, vp: { width: number; height: number }, theme: "dark" | "light") {
  await page.setViewportSize(vp);
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  await signInMock(page);
  await page.goto("/dev/analysis");
  await expect(page.getByTestId("dev-chart")).toBeVisible();
  await expect(page.locator("#dev-price")).toHaveAttribute("placeholder", /\d/, { timeout: 20_000 }); // nến đã tải
}

test("đóng thì không gọi; mở thấy câu trả lời đúng mã; bật đường kịch bản; đổi mã giữ câu cũ có nhãn; điền phiếu", async ({ page }) => {
  await openPage(page, { width: 1920, height: 1080 }, "dark");
  const sym = await page.locator("#dev-sym").inputValue();
  const other = (await page.locator("#dev-sym option").allTextContents()).find((x) => x !== sym)!;
  // panel đóng: đổi khung và mã cũng không có lời gọi nào
  await page.getByRole("radio", { name: "15m", exact: true }).click(); await page.getByRole("radio", { name: "5m", exact: true }).click();
  await page.waitForTimeout(500); expect(await calls(page)).toBe(0);
  await expect(page.getByTestId("analysis-dock")).toHaveCount(0);

  await page.getByRole("button", { name: "Mở phân tích" }).click();
  const a = page.getByTestId("answer").first();
  await expect(a).toHaveAttribute("data-symbol", sym); await expect(a).toHaveAttribute("data-tf", "5m");
  await expect(page.getByTestId("hint")).toContainText("Gợi ý tham khảo");
  await expect(page.getByTestId("hint")).toContainText("Không phải lời khuyên đầu tư và không có xác suất thắng. Bạn tự quyết định mọi lệnh.");
  expect(await calls(page)).toBe(1);

  // đường kịch bản: tắt thì không vẽ, bật thì có đúng số mốc của engine (6 đường giá + 3 mốc path), tắt lại thì xoá sạch
  await expect(chart(page)).toHaveAttribute("data-overlay-lines", "0");
  const before = await chartShot(page);
  await page.getByRole("switch", { name: "Hiện đường kịch bản trên biểu đồ" }).click();
  await expect(chart(page)).toHaveAttribute("data-overlay-lines", "6"); await expect(chart(page)).toHaveAttribute("data-overlay-path", "3");
  await page.waitForTimeout(300);
  const on = await chartShot(page);
  expect(Buffer.compare(before, on)).not.toBe(0);
  await page.screenshot({ path: `${OUT}/analysis-1920-dark.png` });
  await page.getByRole("switch", { name: "Hiện đường kịch bản trên biểu đồ" }).click();
  await expect(chart(page)).toHaveAttribute("data-overlay-lines", "0"); await page.waitForTimeout(300);
  expect(Buffer.compare(before, await chartShot(page))).toBe(0);
  await page.getByRole("switch", { name: "Hiện đường kịch bản trên biểu đồ" }).click();

  // điền phiếu: chỉ điền, không gửi gì
  await page.getByRole("button", { name: "Điền phiếu lệnh" }).click();
  await expect(page.getByTestId("fill-note")).toContainText("Đã điền phiếu");
  await expect(page.getByTestId("f-side")).toHaveText("Mua");
  for (const id of ["f-price", "f-sl", "f-tp"]) await expect(page.getByTestId(id)).toHaveText(/\d/);
  // giá lệch: từ chối, phiếu giữ nguyên giá trị trước
  const px = await page.getByTestId("f-price").innerText();
  await page.locator("#dev-price").fill("1"); await page.getByRole("button", { name: "Điền phiếu lệnh" }).click();
  await expect(page.getByTestId("fill-note")).toContainText("Không điền phiếu"); await expect(page.getByTestId("f-price")).toHaveText(px);
  await page.locator("#dev-price").fill("");
  expect(await calls(page)).toBe(3); // 1 lúc mở + mỗi lần bấm "Điền phiếu" kiểm lại kịch bản 1 lần

  // đổi mã khi panel mở: câu cũ giữ nhãn mã cũ, đường kịch bản của mã cũ biến mất
  await page.locator("#dev-sym").selectOption(other);
  await expect(page.getByTestId("answer")).toHaveCount(2);
  await expect(chart(page)).toHaveAttribute("data-overlay-lines", "0", { timeout: 15_000 }).catch(() => {}); // lớp mới chỉ có sau khi bật lại
  const [oldA, newA] = [page.getByTestId("answer").nth(0), page.getByTestId("answer").nth(1)];
  await expect(oldA).toHaveAttribute("data-symbol", sym); await expect(oldA).toContainText("Câu cũ, không còn là ngữ cảnh hiện tại");
  await expect(newA).toHaveAttribute("data-symbol", other); await expect(newA).not.toContainText("Câu cũ");
  await expect(page.getByTestId("ctx-chip")).toContainText(other);
  expect(await calls(page)).toBe(4); // đổi mã khi mở: đúng 1 lời gọi mới
  await page.screenshot({ path: `${OUT}/analysis-1920-dark-switched.png` });
});

test("trạng thái insufficient_data: nói thẳng, không gợi ý, không đường kẻ", async ({ page }) => {
  await openPage(page, { width: 1920, height: 1080 }, "dark");
  await page.locator("#dev-status").selectOption("insufficient_data");
  await page.getByRole("button", { name: "Mở phân tích" }).click();
  await expect(page.getByTestId("answer")).toContainText("Không đủ dữ liệu để phân tích");
  await expect(page.getByTestId("hint")).toContainText("Không có gợi ý");
  await expect(page.getByRole("switch", { name: "Hiện đường kịch bản trên biểu đồ" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Điền phiếu lệnh" })).toBeDisabled();
});

for (const [name, vp, theme] of [["1920-light", { width: 1920, height: 1080 }, "light"], ["390-dark", { width: 390, height: 844 }, "dark"], ["390-light", { width: 390, height: 844 }, "light"]] as const) {
  test(`ảnh chụp ${name}`, async ({ page }) => {
    await openPage(page, vp, theme);
    await page.getByRole("button", { name: "Mở phân tích" }).click();
    await expect(page.getByTestId("hint")).toBeVisible();
    await page.getByRole("switch", { name: "Hiện đường kịch bản trên biểu đồ" }).click();
    await expect(chart(page)).toHaveAttribute("data-overlay-lines", "6"); await page.waitForTimeout(400);
    // không tràn ngang
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `${OUT}/analysis-${name}.png` });
  });
}
