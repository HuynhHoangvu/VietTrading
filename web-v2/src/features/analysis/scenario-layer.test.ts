import { LineStyle } from "lightweight-charts";
import { describe, expect, it, vi } from "vitest";
import { downScenario, makeScenario } from "./fixtures";
import { applyScenarioOverlay, layerTitle, toOverlay } from "./scenario-layer";

const colors = { zone: "z", trigger: "t", invalidation: "i", target: "g", path: "p" };

describe("toOverlay", () => {
  it("lấy đúng levels và path của engine", () => {
    const o = toOverlay(makeScenario({ status: "armed" }))!;
    expect(o.lines.map((l) => [l.name, l.price])).toEqual([["Vùng trên", 117.3], ["Vùng dưới", 116.8], ["Kích hoạt", 117.3], ["Vô hiệu", 116.4], ["Mục tiêu 1", 118.5], ["Mục tiêu 2", 119.7]]);
    expect(o.path).toHaveLength(3);
    expect(o.path[2]).toEqual({ time: 1766307600, price: 118.5, label: "Mục tiêu 1, thời gian ước lượng" });
  });
  it("chỉ waiting, armed, triggered mới có đường; các trạng thái khác là null", () => {
    for (const st of ["invalidated", "expired", "insufficient_data", "stale_feed"] as const) expect(toOverlay(makeScenario({ status: st }))).toBeNull();
    for (const st of ["waiting", "armed", "triggered"] as const) expect(toOverlay(makeScenario({ status: st }))).not.toBeNull();
    expect(toOverlay(downScenario("armed"))!.lines.find((l) => l.name === "Kích hoạt")!.price).toBe(116.4);
    expect(toOverlay(null)).toBeNull();
  });
  it("path sắp tăng dần, bỏ thời gian trùng; không có mốc nào thì null", () => {
    const s = makeScenario({ status: "waiting", path: [{ time: 30, price: "3" }, { time: 10, price: "1" }, { time: 10, price: "9" }] });
    expect(toOverlay(s)!.path.map((p) => p.time)).toEqual([10, 30]);
    expect(toOverlay(makeScenario({ status: "waiting", levels: {}, path: [] }))).toBeNull();
  });
});

describe("applyScenarioOverlay", () => {
  const fake = () => {
    const lines: unknown[] = [], removed: unknown[] = [], setData = vi.fn();
    const series = { createPriceLine: vi.fn((o: unknown) => { lines.push(o); return o; }), removePriceLine: vi.fn((l: unknown) => removed.push(l)) };
    const chart = { addSeries: vi.fn((_t: unknown, o: unknown) => ({ opts: o, setData })), removeSeries: vi.fn() };
    return { series, chart, lines, removed, setData };
  };
  it("nét đứt, nhãn Kịch bản có điều kiện, và gỡ sạch khi tắt", () => {
    const f = fake(), off = applyScenarioOverlay(f.chart as never, f.series as never, toOverlay(makeScenario({ status: "armed" })), colors);
    expect(f.lines).toHaveLength(6);
    for (const l of f.lines as { lineStyle: number; title: string }[]) { expect(l.lineStyle).toBe(LineStyle.Dashed); expect(l.title.startsWith(layerTitle())).toBe(true); }
    expect((f.chart.addSeries.mock.calls[0]![1] as { lineStyle: number; title: string })).toMatchObject({ lineStyle: LineStyle.Dashed, title: layerTitle() });
    expect(f.setData.mock.calls[0]![0]).toHaveLength(3);
    off();
    expect(f.series.removePriceLine).toHaveBeenCalledTimes(6); expect(f.chart.removeSeries).toHaveBeenCalledTimes(1);
  });
  it("overlay null thì không vẽ gì", () => {
    const f = fake(); applyScenarioOverlay(f.chart as never, f.series as never, null, colors)();
    expect(f.series.createPriceLine).not.toHaveBeenCalled(); expect(f.chart.addSeries).not.toHaveBeenCalled();
  });
});
