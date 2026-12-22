/* eslint-disable @typescript-eslint/no-explicit-any */
// Số đo spike KLineChart vs Lightweight Charts. Ghi kết quả vào e2e-screenshots/spike-klc.json.
import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const OUT = "e2e-screenshots";
const result: Record<string, unknown> = {};
test.beforeAll(() => mkdirSync(OUT, { recursive: true }));
test.afterAll(() => writeFileSync(`${OUT}/spike-klc.json`, JSON.stringify(result, null, 2)));
test.use({ viewport: { width: 1600, height: 900 } });

async function open(page: import("@playwright/test").Page, lib: string, n: number) {
  await page.goto(`/dev/chart-klc?lib=${lib}&n=${n}`);
  await page.waitForFunction(() => (window as never as { __spike?: { ready?: boolean; error?: string } }).__spike?.ready || (window as never as { __spike?: { error?: string } }).__spike?.error, null, { timeout: 30_000 });
  const err = await page.evaluate(() => (window as never as { __spike: { error?: string } }).__spike.error);
  expect(err).toBeUndefined();
  await page.waitForTimeout(800);
}

test("chỉ báo: lệch so với expected.json (300 nến BTC 1h thật)", async ({ page }) => {
  await open(page, "klc", 300);
  const out = await page.evaluate(() => {
    const s = (window as never as { __spike: Record<string, any> }).__spike;
    const ref = s.refExpected, md = s.maxDiff, chart = s.chart;
    const res = (name: string) => chart.getIndicators({ name })[0]?.result as Record<string, number | null>[] | undefined;
    const col = (name: string, k: string) => (res(name) ?? []).map((r) => (r ? (r[k] ?? null) : null));
    const cmp = (name: string, k: string, exp: (number | null)[]) => { const c = col(name, k); return { ...md(c, exp), got: c.length, firstSeen: c.findIndex((v: number | null) => v != null) }; };
    return {
      default: {
        EMA20_vs_ema20: cmp("EMA", "ema1", ref.ema20), MA20_vs_sma20: cmp("MA", "ma1", ref.sma20),
        RSI14_vs_rsi14: cmp("RSI", "rsi1", ref.rsi14),
        MACD_dif_vs_macd: cmp("MACD", "dif", ref.macd), MACD_dea_vs_signal: cmp("MACD", "dea", ref.macd_signal), MACD_macd_vs_hist: cmp("MACD", "macd", ref.macd_hist),
        BOLL_up: cmp("BOLL", "up", ref.bb_up), BOLL_mid: cmp("BOLL", "mid", ref.bb_mid), BOLL_dn: cmp("BOLL", "dn", ref.bb_lo),
        sampleKeys: { EMA: Object.keys((res("EMA") ?? [])[40] ?? {}), MA: Object.keys((res("MA") ?? [])[40] ?? {}), RSI: Object.keys((res("RSI") ?? [])[40] ?? {}), MACD: Object.keys((res("MACD") ?? [])[40] ?? {}), BOLL: Object.keys((res("BOLL") ?? [])[40] ?? {}) },
      },
      macdHistFactor: (() => { const c = col("MACD", "macd"); let m = 0; for (let i = 33; i < c.length; i++) m = Math.max(m, Math.abs((c[i] as number) - 2 * (ref.macd_hist[i] as number))); return { maxAbsVsTwiceHist: m }; })(),
      custom_ours: {
        T_EMA20: cmp("T_EMA20", "v", ref.ema20), T_RSI14: cmp("T_RSI14", "v", ref.rsi14),
        T_BOLL_up: cmp("T_BOLL", "up", ref.bb_up), T_BOLL_mid: cmp("T_BOLL", "mid", ref.bb_mid), T_BOLL_lo: cmp("T_BOLL", "lo", ref.bb_lo),
        T_MACD_macd: cmp("T_MACD", "macd", ref.macd), T_MACD_signal: cmp("T_MACD", "signal", ref.macd_signal), T_MACD_hist: cmp("T_MACD", "hist", ref.macd_hist),
      },
      supportedOverlays: s.supported.overlays, supportedIndicators: s.supported.indicators.length,
    };
  });
  result.indicators = out;
  await page.screenshot({ path: `${OUT}/spike-klc-300.png` });
});

