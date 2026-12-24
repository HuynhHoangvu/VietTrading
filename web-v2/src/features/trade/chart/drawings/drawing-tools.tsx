"use client";
import type { IChartApi, ISeriesApi, Logical } from "lightweight-charts";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import type { Bar } from "@/lib/charts/indicators";
import { cssColors, useTheme } from "@/lib/theme";
import { checkOrder, sketchToFill, type ChartOrderLink } from "../draft-order-lines";
import { createInteraction, type InteractionEnv } from "./interaction";
import { createDrawingLayer } from "./layer";
import { addPointerClient } from "./pointer-hub";
import { localStorageRepository } from "./store";
import { getTool } from "./registry";
import { createTimeMap } from "./time-map";
import { DrawingPanel, DrawingToolbar } from "./toolbar";
import type { Drawing } from "./types";
import { tr } from "@/i18n/runtime";

interface Props {
  chart: IChartApi;
  series: ISeriesApi<"Candlestick">;
  storageKey: string;
  ready: boolean;
  decimals: number;
  tick: number;
  /** Độ dài một nến (giây), để đặt neo ngoài vùng nến. */
  intervalSec: number;
  getBars: () => Bar[];
  /** Cầu nối với phiếu lệnh: có thì hình biểu diễn lệnh (vị thế) có nút "Đặt theo hình". */
  order?: ChartOrderLink;
}

/** Gắn công cụ vẽ vào một biểu đồ: lớp vẽ, thao tác chuột, phím tắt, lưu trữ và thanh công cụ. Mọi logic nằm ở registry và `interaction.ts`. */
export function DrawingTools({ chart, series, storageKey, ready, decimals, tick, intervalSec, getBars, order }: Props) {
  const theme = useTheme();
  const live = { decimals, tick, intervalSec, getBars, ready };
  const ref = useMemo(() => ({ current: live }), []); // eslint-disable-line react-hooks/exhaustive-deps
  ref.current = live;

  const { ctrl, layer } = useMemo(() => {
    const map = () => createTimeMap(ref.current.getBars(), ref.current.intervalSec);
    const geometry = (width: number, height: number, colors: ReturnType<typeof cssColors>) => {
      const m = map();
      return {
        toX: (time: number) => chart.timeScale().logicalToCoordinate(m.toLogical(time) as Logical),
        toY: (price: number) => series.priceToCoordinate(price),
        width, height, colors, formatPrice: (price: number) => price.toFixed(ref.current.decimals),
      };
    };
    const env: InteractionEnv = {
      geometry() { const s = chart.paneSize(0); return geometry(s.width, s.height, cssColors()); },
      toAnchor(p) {
        const logical = chart.timeScale().coordinateToLogical(p.x), price = series.coordinateToPrice(p.y);
        return logical === null || price === null || !ref.current.getBars().length ? null : { time: map().toTime(logical), price };
      },
      tools() {
        const s = chart.paneSize(0), ts = chart.timeScale(), x = s.width / 2, l0 = ts.coordinateToLogical(x), l1 = ts.coordinateToLogical(x + 60);
        const p0 = series.coordinateToPrice(s.height / 2), p1 = series.coordinateToPrice(s.height / 2 + 60);
        return {
          tick: ref.current.tick,
          unit: { time: l0 === null || l1 === null ? ref.current.intervalSec * 5 : Math.max(1, Math.round(Math.abs(l1 - l0) * ref.current.intervalSec)), price: p0 === null || p1 === null || p0 === p1 ? ref.current.tick : Math.abs(p0 - p1) },
        };
      },
    };
    return { ctrl: createInteraction({ initial: localStorageRepository.load(storageKey), env }), layer: createDrawingLayer(geometry) };
  }, [chart, series, storageKey, ref]);

  const state = useSyncExternalStore(ctrl.subscribe, ctrl.getState, ctrl.getState);

  useEffect(() => { series.attachPrimitive(layer.primitive); return () => { series.detachPrimitive(layer.primitive); }; }, [series, layer]);
  useEffect(() => {
    layer.update({ drawings: state.history.current, preview: state.preview, selected: state.selected, visible: state.visible, colors: cssColors() });
  }, [layer, state, theme, decimals]);
  useEffect(() => { localStorageRepository.save(storageKey, state.history.current); }, [storageKey, state.history]);
  useEffect(() => addPointerClient(chart, {
    priority: () => (ctrl.getState().tool ? 30 : 10),
    down: (p) => ctrl.pointerDown(p), move: (p) => ctrl.pointerMove(p), up: () => ctrl.pointerUp(), cursor: (p) => ctrl.cursor(p),
  }), [chart, ctrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName) || (t.tagName === "SELECT" && e.key !== "Escape"))) return;
      if (ctrl.key(e)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctrl]);

  /** Nút "Đặt theo hình": chỉ điền loại giới hạn, giá, SL, TP vào phiếu lệnh (không khối lượng, không gửi). */
  const placeSlot = (d: Drawing) => {
    const sketch = order && getTool(d.tool)?.toOrder?.(d);
    if (!order || !sketch) return null;
    const verdict = checkOrder(sketch, order.rules), f = sketchToFill(sketch, tick);
    return (
      <>
        <span data-testid="position-levels" className="text-xs tabular-nums">{tr("ui.trade.chart.drawings.drawingTools.vaoSlTpR", { price: f.price, sl: f.sl, tp: f.tp })} {(Math.abs(sketch.tp - sketch.price) / Math.abs(sketch.price - sketch.sl)).toFixed(2)}</span>
        <Button variant="outline" size="sm" disabled={!verdict.ok} onClick={() => order.onPlace(f)}>{tr("ui.trade.chart.drawings.drawingTools.datTheoHinh")}</Button>
        {!verdict.ok && <span role="status" data-testid="place-reason" data-code={verdict.code} className="text-xs text-muted">{verdict.message}</span>}
      </>
    );
  };
  return <><DrawingToolbar ctrl={ctrl} state={state} ready={ready} /><DrawingPanel ctrl={ctrl} state={state} extra={placeSlot} /></>;
}
