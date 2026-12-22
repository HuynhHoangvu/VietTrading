"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
// SPIKE (không dùng trong sản phẩm): so KLineChart 10 với Lightweight Charts 5. Mở /dev/chart-klc?lib=klc|lwc&n=2000.
// Dữ liệu: 300 nến BTC thật của fixture + chuỗi tổng hợp tất định cho thử tải. Số đo ghi vào window.__spike để Playwright đọc.
import { useEffect, useRef, useState } from "react";
import { bollinger, ema, macd, rsi, sma } from "@/lib/charts/indicators";
import ref from "./ref-btc.json";

type Bar = { timestamp: number; open: number; high: number; low: number; close: number; volume: number };
const refBars: Bar[] = ref.times.map((t, i) => ({ timestamp: t * 1000, open: ref.open[i]!, high: ref.high[i]!, low: ref.low[i]!, close: ref.close[i]!, volume: ref.volume[i]! }));
function synth(n: number): Bar[] {
  let s = 12345, p = 45000; const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  return Array.from({ length: n }, (_, i) => { const o = p, c = o * (1 + (rnd() - 0.5) * 0.006), h = Math.max(o, c) * (1 + rnd() * 0.002), l = Math.min(o, c) * (1 - rnd() * 0.002); p = c; return { timestamp: 1_700_000_000_000 + i * 60_000, open: o, high: h, low: l, close: c, volume: 50 + rnd() * 400 }; });
}
declare global { interface Window { __spike?: Record<string, unknown> } }
const maxDiff = (a: (number | null | undefined)[], b: (number | null)[], from = 0) => { let m = 0, first = -1, n = 0; for (let i = from; i < b.length; i++) { const x = a[i], y = b[i]; if (x == null || y == null) continue; if (first < 0) first = i; n++; m = Math.max(m, Math.abs(x - y)); } return { maxAbs: m, firstIdx: first, n }; };
const DRAW_TOOLS: [string, string][] = [["segment", "Đường xu hướng"], ["horizontalStraightLine", "Đường ngang"], ["fibonacciLine", "Fibonacci"], ["parallelStraightLine", "Kênh song song"], ["rect", "Chữ nhật"], ["measure", "Đo lường"], ["simpleAnnotation", "Văn bản"]];

