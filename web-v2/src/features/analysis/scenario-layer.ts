import { LineStyle, LineSeries, type IChartApi, type ISeriesApi, type SeriesType, type UTCTimestamp } from "lightweight-charts";
import { dec } from "@/lib/money";
import type { Scenario } from "./answer";
import { tr } from "@/i18n/runtime";

export const layerTitle = () => tr("ui.analysis.scenarioLayer.title");

/** Lớp kịch bản trên biểu đồ: CHỈ lấy từ levels/path của engine, tách khỏi bản vẽ của người dùng. */
export interface ScenarioOverlay {
  symbol: string; timeframe: string; asOf: number;
  lines: { price: number; name: string; kind: "zone" | "trigger" | "invalidation" | "target" }[];
  path: { time: number; price: number; label?: string }[];
}

/** Chỉ vẽ kịch bản còn theo dõi (waiting, armed, triggered). Đã vô hiệu, hết hạn, thiếu dữ liệu, dữ liệu cũ: không có đường kẻ. */
export function toOverlay(s: Scenario | null | undefined): ScenarioOverlay | null {
  if (!s || !(["waiting", "armed", "triggered"] as string[]).includes(s.status)) return null;
  const L = s.levels ?? {}, lines: ScenarioOverlay["lines"] = [];
  const add = (v: string | undefined, name: string, kind: ScenarioOverlay["lines"][number]["kind"]) => { const d = dec(v); if (d) lines.push({ price: d.toNumber(), name, kind }); };
  add(L.zone_high, tr("ui.analysis.scenarioLayer.vungTren"), "zone"); add(L.zone_low, tr("ui.analysis.scenarioLayer.vungDuoi"), "zone"); add(L.trigger, tr("ui.analysis.scenarioLayer.kichHoat"), "trigger"); add(L.invalidation, tr("ui.analysis.scenarioLayer.voHieu"), "invalidation");
  (L.targets ?? []).forEach((t, k) => add(t, tr("ui.analysis.scenarioLayer.mucTieu", { p1: k + 1 }), "target"));
  // Thời gian tăng dần và không trùng (yêu cầu của đường kẻ biểu đồ).
  const seen = new Set<number>(), path = (s.path ?? []).flatMap((p) => { const price = dec(p.price)?.toNumber(); return price === undefined ? [] : [{ time: p.time, price, ...(p.label ? { label: p.label } : {}) }]; })
    .sort((a, b) => a.time - b.time).filter((p) => !seen.has(p.time) && !!seen.add(p.time));
  if (!lines.length && path.length < 2) return null;
  return { symbol: s.symbol, timeframe: s.timeframe, asOf: s.as_of, lines, path };
}

export interface LayerColors { zone: string; trigger: string; invalidation: string; target: string; path: string }
/**
 * Gắn lớp vào biểu đồ Lightweight Charts: đường giá nét đứt có nhãn "Kịch bản có điều kiện · ..." và một đường nét đứt nối các mốc `path`.
 * Trả về hàm gỡ, xoá sạch mọi thứ đã thêm (không đụng bản vẽ khác).
 */
export function applyScenarioOverlay(chart: Pick<IChartApi, "addSeries" | "removeSeries">, series: Pick<ISeriesApi<SeriesType>, "createPriceLine" | "removePriceLine">, o: ScenarioOverlay | null, colors: LayerColors): () => void {
  if (!o) return () => {};
  const made = o.lines.map((l) => series.createPriceLine({ price: l.price, color: colors[l.kind], lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: `${layerTitle()} · ${l.name}` }));
  let line: ISeriesApi<"Line"> | null = null;
  if (o.path.length >= 2) {
    line = chart.addSeries(LineSeries, { color: colors.path, lineWidth: 2, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: layerTitle() });
    line.setData(o.path.map((p) => ({ time: p.time as UTCTimestamp, value: p.price })));
  }
  return () => { made.forEach((m) => series.removePriceLine(m)); if (line) chart.removeSeries(line); };
}

/** Màu lớp theo token giao diện hiện hành (truyền kết quả của cssColors()). */
export const layerColors = (c: { text: string; muted: string; up: string; down: string; ref: string }): LayerColors => ({ zone: c.ref, trigger: c.text, invalidation: c.down, target: c.up, path: c.muted });
