import { expect, test, type Page } from "@playwright/test";
import { pickTool, signInMock } from "./helpers";

type Probe = { lines(): { kind: "entry" | "sl" | "tp"; price: number; y: number | null }[]; y(price: number): number | null; paneHeight(): number };
/** Gọi móc đo `__probe` mà DraftLines gắn vào phần tử của biểu đồ. */
const probe = <T,>(page: Page, fn: keyof Probe, ...args: number[]) => page.evaluate(([f, a]) => {
  const holder = [...document.querySelectorAll('[data-testid="chart"] *')].find((n) => (n as { __probe?: unknown }).__probe) as unknown as { __probe: Record<string, (...x: number[]) => unknown> };
  return holder.__probe[f as string]!(...(a as number[]));
}, [fn, args] as const) as Promise<T>;
const num = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));
const drag = async (page: Page, from: [number, number], to: [number, number]) => {
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(to[0], to[1], { steps: 8 }); await page.mouse.up();
};
const dd = async (page: Page, label: string) => num((await page.locator("dt", { hasText: label }).locator("xpath=following-sibling::dd[1]").innerText()).trim());

async function open(page: Page, theme: "light" | "dark" = "dark", size = { width: 1920, height: 1080 }) {
  await page.setViewportSize(size);
  await page.addInitScript((t) => { try { localStorage.setItem("theme", t); } catch { /* bỏ qua */ } }, theme);
  await signInMock(page, "client2@demo.test");
  await page.goto("/trade/BTC-USD-261225");
  await expect(page.getByRole("button", { name: "Con trỏ (thoát công cụ)" })).toBeEnabled();
  await page.waitForTimeout(800);
}
const chartBox = async (page: Page) => (await page.getByTestId("chart").boundingBox())!;

test.describe.configure({ retries: 2 }); // giá giả nhích làm thang giá dịch giữa lúc đo và lúc kéo: thỉnh thoảng lệch một lần
test("đồng bộ hai chiều: phiếu lệnh đổi thì đường nháp đổi, kéo đường nháp thì ô trong phiếu đổi, có rào phía lệnh", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  await page.getByRole("radio", { name: "Giới hạn" }).click();
  const min = await dd(page, "Giá tối thiểu"), max = await dd(page, "Giá tối đa"), mid = Math.round((min + max) / 2 * 10) / 10;
  await page.locator("#t-price").fill(String(mid));
  await page.getByLabel("Chốt lời / Cắt lỗ").check();
  await page.locator("#t-sl").fill(String(mid - 100));
  await page.locator("#t-tp").fill(String(mid + 150));
  await expect.poll(async () => (await probe<{ kind: string; price: number }[]>(page, "lines")).map((l) => `${l.kind}:${l.price}`)).toEqual([`entry:${mid}`, `sl:${mid - 100}`, `tp:${mid + 150}`]);

  // phiếu lệnh đổi thì đường nháp đổi theo
  await page.locator("#t-tp").fill(String(mid + 120));
  await expect.poll(async () => (await probe<{ kind: string; price: number }[]>(page, "lines")).find((l) => l.kind === "tp")?.price).toBe(mid + 120);

  // kéo đường TP: ô TP trong phiếu đổi theo, làm tròn theo tick 0.1
  const b = await chartBox(page), x = b.x + 300;
  const tp = (await probe<{ kind: string; y: number }[]>(page, "lines")).find((l) => l.kind === "tp")!;
  await drag(page, [x, b.y + tp.y], [x, b.y + tp.y + 12]);
  const tpAfter = Number(await page.locator("#t-tp").inputValue());
  expect(tpAfter).toBeLessThan(mid + 120);
  expect(Math.abs(Math.round(tpAfter * 10) - tpAfter * 10)).toBeLessThan(1e-6);
  await expect.poll(async () => (await probe<{ kind: string; price: number }[]>(page, "lines")).find((l) => l.kind === "tp")?.price).toBe(tpAfter);

  // kéo đường SL lên trên giá vào: bị chặn ở dưới giá vào một tick (lệnh mua)
  const sl = (await probe<{ kind: string; y: number }[]>(page, "lines")).find((l) => l.kind === "sl")!;
  const entry = (await probe<{ kind: string; y: number }[]>(page, "lines")).find((l) => l.kind === "entry")!;
  await drag(page, [x, b.y + sl.y], [x, b.y + Math.max(entry.y - 25, 4)]);
  expect(Number(await page.locator("#t-sl").inputValue())).toBeCloseTo(mid - 0.1, 6);

  // kéo đường Vào vượt TP: bị kẹp dưới TP
  const entry2 = (await probe<{ kind: string; y: number }[]>(page, "lines")).find((l) => l.kind === "entry")!;
  await drag(page, [x, b.y + entry2.y], [x, b.y + 2]);
  expect(Number(await page.locator("#t-price").inputValue())).toBeLessThan(tpAfter);
  expect(errors).toEqual([]);
});