export default function Spike() {
  const box = useRef<HTMLDivElement>(null);
  const [lib, setLib] = useState<string>("klc"), [n, setN] = useState(2000), [msg, setMsg] = useState("");
  const api = useRef<{ tool: (name: string) => void; undo: () => void; redo: () => void; clear: () => void; scenario: () => void } | null>(null);
  useEffect(() => { const q = new URLSearchParams(location.search); setLib(q.get("lib") ?? "klc"); setN(Number(q.get("n") ?? 2000)); }, []);
  useEffect(() => {
    if (!box.current) return;
    let dispose = () => {};
    (async () => {
      const bars = n === 300 ? refBars : synth(n);
      if (lib === "lwc") {
        const L = await import("lightweight-charts");
        const chart = L.createChart(box.current!, { autoSize: true, layout: { background: { type: L.ColorType.Solid, color: "#000000" }, textColor: "#8c8c8d" } });
        const cs = chart.addSeries(L.CandlestickSeries); cs.setData(bars.map((b) => ({ time: (b.timestamp / 1000) as never, open: b.open, high: b.high, low: b.low, close: b.close })));
        const cl = bars.map((b) => b.close), e = chart.addSeries(L.LineSeries, { lineWidth: 1 }); e.setData(ema(cl, 20).map((v, i) => ({ time: (bars[i]!.timestamp / 1000) as never, value: v as number })).filter((x) => x.value != null));
        const v = chart.addSeries(L.HistogramSeries, {}, 1); v.setData(bars.map((b) => ({ time: (b.timestamp / 1000) as never, value: b.volume })));
        window.__spike = { lib, n, ready: true, bars: bars.length, step: (dx: number) => chart.timeScale().scrollToPosition(dx, false), zoom: (r: number) => chart.timeScale().setVisibleLogicalRange(r === 0 ? { from: bars.length - 100, to: bars.length } : { from: bars.length - r, to: bars.length }) };
        dispose = () => chart.remove(); return;
      }
      const K = await import("klinecharts");
      // Chỉ báo tuỳ biến: dùng ĐÚNG công thức đã kiểm của ta (src/lib/charts/indicators.ts)
      const mk = (name: string, figures: { key: string; title: string; type: string }[], calc: (cl: number[], bars: Bar[]) => Record<string, number | null>[]) => K.registerIndicator({ name, shortName: name, figures: figures as never, calc: (data) => calc(data.map((d) => d.close), data as never) as never });
      mk("T_EMA20", [{ key: "v", title: "EMA20: ", type: "line" }], (c) => ema(c, 20).map((v) => ({ v })));
      mk("T_SMA20", [{ key: "v", title: "SMA20: ", type: "line" }], (c) => sma(c, 20).map((v) => ({ v })));
      mk("T_RSI14", [{ key: "v", title: "RSI14: ", type: "line" }], (c) => rsi(c, 14).map((v) => ({ v })));
      mk("T_BOLL", [{ key: "up", title: "UP: ", type: "line" }, { key: "mid", title: "MID: ", type: "line" }, { key: "lo", title: "LO: ", type: "line" }], (c) => { const b = bollinger(c, 20, 2); return c.map((_, i) => ({ up: b.upper[i] ?? null, mid: b.mid[i] ?? null, lo: b.lower[i] ?? null })); });
      mk("T_MACD", [{ key: "macd", title: "MACD: ", type: "line" }, { key: "signal", title: "SIG: ", type: "line" }, { key: "hist", title: "HIST: ", type: "bar" }], (c) => { const m = macd(c, 12, 26, 9); return c.map((_, i) => ({ macd: m.macd[i] ?? null, signal: m.signal[i] ?? null, hist: m.hist[i] ?? null })); });
      // Công cụ vẽ chưa có sẵn: chữ nhật và đo lường
      const names = K.getSupportedOverlays();
      if (!names.includes("rect")) K.registerOverlay({ name: "rect", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true, createPointFigures: ({ coordinates }: any) => coordinates.length === 2 ? [{ type: "rect", attrs: { x: Math.min(coordinates[0]!.x, coordinates[1]!.x), y: Math.min(coordinates[0]!.y, coordinates[1]!.y), width: Math.abs(coordinates[1]!.x - coordinates[0]!.x), height: Math.abs(coordinates[1]!.y - coordinates[0]!.y) }, styles: { style: "stroke_fill" } }] : [] } as never);
      if (!names.includes("measure")) K.registerOverlay({ name: "measure", totalStep: 3, needDefaultPointFigure: true, createPointFigures: ({ coordinates, overlay }: any) => { if (coordinates.length < 2) return []; const [a, b] = overlay.points, pct = a?.value && b?.value ? (((b.value - a.value) / a.value) * 100).toFixed(2) : ""; return [{ type: "line", attrs: { coordinates }, styles: { style: "dashed" } }, { type: "text", attrs: { x: coordinates[1]!.x, y: coordinates[1]!.y, text: `${pct}%` } }] as never; } } as never);
      const chart = K.init(box.current!, { styles: "dark" } as never)!;
      chart.setSymbol({ ticker: "BTC-USD", pricePrecision: 1, volumePrecision: 2 }); chart.setPeriod({ type: "minute", span: 1 });
      chart.setDataLoader({ getBars: ({ callback }) => callback(bars as never, { forward: false, backward: false }) });
      chart.createIndicator({ name: "T_EMA20", paneId: "candle_pane" } as never, true); chart.createIndicator({ name: "T_BOLL", paneId: "candle_pane" } as never, true);
      chart.createIndicator("VOL"); chart.createIndicator("T_RSI14"); chart.createIndicator("T_MACD");
      // --- lưu bản vẽ + undo/redo ---
      const KEY = "klc-spike-drawings:v1";
      const spec = (o: { name: string; points?: unknown[]; styles?: unknown; extendData?: unknown }) => ({ name: o.name, points: o.points, styles: o.styles, extendData: o.extendData });
      const save = () => { try { localStorage.setItem(KEY, JSON.stringify(chart.getOverlays({ groupId: "draw" }).map(spec))); } catch { /* đầy */ } };
      const undoStack: ReturnType<typeof spec>[][] = [], redoStack: ReturnType<typeof spec>[][] = [];
      const snap = () => chart.getOverlays({ groupId: "draw" }).map(spec);
      const restore = (list: ReturnType<typeof spec>[]) => { chart.removeOverlay({ groupId: "draw" }); list.forEach((o) => chart.createOverlay({ ...o, groupId: "draw", lock: false } as never)); save(); };
      try { const raw = localStorage.getItem(KEY); if (raw) JSON.parse(raw).forEach((o: never) => chart.createOverlay({ ...(o as object), groupId: "draw" } as never)); } catch { /* hỏng thì bỏ */ }
      api.current = {
        tool: (name) => { undoStack.push(snap()); redoStack.length = 0; chart.createOverlay({ name, groupId: "draw", onDrawEnd: () => { save(); return true; } } as never); },
        undo: () => { const p = undoStack.pop(); if (p) { redoStack.push(snap()); restore(p); } },
        redo: () => { const p = redoStack.pop(); if (p) { undoStack.push(snap()); restore(p); } },
        clear: () => { chart.removeOverlay({ groupId: "draw" }); save(); },
        // Lớp kịch bản: đường ngang đứt nét (vào, SL, TP), khoá không cho kéo, nhóm riêng "scenario" tách khỏi công cụ vẽ
        scenario: () => { const last = bars[bars.length - 1]!.close; chart.removeOverlay({ groupId: "scenario" }); [["entry", last], ["sl", last * 0.99], ["tp", last * 1.02]].forEach(([k, v]) => chart.createOverlay({ name: "horizontalStraightLine", groupId: "scenario", lock: true, points: [{ value: v as number }], extendData: k, styles: { line: { style: "dashed", dashedValue: [6, 4], color: k === "sl" ? "#EB4763" : k === "tp" ? "#35BF63" : "#FFFFFF" } } } as never)); },
      };
      // --- so chỉ báo MẶC ĐỊNH của KLineChart với expected.json (chỉ có ý nghĩa với 300 nến thật) ---
      const report: Record<string, unknown> = {};
      // chỉ báo mặc định của thư viện, tính trên cùng dữ liệu (đọc kết quả bằng chart.getIndicators({name}).result)
      if (n === 300) for (const [name, calcParams] of [["EMA", [20]], ["MA", [20]], ["RSI", [14]], ["MACD", [12, 26, 9]], ["BOLL", [20, 2]]] as const) chart.createIndicator({ name, calcParams: [...calcParams] } as never, false);
      window.__spike = { lib, n, ready: true, bars: bars.length, report, chart, K, refExpected: ref, maxDiff, scrollBy: (d: number) => chart.scrollByDistance(d, 0), zoom: (s: number) => chart.zoomAtCoordinate(s, { x: 400, y: 200 }, 0), overlays: () => chart.getOverlays().length, drawings: () => chart.getOverlays({ groupId: "draw" }).length, scenarioCount: () => chart.getOverlays({ groupId: "scenario" }).length, supported: { indicators: K.getSupportedIndicators(), overlays: K.getSupportedOverlays() } };
      setMsg("ok");
      dispose = () => K.dispose(chart);
    })().catch((e) => { setMsg("lỗi: " + String(e)); window.__spike = { error: String(e) }; });
    return () => dispose();
  }, [lib, n]);
  return (
    <main className="flex h-dvh flex-col bg-bg text-fg">
      <header className="flex flex-wrap items-center gap-2 border-b border-line p-2 text-xs">
        <b>Spike {lib.toUpperCase()}</b> <span>{n} nến</span> <span data-testid="msg">{msg}</span>
        {lib === "klc" && <>{DRAW_TOOLS.map(([k, l]) => <button key={k} className="rounded-sm border border-line px-2 py-1" onClick={() => api.current?.tool(k)}>{l}</button>)}
          <button className="rounded-sm border border-line px-2 py-1" onClick={() => api.current?.undo()}>Hoàn tác</button><button className="rounded-sm border border-line px-2 py-1" onClick={() => api.current?.redo()}>Làm lại</button>
          <button className="rounded-sm border border-line px-2 py-1" onClick={() => api.current?.scenario()}>Kịch bản</button><button className="rounded-sm border border-line px-2 py-1" onClick={() => api.current?.clear()}>Xoá</button></>}
      </header>
      <div ref={box} className="min-h-0 flex-1" data-testid="chart" />
    </main>
  );
}
