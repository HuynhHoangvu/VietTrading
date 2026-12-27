"use client";
import { fmtNumber } from "@/lib/format";
import { CandlestickSeries, ColorType, createChart, CrosshairMode, HistogramSeries, LineSeries, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, unwrap } from "@/lib/api/client";
import { candlesKey, take } from "@/lib/api/prefetch";
import { applyCandle, mergeTick, prependBars, TF_SECONDS, toBar, type Timeframe } from "@/lib/charts/candles";
import { computeIndicator, isOverlay, type ChartPrefs, type Computed, type IndConfig } from "@/lib/charts/config";
import { supertrend, type Bar } from "@/lib/charts/indicators";
import { layoutPanes, type PaneLayout } from "@/lib/charts/layout";
import { getFeed } from "@/lib/feed/feed";
import { cssColors, seriesColor, useTheme } from "@/lib/theme";
import { applyScenarioOverlay, layerColors, type ScenarioOverlay } from "@/features/analysis";
import type { ChartOrderLink } from "./draft-order-lines";
import { DraftLines } from "./draft-lines";
import { DrawingTools } from "./drawings/drawing-tools";
import { drawingsKey } from "./drawings/store";
import { Legend } from "./legend";
import { PositionTags, type PosTag } from "./position-tags";
import { intlLocale, tr } from "@/i18n/runtime";

export interface Level { price: string; kind: "entry" | "sl" | "tp"; side?: "buy" | "sell"; qty?: string }
const T = (n: number) => n as UTCTimestamp;
/** Nhãn ngay trên đường: có hướng, khối lượng và GIÁ (giống đường vị thế của TradingView), không chỉ chữ "Vào" (giá chỉ nằm ở trục thì khó đọc). */
const levelTitle = (l: Level, dec: number) => {
  const px = fmtNumber(l.price, dec);
  return l.kind === "entry" ? `${l.side === "sell" ? "Short" : l.side === "buy" ? "Long" : tr("ui.trade.chart.priceChart.vao")}${l.qty ? ` ${Number(l.qty).toLocaleString(intlLocale(), { maximumFractionDigits: 8 })}` : ""} · ${px}` : `${l.kind === "sl" ? "SL" : "TP"} ${px}`;
};
type Pt = { time: UTCTimestamp; value: number; color?: string };

interface Props { /** điện thoại: ẩn thanh vẽ tới khi bấm "Vẽ" */ hideTools?: boolean;  symbol: string; tf: Timeframe; userId?: number; decimals: number; tick: string; prefs: ChartPrefs; onPrefs: (p: ChartPrefs) => void; levels: Level[]; tags?: PosTag[]; onClosePos?: (id: number) => void; onOpenPanel: () => void; scenario?: ScenarioOverlay | null; order?: ChartOrderLink }