for (const lib of ["klc", "lwc"] as const) {
  test(`độ mượt 2000 nến ${lib}`, async ({ page }) => {
    await open(page, lib, 2000);
    const stats = await page.evaluate(async (l) => {
      const s = (window as never as { __spike: Record<string, any> }).__spike;
      const dts: number[] = []; let last = performance.now(); let i = 0;
      await new Promise<void>((done) => {
        const tick = () => {
          const now = performance.now(); dts.push(now - last); last = now; i++;
          if (l === "klc") { s.scrollBy(i % 120 < 60 ? -14 : 14); if (i % 40 === 0) s.zoom(i % 80 === 0 ? 1.1 : -1.1); }
          else { s.step(-((i % 120 < 60 ? 1 : -1) * 3)); if (i % 40 === 0) s.zoom(i % 80 === 0 ? 300 : 800); }
          if (i < 240) requestAnimationFrame(tick); else done();
        };
        requestAnimationFrame(tick);
      });
      const a = dts.slice(5).sort((x, y) => x - y), q = (p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))]!;
      return { frames: a.length, avgMs: a.reduce((x, y) => x + y, 0) / a.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), maxMs: a[a.length - 1], over25ms: a.filter((x) => x > 25).length };
    }, lib);
    (result.smooth as Record<string, unknown> | undefined) ??= {};
    (result.smooth as Record<string, unknown>)[lib] = stats;
    await page.screenshot({ path: `${OUT}/spike-${lib}-2000.png` });
  });
}

test("công cụ vẽ, undo/redo, lưu localStorage, lớp kịch bản", async ({ page }) => {
  await open(page, "klc", 2000);
  await page.evaluate(() => localStorage.removeItem("klc-spike-drawings:v1"));
  await page.reload(); await open(page, "klc", 2000);
  const box = (await page.getByTestId("chart").boundingBox())!;
  const drawn: Record<string, number> = {};
  const count = () => page.evaluate(() => (window as never as { __spike: { drawings: () => number } }).__spike.drawings());
  const tools = ["Đường xu hướng", "Đường ngang", "Fibonacci", "Kênh song song", "Chữ nhật", "Đo lường", "Văn bản"];
  let y = box.y + 120;
  for (const t of tools) {
    const before = await count();
    await page.getByRole("button", { name: t, exact: true }).click();
    // vẽ 3 lần bấm; công cụ nào cần ít điểm hơn thì các lần sau chỉ tạo thêm điểm không ảnh hưởng
    const x0 = box.x + 300; y += 40;
    for (const dx of [0, 120, 220]) { await page.mouse.click(x0 + dx, y + (dx ? 25 : 0)); await page.waitForTimeout(60); }
    await page.waitForTimeout(150);
    drawn[t] = (await count()) - before;
  }
  result.drawing = { createdPerTool: drawn };
  const total = await count();
  await page.screenshot({ path: `${OUT}/spike-klc-drawings.png` });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("klc-spike-drawings:v1") ?? "[]").length);
  await page.getByRole("button", { name: "Hoàn tác" }).click(); const afterUndo = await count();
  await page.getByRole("button", { name: "Làm lại" }).click(); const afterRedo = await count();
  await page.reload(); await open(page, "klc", 2000); const afterReload = await count();
  await page.getByRole("button", { name: "Kịch bản" }).click();
  const sc = await page.evaluate(() => { const s = (window as never as { __spike: { scenarioCount: () => number; drawings: () => number } }).__spike; return { scenario: s.scenarioCount(), drawings: s.drawings() }; });
  await page.getByRole("button", { name: "Xoá" }).click(); const afterClear = await count(); const scAfterClear = await page.evaluate(() => (window as never as { __spike: { scenarioCount: () => number } }).__spike.scenarioCount());
  Object.assign(result.drawing as object, { total, savedInLocalStorage: saved, afterUndo, afterRedo, afterReload, scenarioLayer: sc, afterClearDrawings: afterClear, scenarioAfterClear: scAfterClear });
  await page.getByRole("button", { name: "Kịch bản" }).click();
  await page.screenshot({ path: `${OUT}/spike-klc-scenario.png` });
});
