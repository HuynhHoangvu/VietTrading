import { expect, test, type Page } from "@playwright/test";
import { enterChartMode, pickTool, signInMock } from "./helpers";

const EMAIL = "client2@demo.test";
const stored = async (page: Page) => page.evaluate(() => {
  const key = Object.keys(localStorage).find((k) => k.startsWith("chart-drawings:v1:") && k.includes("BTC-USD-261225"));
  return key ? (JSON.parse(localStorage.getItem(key)!) as { id: string; tool: string; anchors: { time: number; price: number }[]; style: { color: string; width: number; dash: string }; locked?: boolean }[]) : [];
});
async function openChart(page: Page, size = { width: 1920, height: 1080 }, theme: "light" | "dark" = "dark") {
  await page.setViewportSize(size);
  await page.addInitScript((t) => { try { localStorage.setItem("theme", t); } catch { /* bỏ qua */ } }, theme);
  await signInMock(page, EMAIL);
  await page.goto("/trade/BTC-USD-261225");
  await enterChartMode(page);
  await expect(page.getByRole("button", { name: "Con trỏ (thoát công cụ)" })).toBeEnabled();
  await page.waitForTimeout(600);
}
/** Khung biểu đồ đo lại mỗi lần: thanh trạng thái và hộp thuộc tính hiện ra làm biểu đồ dịch xuống. */
const box = async (page: Page) => (await page.getByTestId("chart").boundingBox())!;
/** Ngăn giá nằm trên cùng của biểu đồ; mọi cú bấm đều trong 12..50 px đầu. */
const drag = async (page: Page, from: [number, number], to: [number, number]) => {
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(to[0], to[1], { steps: 6 }); await page.mouse.up();
};

test("vẽ, kéo neo, đổi màu và độ dày, khoá, nhân bản, xoá, hoàn tác, tải lại", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await openChart(page);
  await pickTool(page, "trend");
  let b = await box(page);
  await page.mouse.click(b.x + 200, b.y + 15);
  await page.mouse.click(b.x + 450, b.y + 45);
  b = await box(page); // hộp thuộc tính vừa hiện ra
  let items = await stored(page);
  expect(items).toHaveLength(1);
  const [a0, a1] = items[0]!.anchors;
  expect(a1!.time).toBeGreaterThan(a0!.time);

  // kéo neo cuối sang phải và lên trên
  await drag(page, [b.x + 450, b.y + 45], [b.x + 560, b.y + 25]);
  items = await stored(page);
  expect(items[0]!.anchors[0]).toEqual(a0);
  expect(items[0]!.anchors[1]!.time).toBeGreaterThan(a1!.time);
  expect(items[0]!.anchors[1]!.price).toBeGreaterThan(a1!.price);

  // kéo thân: cả hai neo cùng dời
  const before = items[0]!.anchors;
  await drag(page, [b.x + 380, b.y + 20], [b.x + 380, b.y + 26]);
  items = await stored(page);
  expect(items[0]!.anchors[0]!.price - before[0]!.price).toBeCloseTo(items[0]!.anchors[1]!.price - before[1]!.price, 6);
  expect(items[0]!.anchors[0]!.price).not.toBe(before[0]!.price);

  // thuộc tính
  await page.getByRole("radio", { name: "Màu giảm" }).click();
  await page.getByRole("combobox", { name: "Độ dày nét" }).selectOption("3");
  await page.getByRole("combobox", { name: "Kiểu nét" }).selectOption("dashed");
  items = await stored(page);
  expect(items[0]!.style).toEqual({ color: "down", width: 3, dash: "dashed" });

  // khoá: kéo không đổi
  await page.getByRole("button", { name: "Khoá bản vẽ" }).click();
  const locked = (await stored(page))[0]!.anchors;
  await drag(page, [b.x + 560, b.y + 25], [b.x + 600, b.y + 45]);
  expect((await stored(page))[0]!.anchors).toEqual(locked);
  await page.getByRole("button", { name: "Mở khoá bản vẽ" }).click();

  // nhân bản, xoá bằng phím, hoàn tác, làm lại
  await page.getByRole("button", { name: "Nhân bản bản vẽ" }).click();
  expect(await stored(page)).toHaveLength(2);
  await page.keyboard.press("Delete");
  expect(await stored(page)).toHaveLength(1);
  await page.keyboard.press("Control+z");
  expect(await stored(page)).toHaveLength(2);
  await page.keyboard.press("Control+Shift+z");
  expect(await stored(page)).toHaveLength(1);

  await page.reload();
  await expect(page.getByRole("button", { name: /Bản vẽ đã lưu/ })).toBeVisible();
  items = await stored(page);
  expect(items).toHaveLength(1);
  expect(items[0]!.style.color).toBe("down");
  expect(errors).toEqual([]);
});

test("Esc huỷ khi đang vẽ dở", async ({ page }) => {
  await openChart(page);
  await pickTool(page, "trend");
  const b = await box(page);
  await page.mouse.click(b.x + 200, b.y + 15);
  await expect(page.getByRole("status").filter({ hasText: "Chọn điểm 2/2" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("status").filter({ hasText: "Chọn điểm" })).toHaveCount(0);
  expect(await stored(page)).toHaveLength(0);
});

for (const [name, size] of [["1920", { width: 1920, height: 1080 }], ["390", { width: 390, height: 844 }]] as const)
  for (const theme of ["light", "dark"] as const)
    test(`ảnh chụp công cụ vẽ ${name} ${theme}`, async ({ page }) => {
      await openChart(page, size, theme);
      const w = (await box(page)).width;
      const pick = async (tool: string, p1: [number, number], p2?: [number, number], p3?: [number, number]) => {
        await pickTool(page, tool);
        await page.getByTestId("chart").evaluate((el) => { el.scrollIntoView({ block: "start" }); window.scrollBy(0, -140); }); // màn hẹp: đưa biểu đồ vào khung nhìn
        await page.waitForTimeout(150);
        const b = await box(page);
        for (const p of [p1, p2, p3]) if (p) await page.mouse.click(b.x + p[0], b.y + p[1]);
      };
      // tránh góc trên trái: chú giải chỉ báo nằm ở đó (rộng hơn trên màn hẹp)
      const narrow = size.width < 600, x = (wide: number, thin: number) => w * (narrow ? thin : wide), y = (wide: number, thin: number) => (narrow ? thin : wide);
      await pick("fibonacci", [x(0.4, 0.5), y(30, 35)], [x(0.65, 0.75), y(130, 150)]);
      await pick("rectangle", [x(0.68, 0.55), y(40, 50)], [x(0.88, 0.8), y(110, 110)]);
      await pick("trend", [x(0.3, 0.5), y(120, 140)], [x(0.55, 0.8), y(50, 70)]);
      await pick("horizontal", [x(0.5, 0.65), y(90, 100)]);
      await expect(page.getByTestId("drawing-props")).toBeVisible();
      await page.screenshot({ path: `e2e-screenshots/drawings-${name}-${theme}.png` });
      const made = (await stored(page)).map((d) => d.tool);
      expect(made, "hình đã tạo").toEqual(["fibonacci", "rectangle", "trend", "horizontal"]);
    });
