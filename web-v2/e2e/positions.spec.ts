import { expect, test, type Page } from "@playwright/test";
import { pickTool, signInMock } from "./helpers";

type Stored = { tool: string; anchors: { time: number; price: number }[] };
const stored = (page: Page) => page.evaluate(() => {
  const key = Object.keys(localStorage).find((k) => k.startsWith("chart-drawings:v1:") && k.includes("BTC-USD-261225"));
  return key ? (JSON.parse(localStorage.getItem(key)!) as Stored[]) : [];
});
const levels = async (page: Page) => { const [d] = await stored(page); return { entry: d!.anchors[0]!.price, tp: d!.anchors[1]!.price, sl: d!.anchors[2]!.price, t0: d!.anchors[0]!.time, t1: d!.anchors[1]!.time }; };
const onTick = (p: number) => Math.abs(Math.round(p * 10) - p * 10) < 1e-6; // tick của BTC-USD-261225 là 0.1
const drag = async (page: Page, from: [number, number], to: [number, number]) => {
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(to[0], to[1], { steps: 6 }); await page.mouse.up();
};

async function open(page: Page) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInMock(page, "client2@demo.test");
  await page.goto("/trade/BTC-USD-261225");
  await expect(page.getByRole("button", { name: "Con trỏ (thoát công cụ)" })).toBeEnabled();
  await page.waitForTimeout(600);
}

for (const [tool, label, dir] of [["long-position", "Vị thế Mua", 1], ["short-position", "Vị thế Bán", -1]] as const)
  test(`${label}: tạo bằng một cú bấm, kéo SL và TP, chặn phía sai, làm tròn tick`, async ({ page }) => {
    const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
    await open(page);
    await pickTool(page, tool);
    const b = (await page.getByTestId("chart").boundingBox())!, x0 = b.x + 400, yE = b.y + 100;
    await page.mouse.click(x0, yE);
    let l = await levels(page);
    expect(dir * (l.tp - l.entry)).toBeGreaterThan(0);
    expect(dir * (l.entry - l.sl)).toBeGreaterThan(0);
    expect((dir * (l.tp - l.entry)) / (dir * (l.entry - l.sl))).toBeCloseTo(2, 1); // R:R mặc định 2
    expect([l.entry, l.tp, l.sl].every(onTick)).toBe(true);

    // pixel của từng mức: cắt lỗ cách 30 px, chốt lời cách 60 px về hai phía của giá vào
    const yTp = yE - dir * 60, ySl = yE + dir * 30, xm = x0 + 90;
    // kéo cạnh cắt lỗ ra xa giá vào thêm 20 px: SL xa hơn, TP và giá vào giữ nguyên
    const before = l;
    await drag(page, [xm, ySl], [xm, ySl + dir * 20]);
    l = await levels(page);
    expect(dir * (before.sl - l.sl)).toBeGreaterThan(0);
    expect([l.entry, l.tp]).toEqual([before.entry, before.tp]);
    expect(onTick(l.sl)).toBe(true);

    // kéo cạnh cắt lỗ qua phía giá vào: bị chặn, vẫn ở đúng phía (cách giá vào đúng một tick)
    await drag(page, [xm, ySl + dir * 20], [xm, yE - dir * 40]);
    l = await levels(page);
    expect(dir * (l.entry - l.sl)).toBeGreaterThan(0);
    expect(dir * (l.entry - l.sl)).toBeCloseTo(0.1, 6);

    // kéo cạnh chốt lời qua phía giá vào: cũng bị chặn
    await drag(page, [xm, yTp], [xm, yE + dir * 40]);
    l = await levels(page);
    expect(dir * (l.tp - l.entry)).toBeCloseTo(0.1, 6);

    expect(errors).toEqual([]);
  });