test("vị thế Mua trên biểu đồ: Đặt theo hình điền giá, SL, TP vào phiếu, không điền khối lượng, không gửi lệnh", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  const mark = (await dd(page, "Giá tối thiểu") + await dd(page, "Giá tối đa")) / 2;
  const yMark = (await probe<number | null>(page, "y", mark))!;
  const paneH = await probe<number>(page, "paneHeight");
  await pickTool(page, "long-position");
  const b = await chartBox(page), x0 = b.x + 600;
  // vào thấp hơn giá hiện tại một đoạn (mua giới hạn phải thấp hơn giá bán), cắt lỗ phía dưới, chốt lời phía trên
  const yEntry = Math.min(yMark + 25, paneH - 70);
  await page.mouse.click(x0, b.y + yEntry);
  const levels = page.getByTestId("position-levels");
  await expect(levels).toBeVisible();
  const text = await levels.innerText();
  expect(text).toMatch(/Vào [\d.,]+ · SL [\d.,]+ · TP [\d.,]+ · R:R 2\.00/);
  await page.screenshot({ path: "test-results/position-before-place.png" });
  await page.getByRole("button", { name: "Đặt theo hình" }).click();
  await expect(page.getByRole("radio", { name: "Giới hạn" })).toHaveAttribute("aria-checked", "true");
  const [, entryT, slT, tpT] = /Vào ([\d.,]+) · SL ([\d.,]+) · TP ([\d.,]+)/.exec(text)!.map((v, i) => (i ? Number(v) : v)) as [string, number, number, number];
  expect(Number(await page.locator("#t-price").inputValue())).toBe(entryT);
  expect(Number(await page.locator("#t-sl").inputValue())).toBe(slT);
  expect(Number(await page.locator("#t-tp").inputValue())).toBe(tpT);
  expect(await page.locator("#t-qty").inputValue()).toBe(""); // KHÔNG điền khối lượng
  await expect(page.getByTestId("scenario-fill-note")).toContainText("hình vị thế");
  await expect(page.getByRole("dialog")).toHaveCount(0); // không mở hộp xác nhận, không gửi lệnh
  // đường nháp trên biểu đồ khớp với phiếu
  await expect.poll(async () => (await probe<{ kind: string; price: number }[]>(page, "lines")).map((l) => `${l.kind}:${l.price}`)).toEqual([`entry:${entryT}`, `sl:${slT}`, `tp:${tpT}`]);
  expect(errors).toEqual([]);
});

test("vị thế Mua có giá vào cao hơn giá bán: không cho Đặt theo hình (invalid_price_side)", async ({ page }) => {
  await open(page);
  const mark = (await dd(page, "Giá tối thiểu") + await dd(page, "Giá tối đa")) / 2;
  const yMark = (await probe<number | null>(page, "y", mark))!;
  await pickTool(page, "long-position");
  const b = await chartBox(page);
  await page.mouse.click(b.x + 600, b.y + Math.max(40, yMark - 40));
  await expect(page.getByRole("button", { name: "Đặt theo hình" })).toBeDisabled();
  await expect(page.getByTestId("place-reason")).toHaveAttribute("data-code", "invalid_price_side");
});

// Chỉ khổ máy tính: trên điện thoại phiếu lệnh và biểu đồ không chung màn hình (xem mobile.spec.ts).
for (const [name, size] of [["1920", { width: 1920, height: 1080 }]] as const)
  for (const theme of ["light", "dark"] as const)
    test(`ảnh chụp vị thế và đường nháp ${name} ${theme}`, async ({ page }) => {
      await open(page, theme, size);
      const narrow = size.width < 600;
      await page.getByRole("radio", { name: "Giới hạn" }).click();
      const mark = (await dd(page, "Giá tối thiểu") + await dd(page, "Giá tối đa")) / 2;
      const yMark = (await probe<number | null>(page, "y", mark))!;
      await pickTool(page, "long-position");
      await page.getByTestId("chart").evaluate((el) => { el.scrollIntoView({ block: "start" }); window.scrollBy(0, -140); });
      await page.waitForTimeout(200);
      const b = await chartBox(page);
      await page.mouse.click(b.x + b.width * (narrow ? 0.5 : 0.55), b.y + yMark + (narrow ? 15 : 25));
      await page.getByRole("button", { name: "Đặt theo hình" }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `e2e-screenshots/position-${name}-${theme}.png` });
      expect((await probe<unknown[]>(page, "lines")).length).toBe(3);
    });