/** Biểu đồ nến Lightweight Charts 5: ngăn giá + các ngăn chỉ báo, kéo lùi tải thêm, nến trực tiếp (tick và candle của gateway), đường entry/SL/TP. */
export function PriceChart({ symbol, tf, userId, decimals, tick, prefs, onPrefs, levels, tags, onClosePos, onOpenPanel, scenario, order, hideTools }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const s = useRef({ chart: null as IChartApi | null, candle: null as ISeriesApi<"Candlestick"> | null, ind: new Map<string, ISeriesApi<"Line" | "Histogram">>(), lines: [] as IPriceLine[], bars: [] as Bar[], loading: false, exhausted: false });
  const prefsRef = useRef(prefs);
  const [h, setH] = useState(420);
  const [layout, setLayout] = useState<PaneLayout>({ heights: [380], tops: [0] });
  const [snap, setSnap] = useState<{ bars: Bar[]; computed: Computed[] }>({ bars: [], computed: [] });
  const [hover, setHover] = useState<number | null>(null);
  const [away, setAway] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [drawingTarget, setDrawingTarget] = useState<{ chart: IChartApi; series: ISeriesApi<"Candlestick"> } | null>(null);
  const raf = useRef(0);
  const drawingScope = drawingsKey(userId, symbol, tf);

  const paint = useCallback((full: boolean) => {
    const st = s.current; if (!st.candle) return;
    const bars = st.bars, c = cssColors();
    const computed = prefsRef.current.indicators.filter((i) => i.visible).map((i) => computeIndicator(i, bars));
    const cd = (b: Bar) => ({ time: T(b.time), open: b.open, high: b.high, low: b.low, close: b.close });
    if (full) st.candle.setData(bars.map(cd)); else if (bars.length) st.candle.update(cd(bars[bars.length - 1]!));
    const stDir = new Map<string, (number | null)[]>();
    for (const i of prefsRef.current.indicators) if (i.visible && i.kind === "supertrend") stDir.set(i.id, supertrend(bars.map((b) => b.high), bars.map((b) => b.low), bars.map((b) => b.close), i.params.period!, i.params.factor!).dir);
    const point = (cfg: IndConfig, key: string, vals: (number | null)[], i: number): Pt | null => {
      const v = vals[i], b = bars[i]; if (v == null || !b) return null;
      if (cfg.kind === "volume") return { time: T(b.time), value: v, color: (b.close >= b.open ? c.up : c.down) + "99" };
      if (key === "hist") return { time: T(b.time), value: v, color: (v >= 0 ? c.up : c.down) + "99" };
      // SAR: chấm xanh khi nằm dưới giá đóng cửa (xu hướng tăng), đỏ khi nằm trên. Supertrend: màu theo hướng (dir -1 = tăng, đường nằm dưới giá).
      if (cfg.kind === "sar") return { time: T(b.time), value: v, color: v < b.close ? c.up : c.down };
      if (cfg.kind === "supertrend" && stDir.has(cfg.id)) return { time: T(b.time), value: v, color: stDir.get(cfg.id)![i]! < 0 ? c.up : c.down };
      return { time: T(b.time), value: v };
    };
    for (const comp of computed) for (const ln of comp.lines) {
      const ser = st.ind.get(`${comp.cfg.id}:${ln.key}`); if (!ser) continue;
      if (full) ser.setData(bars.flatMap((_, i) => point(comp.cfg, ln.key, ln.values, i) ?? []));
      else { const p = point(comp.cfg, ln.key, ln.values, bars.length - 1); if (p) ser.update(p); }
    }
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => setSnap({ bars: bars.slice(-400), computed: computed.map((x) => ({ ...x, lines: x.lines.map((l) => ({ ...l, values: l.values.slice(-400) })) })) }));
  }, []);

  useEffect(() => {
    const el = box.current!, c = cssColors();
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: c.bg }, textColor: c.muted, fontSize: 11, panes: { separatorColor: c.border, enableResize: false } },
      grid: { vertLines: { color: c.bgAlt }, horzLines: { color: c.bgAlt } },
      rightPriceScale: { borderColor: c.border }, timeScale: { borderColor: c.border, timeVisible: true, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
      handleScroll: { pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false, mouseWheel: true },
      handleScale: { pinch: true, mouseWheel: true, axisPressedMouseMove: true },
    });
    const candle = chart.addSeries(CandlestickSeries, { upColor: c.up, downColor: c.down, borderVisible: false, wickUpColor: c.up, wickDownColor: c.down });
    Object.assign(s.current, { chart, candle });
    setDrawingTarget({ chart, series: candle });
    const ro = new ResizeObserver(() => setH(Math.round(el.clientHeight)));
    ro.observe(el);
    chart.subscribeCrosshairMove((p) => {
      setHover(p.time === undefined ? null : (p.time as number));
    });
    const st = s.current;
    // gỡ biểu đồ SAU khi cleanup của các thành phần con (đường nháp, nhãn vị thế, công cụ vẽ) đã chạy: cleanup của chúng còn gọi vào chart/series,
    // gọi sau khi gỡ thì thư viện lên lịch vẽ lại trên biểu đồ đã huỷ và ném "Object is disposed"
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); st.chart = st.candle = null; st.ind.clear(); st.lines = []; queueMicrotask(() => chart.remove()); };
  }, []);

  useEffect(() => {
    const { chart, candle } = s.current; if (!chart || !candle) return;
    const c = cssColors();
    chart.applyOptions({ layout: { background: { type: ColorType.Solid, color: c.bg }, textColor: c.muted, panes: { separatorColor: c.border, enableResize: false } }, grid: { vertLines: { color: c.bgAlt }, horzLines: { color: c.bgAlt } }, rightPriceScale: { borderColor: c.border }, timeScale: { borderColor: c.border } });
    candle.applyOptions({ upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
    paint(true);
  }, [theme, paint]);

  useEffect(() => { s.current.candle?.applyOptions({ priceFormat: { type: "price", precision: decimals, minMove: Number(tick) || 10 ** -decimals } }); }, [decimals, tick]);

  useEffect(() => {
    prefsRef.current = prefs;
    const { chart } = s.current; if (!chart) return;
    const st = s.current;
    st.ind.forEach((ser) => chart.removeSeries(ser)); st.ind.clear();
    const vis = prefs.indicators.filter((i) => i.visible), lower = vis.filter((i) => !isOverlay(i.kind));
    const sample = vis.map((i) => computeIndicator(i, []));
    const mk = (cfg: IndConfig, comp: Computed, pane: number) => {
      const hidden = pane > 0 && !!prefs.collapsed[cfg.id];
      for (const ln of comp.lines) {
        const base = { priceLineVisible: false, lastValueVisible: false, visible: !hidden };
        const ser = ln.kind === "hist"
          ? chart.addSeries(HistogramSeries, { ...base, color: seriesColor(ln.color) + (ln.alpha ?? ""), priceFormat: cfg.kind === "volume" ? { type: "volume" } : { type: "price", precision: 4, minMove: 0.0001 } }, pane)
          : chart.addSeries(LineSeries, { ...base, color: seriesColor(ln.color) + (ln.alpha ?? ""), lineWidth: cfg.kind === "bb" && ln.key === "mid" ? 1 : 2, crosshairMarkerVisible: false,
            ...(cfg.kind === "sar" ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 2 } : {}),
            ...(cfg.kind === "rsi" ? { autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) } : {}) }, pane);
        if (cfg.kind === "rsi") for (const lv of [30, 70]) ser.createPriceLine({ price: lv, color: cssColors().muted, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
        st.ind.set(`${cfg.id}:${ln.key}`, ser as ISeriesApi<"Line" | "Histogram">);
      }
    };
    sample.filter((x) => isOverlay(x.cfg.kind)).forEach((x) => mk(x.cfg, x, 0));
    lower.forEach((cfg, i) => mk(cfg, sample.find((x) => x.cfg.id === cfg.id)!, i + 1));
    const lay = layoutPanes(h, lower.map((l) => ({ id: l.id, collapsed: !!prefs.collapsed[l.id] })), prefs.maximized);
    const panes = chart.panes();
    lay.heights.forEach((hh, i) => panes[i]?.setStretchFactor(hh)); // tỉ lệ theo chiều cao đã tính: setHeight lần lượt làm các ngăn sau chia lại và lệch
    // Chú giải đặt theo chiều cao THẬT của từng ngăn (lightweight-charts chia lại stretch factor nên có thể khác chiều cao vừa đặt), đọc lại sau khi bố cục ổn định.
    const real = (): PaneLayout => { const hs = chart.panes().map((pn) => pn.getHeight()), tops: number[] = []; hs.reduce((t, x) => (tops.push(t), t + x + 1), 0); return { heights: hs, tops }; };
    setLayout(lay);
    const raf = requestAnimationFrame(() => { if (s.current.chart === chart) setLayout(real()); });
    paint(true);
    return () => cancelAnimationFrame(raf);
  }, [prefs, h, paint]);

  // Lớp đường kịch bản của trợ lý phân tích (tách khỏi bản vẽ và chỉ báo; hàm gỡ chỉ xoá đường của lớp này)
  useEffect(() => {
    const { chart, candle } = s.current;
    if (!chart || !candle || !scenario || scenario.symbol !== symbol || scenario.timeframe !== tf) return;
    return applyScenarioOverlay(chart, candle, scenario, layerColors(cssColors()));
  }, [scenario, theme, symbol, tf]);

  useEffect(() => {
    const st = s.current, chart = st.chart!; let dead = false;
    st.bars = []; st.exhausted = false; st.loading = false; setStatus("loading"); setHover(null);
    const fetchCandles = (before?: string) => unwrap(api.GET("/candles", { params: { query: { symbol, timeframe: tf, limit: 300, before } } }));
    const load = async (before?: string) => {
      const early = before === undefined ? await take<Awaited<ReturnType<typeof fetchCandles>>>(candlesKey(symbol, tf))?.catch(() => undefined) : undefined; // nến tải sớm từ lúc có token
      return (early ?? await fetchCandles(before)).map(toBar);
    };
    load().then((d) => { if (dead) return; st.bars = d; paint(true); chart.timeScale().fitContent();
      if ((box.current?.clientWidth ?? 1000) < 500 && d.length > 60) chart.timeScale().setVisibleLogicalRange({ from: d.length - 60, to: d.length + 3 }); /* khung hẹp: 60 nến mới nhất cho dễ đọc */ setStatus("ready"); }).catch(() => !dead && setStatus("error"));
    const onRange = (r: { from: number; to: number } | null) => {
      if (!r) return;
      setAway(r.to < st.bars.length - 3);
      if (r.from > 15 || st.loading || st.exhausted || !st.bars.length) return;
      st.loading = true;
      load(new Date(st.bars[0]!.time * 1000).toISOString()).then((older) => {
        if (dead) return;
        if (!older.length) { st.exhausted = true; return; }
        const cur = chart.timeScale().getVisibleLogicalRange(), n0 = st.bars.length;
        st.bars = prependBars(st.bars, older);
        const added = st.bars.length - n0; paint(true);
        if (cur && added) chart.timeScale().setVisibleLogicalRange({ from: cur.from + added, to: cur.to + added }); // giữ nguyên vùng đang xem
      }).catch(() => { /* lần sau kéo lùi sẽ thử lại */ }).finally(() => { st.loading = false; });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    const feed = getFeed();
    const offT = feed.subscribe(`tick:${symbol}`, (e) => { if (e.type !== "tick" || e.stale || !st.bars.length) return; st.bars = mergeTick(st.bars, Number(e.last), e.ts, tf); paint(false); });
    const offC = feed.subscribe(`candle:${symbol}:${tf}`, (e) => { if (e.type !== "candle" || !st.bars.length) return; st.bars = applyCandle(st.bars, toBar(e)); paint(false); });
    return () => { dead = true; offT(); offC(); chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange); };
  }, [symbol, tf, paint]);

  useEffect(() => {
    const st = s.current, ser = st.candle; if (!ser) return;
    st.lines.forEach((l) => ser.removePriceLine(l)); const c = cssColors();
    const side = (l: Level) => (l.side === "sell" ? c.down : l.side === "buy" ? c.up : c.text); // đường vào tô theo hướng: mua xanh, bán đỏ
    st.lines = levels.map((l) => ser.createPriceLine({ price: Number(l.price), color: l.kind === "entry" ? side(l) : l.kind === "sl" ? c.down : c.up, lineWidth: l.kind === "entry" ? 2 : 1, lineStyle: l.kind === "entry" ? LineStyle.Solid : LineStyle.Dashed, axisLabelVisible: true, title: l.kind === "entry" ? "" : levelTitle(l, decimals) }));
  }, [levels, theme, decimals]);

  const getBars = useCallback(() => s.current.bars, []);
  const toLatest = () => s.current.chart?.timeScale().scrollToRealTime();
  const autoScale = () => { s.current.candle?.priceScale().applyOptions({ autoScale: true }); s.current.chart?.timeScale().fitContent(); };

  return (
    <div className="relative flex h-full min-h-[300px]">
      {!hideTools && !drawingTarget && <div aria-hidden className="w-9 shrink-0 border-r border-line" />}
      {drawingTarget && !hideTools && <DrawingTools key={drawingScope} {...drawingTarget} storageKey={drawingScope} ready={status === "ready"} decimals={decimals} tick={Number(tick) || 10 ** -decimals} intervalSec={TF_SECONDS[tf]} getBars={getBars} order={order} />}
      {drawingTarget && <DraftLines {...drawingTarget} link={order} />}
      <div className="relative min-h-0 min-w-0 flex-1">
      <div ref={box} data-testid="chart" data-count={snap.bars.length} role="img" aria-label={tr("ui.trade.chart.priceChart.label", { symbol, tf })} className="absolute inset-0" />
      {drawingTarget && tags && onClosePos && <PositionTags chart={drawingTarget.chart} series={drawingTarget.series} tags={tags} decimals={decimals} onClose={onClosePos} />}
      <Legend bars={snap.bars} computed={snap.computed} hover={hover} layout={layout} decimals={decimals} prefs={prefs} onPrefs={onPrefs} onOpenPanel={onOpenPanel} />
      <div className="absolute bottom-9 right-14 z-10 flex gap-1">
        <button onClick={autoScale} className="min-h-11 rounded-md border border-line bg-bg/90 px-2 text-xs hover:bg-brand-soft md:min-h-8">{tr("ui.trade.chart.priceChart.autoScale")}</button>
        {away && <button onClick={toLatest} className="min-h-11 rounded-md border border-brand bg-bg/90 px-2 text-xs font-medium text-brand-text hover:bg-brand-soft md:min-h-8">{tr("ui.trade.chart.priceChart.toLatest")}</button>}
      </div>
      {status !== "ready" && <p role={status === "error" ? "alert" : "status"} className="absolute inset-0 z-20 flex items-center justify-center bg-bg/80 text-sm text-muted">{status === "error" ? tr("ui.trade.chart.priceChart.loadError") : tr("ui.trade.chart.priceChart.loading")}</p>}
      </div>
    </div>
  );
}
