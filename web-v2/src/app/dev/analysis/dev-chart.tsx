"use client";
// Biểu đồ nến tối giản CHỈ cho trang dev: chứng minh lớp kịch bản vẽ đúng từ levels/path. Terminal dùng PriceChart của T3/T6.
import { CandlestickSeries, ColorType, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { applyScenarioOverlay, layerColors, type ScenarioOverlay } from "@/features/analysis";
import { api, unwrap } from "@/lib/api/client";
import type { Timeframe } from "@/lib/charts/candles";
import { cssColors, useTheme } from "@/lib/theme";

export function DevChart({ symbol, tf, tick, overlay, onLast }: { symbol: string; tf: Timeframe; tick: string; overlay: ScenarioOverlay | null; onLast: (close: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null), ref = useRef<{ chart: IChartApi; series: ISeriesApi<"Candlestick"> } | null>(null);
  const [ready, setReady] = useState(0), theme = useTheme();
  useEffect(() => {
    const c = cssColors(), chart = createChart(box.current!, { autoSize: true, layout: { background: { type: ColorType.Solid, color: c.bg }, textColor: c.muted, fontSize: 11 }, grid: { vertLines: { color: c.bgAlt }, horzLines: { color: c.bgAlt } }, rightPriceScale: { borderColor: c.border }, timeScale: { borderColor: c.border, timeVisible: true } });
    ref.current = { chart, series: chart.addSeries(CandlestickSeries, { upColor: c.up, downColor: c.down, borderVisible: false, wickUpColor: c.up, wickDownColor: c.down }) };
    setReady((n) => n + 1);
    return () => { chart.remove(); ref.current = null; };
  }, [theme]);
  useEffect(() => {
    let dead = false; onLast(null);
    unwrap(api.GET("/candles", { params: { query: { symbol, timeframe: tf, limit: 200 } } })).then((cs) => {
      if (dead || !ref.current) return;
      ref.current.series.applyOptions({ priceFormat: { type: "price", precision: (tick.split(".")[1] ?? "").length, minMove: Number(tick) || 0.01 } });
      ref.current.series.setData(cs.map((x) => ({ time: x.time as UTCTimestamp, open: Number(x.open), high: Number(x.high), low: Number(x.low), close: Number(x.close) })));
      ref.current.chart.timeScale().fitContent(); onLast(cs.at(-1)?.close ?? null);
    }, () => { if (!dead) onLast(null); });
    return () => { dead = true; };
  }, [symbol, tf, tick, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // lớp kịch bản: gỡ sạch rồi vẽ lại mỗi khi overlay đổi
    const r = ref.current; if (!r) return;
    return applyScenarioOverlay(r.chart, r.series, overlay, layerColors(cssColors()));
  }, [overlay, ready]);
  return <div ref={box} data-testid="dev-chart" data-overlay-lines={overlay?.lines.length ?? 0} data-overlay-path={overlay?.path.length ?? 0} className="h-full w-full" />;
}
