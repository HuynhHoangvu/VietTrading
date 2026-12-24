"use client";
import { trMap } from "@/i18n/runtime";
import { LineStyle, type IChartApi, type IPriceLine, type ISeriesApi } from "lightweight-charts";
import { useEffect, useRef } from "react";
import { cssColors, useTheme } from "@/lib/theme";
import { clampDraft, draftLines, fmtPrice, type ChartOrderLink, type DraftKind } from "./draft-order-lines";
import { addPointerClient } from "./drawings/pointer-hub";

const TITLE: Record<DraftKind, string> = trMap({ entry: "ui.trade.chart.draftLines.entry", sl: "ui.trade.chart.draftLines.sl", tp: "ui.trade.chart.draftLines.tp" });
const FIELD = { entry: "price", sl: "sl", tp: "tp" } as const;
const GRAB = 6;

/** Ba đường nháp (Vào, SL, TP) lấy từ phiếu lệnh; kéo đường thì gọi `onEdit` để ô trong phiếu lệnh đổi theo. Không gửi lệnh. */
export function DraftLines({ chart, series, link }: { chart: IChartApi; series: ISeriesApi<"Candlestick">; link?: ChartOrderLink }) {
  const theme = useTheme(), made = useRef(new Map<DraftKind, IPriceLine>()), latest = useRef(link);
  latest.current = link;

  useEffect(() => {
    const c = cssColors(), color = { entry: c.text, sl: c.down, tp: c.up }, want = draftLines(link?.draft ?? null), map = made.current;
    for (const [k, line] of map) if (!want.some((w) => w.kind === k)) { series.removePriceLine(line); map.delete(k); }
    for (const w of want) {
      const o = { price: w.price, color: color[w.kind], lineWidth: 1 as const, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: TITLE[w.kind] }, line = map.get(w.kind);
      if (line) line.applyOptions(o); else map.set(w.kind, series.createPriceLine(o));
    }
  }, [link?.draft, theme, series]);
  useEffect(() => () => { for (const line of made.current.values()) series.removePriceLine(line); made.current.clear(); }, [series]);

  // Móc đo cho e2e: giá và pixel của các đường nháp, đổi giá sang pixel. Không ảnh hưởng chạy thật.
  useEffect(() => {
    (chart.chartElement() as HTMLElement & { __probe?: unknown }).__probe = {
      lines: () => draftLines(latest.current?.draft ?? null).map((l) => ({ ...l, y: series.priceToCoordinate(l.price) })),
      y: (price: number) => series.priceToCoordinate(price), paneHeight: () => chart.paneSize(0).height,
    };
  }, [chart, series]);

  useEffect(() => {
    let drag: DraftKind | null = null, last = "";
    const nearest = (y: number): DraftKind | null => {
      let best: DraftKind | null = null, bestD = GRAB + 1;
      for (const l of draftLines(latest.current?.draft ?? null)) { const ly = series.priceToCoordinate(l.price); if (ly !== null && Math.abs(ly - y) < bestD) { best = l.kind; bestD = Math.abs(ly - y); } }
      return best;
    };
    return addPointerClient(chart, {
      priority: () => 20,
      down(p) { drag = nearest(p.y); last = ""; return drag !== null; },
      move(p) {
        const l = latest.current, price = series.coordinateToPrice(p.y);
        if (!drag || !l?.draft || price === null) return;
        const v = clampDraft(drag, price, l.draft, l.rules); if (v === null) return;
        const s = fmtPrice(v, l.rules.tick);
        if (s !== last) { last = s; l.onEdit({ [FIELD[drag]]: s }); }
      },
      up() { drag = null; },
      cursor: (p) => (nearest(p.y) ? "ns-resize" : ""),
    });
  }, [chart, series]);
  return null;
}
