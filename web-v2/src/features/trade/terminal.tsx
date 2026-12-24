"use client";
import { getPrefs } from "@/lib/prefs";
import { Maximize2, Minimize2, Pin, PinOff, Star } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useIsMobile } from "@/lib/use-is-mobile";
import { ErrorState, ForbiddenState, LoadingState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccount } from "@/lib/account";
import { dec } from "@/lib/money";
import { apiBand, type Instrument as TInstrument } from "@/lib/market/ticker";
import { markOf, priceBand } from "@/lib/trading/ticket";
import { useInstruments, usePositions, useTickerPoll } from "@/lib/api/hooks";
import { ApiError } from "@/lib/api/problem";
import { dataState, useQuotes, type DataState, type Quote } from "@/lib/feed/hooks";
import { MOCK_ENABLED } from "@/lib/config";
import { useLiveMarket, type LiveMarket } from "@/lib/live";
import { toggleFavorite, useFavorites } from "@/lib/favorites";
import { fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AnalysisDock, SuggestionBar, type ScenarioOverlay } from "@/features/analysis";
import type { Timeframe } from "@/lib/charts/candles";
import { ChartPanel } from "./chart/chart-panel";
import type { ChartOrderLink, DraftEdit, DraftOrder } from "./chart/draft-order-lines";
import { InfoBar } from "./info-bar";
import { MobileTerminal } from "./mobile/mobile-terminal";
import { OrderBook } from "./orderbook";
import { SpecPanel } from "./spec-panel";
import { AssetsPanel, BotTab, livePnl, OpenPositionsTable, OrderHistoryTable, PendingOrdersTable, PositionHistoryTable, usePositionCloser } from "./tables";
import { Ticket, type TicketFillEvent } from "./ticket";
import { tr } from "@/i18n/runtime";

/** Khung màn giao dịch theo "Pixel spec" (docs/DAC_TA_TERMINAL_DEMO.md): cột trái 62%, sổ lệnh 18%, phiếu lệnh 20%; hàng trên 46%, hàng dưới 50%,
 *  thanh yêu thích 28px; ô cách nhau 3px trên nền đường kẻ. Dưới 1024px xếp dọc, có thanh chuyển nhanh. */
const PANEL = "min-h-0 min-w-0 overflow-hidden bg-bg";
const BOTTOM: [string, string, ReactNode][] = [
  ["pending", "ui.trade.terminal.bottom.pending", <PendingOrdersTable key="p" />], ["orders", "ui.trade.terminal.bottom.orders", <OrderHistoryTable key="o" />],
  ["open", "ui.trade.terminal.bottom.open", <OpenPositionsTable key="v" compact poll />], ["closed", "ui.trade.terminal.bottom.closed", <PositionHistoryTable key="c" />],
  ["assets", "ui.trade.terminal.bottom.assets", <AssetsPanel key="a" />], ["bot", "ui.trade.terminal.bottom.bot", <BotTab key="b" />],
];
const JUMP: [string, string][] = [["t-info", "ui.trade.terminal.jump.info"], ["t-chart", "ui.trade.terminal.jump.chart"], ["t-ticket", "ui.trade.terminal.jump.ticket"], ["t-book", "ui.trade.terminal.jump.book"], ["t-bottom", "ui.trade.terminal.jump.bottom"]];

const SPLIT_KEY = "terminal.chartRatio", SPLIT_MIN = 0.25, SPLIT_MAX = 2.5, DEF_CHART = 563 / 1171, DEF_BOTTOM = 608 / 1171, FIXED_ROWS = 79; // 42 (thông tin) + 28 (yêu thích) + 3 khe x 3px
/** Chiều cao hàng biểu đồ so với phần cao còn lại của khung (null = đúng tỷ lệ mặc định của spec; >0,48 là nới rộng, có thể vượt 1). Lưu trình duyệt. */
function useChartSplit() {
  const [ratio, setRatio] = useState<number | null>(null);
  useEffect(() => { const v = Number(localStorage.getItem(SPLIT_KEY)); if (v >= SPLIT_MIN && v <= SPLIT_MAX) setRatio(v); }, []);
  const set = useCallback((v: number | null) => {
    const r = v === null ? null : Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, v));
    setRatio(r);
    if (r === null) localStorage.removeItem(SPLIT_KEY); else localStorage.setItem(SPLIT_KEY, String(r));
  }, []);
  return [ratio, set] as const;
}

export function Terminal({ symbol }: { symbol: string }) {
  const { account } = useAccount();
  const mobile = useIsMobile();
  const ins = useInstruments(30_000);
  const all = useMemo(() => ins.data ?? [], [ins.data]);
  const i = all.find((x) => x.symbol === symbol);
  const siblings = useMemo(() => all.filter((x) => (x.underlying ?? x.symbol) === (i?.underlying ?? i?.symbol)), [all, i]);
  const { quotes, stateOf } = useQuotes([symbol]);
  // Chế độ thật: giá, sổ lệnh, khớp lệnh qua useLiveMarket (một WebSocket cho hợp đồng này). Chế độ dữ liệu giả: không có gateway nên dùng nguồn giả sẵn có.
  const live = useLiveMarket(MOCK_ENABLED ? null : symbol, { tick: true, book: true, trades: true });
  const liveQuote: Quote | undefined = live.tick ? { bid: live.tick.bid, ask: live.tick.ask, last: live.tick.last, ts: live.tick.ts, stale: !!live.tick.stale || live.stale } : undefined;
  // Gateway không phát mã này (vd BTC-USDT): lấy giá từ trường ticker của API, làm mới 3 giây.
  const poll = useTickerPoll(symbol, !MOCK_ENABLED && !liveQuote && !quotes[symbol]);
  const pt = poll.data, polled: Quote | undefined = pt?.price && pt.bid && pt.ask ? { bid: pt.bid, ask: pt.ask, last: pt.price, ts: pt.price_ts ?? Date.now(), stale: pt.price_stale === true } : undefined;
  const quote = liveQuote ?? quotes[symbol] ?? polled, state = liveQuote ? liveState(live) : quotes[symbol] ? stateOf(symbol) : polled ? dataState("open", polled, Date.now()) : stateOf(symbol);
  const [tf, setTf] = useState<Timeframe>(() => getPrefs().tf);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  /** Màn hẹp: ghim biểu đồ ở đầu trang để vừa cuộn xuống chỉnh giá ở phiếu lệnh vừa xem biểu đồ. */
  const [pinned, setPinned] = useState(false);
  const [full, setFull] = useState(false);
  const [ratio, setRatio] = useChartSplit();
  const gridRef = useRef<HTMLDivElement>(null), [wrap, setWrap] = useState<HTMLDivElement | null>(null); // callback ref: khung chỉ có sau khi tải xong danh sách hợp đồng
  const [avail, setAvail] = useState(0); // chiều cao khung chứa (px)
  useEffect(() => {
    if (!wrap) return;
    const ro = new ResizeObserver(() => setAvail(wrap.clientHeight)); ro.observe(wrap); setAvail(wrap.clientHeight);
    return () => ro.disconnect();
  }, [wrap]);
  // Nới biểu đồ thì bảng lệnh phía dưới GIỮ cỡ mặc định, khung dài hơn màn hình và cuộn xuống để xem (như OKX). Thu nhỏ biểu đồ thì bảng lệnh nhận phần dư.
  const rowsPx = avail > FIXED_ROWS ? avail - FIXED_ROWS : 0;
  const chartPx = ratio === null || !rowsPx ? null : Math.round(ratio * rowsPx), bottomPx = chartPx === null ? 0 : Math.round(Math.max(rowsPx - chartPx, DEF_BOTTOM * rowsPx));
  useEffect(() => {
    if (!full) return;
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [full]);
  /** Kéo thanh chia: ô biểu đồ chiếm từ mép trên hàng 2 đến vị trí con trỏ (trừ hàng thông tin 42px, thanh yêu thích 28px, 3 khe 3px). */
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const g = gridRef.current; if (!g || !(e.buttons & 1)) return;
    const r = g.getBoundingClientRect(), top = r.top + 45;
    if (rowsPx > 0) setRatio((e.clientY - top) / rowsPx);
  };
  const nudge = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === "ArrowUp" ? -0.03 : e.key === "ArrowDown" ? 0.03 : 0;
    if (d) { e.preventDefault(); setRatio((ratio ?? DEF_CHART) + d); } else if (e.key === "Home" || e.key === "Enter") setRatio(null);
  };
  const [overlay, setOverlay] = useState<ScenarioOverlay | null>(null);
  const [fill, setFill] = useState<TicketFillEvent | undefined>();
  // Cầu nối hai chiều giữa phiếu lệnh và biểu đồ: lệnh nháp lên biểu đồ, kéo đường nháp thì sửa ô trong phiếu.
  const [draft, setDraft] = useState<DraftOrder | null>(null);
  const [draftEdit, setDraftEdit] = useState<(DraftEdit & { n: number }) | undefined>();
  const pos = usePositions(account?.id, "open", true);
  const levels = useMemo(() => (pos.data ?? []).filter((p) => p.symbol === symbol).flatMap((p) => [
    { price: p.entry_price, kind: "entry" as const, side: p.side, qty: p.qty }, ...(p.sl ? [{ price: p.sl, kind: "sl" as const }] : []), ...(p.tp ? [{ price: p.tp, kind: "tp" as const }] : []),
  ]), [pos.data, symbol]);
  const { doClose, closingId } = usePositionCloser();
  const tags = useMemo(() => (pos.data ?? []).filter((p) => p.symbol === symbol).map((p) => ({ id: p.id, side: p.side, qty: p.qty, price: p.entry_price, pnl: livePnl(p, i?.contract_size, quote).pnl, closing: closingId === p.id })), [pos.data, symbol, i?.contract_size, quote, closingId]);
  const [picked, setPicked] = useState<{ v: string; n: number } | undefined>();
  const order = useMemo<ChartOrderLink | undefined>(() => {
    const tickSize = Number(i?.tick_size);
    if (!i || !(tickSize > 0)) return undefined;
    const band = apiBand(i as TInstrument) ?? priceBand(markOf(quote), dec(i.tick_size)), bid = Number(quote?.bid), ask = Number(quote?.ask);
    return {
      draft, onEdit: (e) => setDraftEdit((p) => ({ ...e, n: (p?.n ?? 0) + 1 })), onPlace: (f) => setFill((p) => ({ ...f, n: (p?.n ?? 0) + 1, from: "drawing" })),
      rules: { tick: tickSize, band: band ? { min: Number(band.min), max: Number(band.max) } : null, ...(bid > 0 ? { bid } : {}), ...(ask > 0 ? { ask } : {}) },
    };
  }, [i, quote, draft]);

  if (ins.isPending || mobile === null) return <div className="p-3"><LoadingState rows={4} /></div>;
  if (ins.isError) return <div className="p-3">{ins.error instanceof ApiError && ins.error.status === 403 ? <ForbiddenState /> : <ErrorState error={ins.error} onRetry={() => void ins.refetch()} />}</div>;
  if (!i) return <div className="p-3"><ErrorState title={tr("ui.trade.terminal.khongCoHopDong")} error={{ detail: tr("ui.trade.terminal.khongTimThayChon", { symbol }) }} /></div>;
  const dp = i.price_decimals ?? 2;

  if (mobile) return (
    <MobileTerminal key={i.symbol} i={i} all={all} quote={quote} state={state} live={MOCK_ENABLED ? undefined : live} tf={tf} onTf={setTf} levels={levels} tags={tags} onClosePos={(id) => doClose({ id, symbol })}
      overlay={overlay} onOverlay={setOverlay} order={order} picked={picked} onPick={(v) => setPicked((p) => ({ v, n: (p?.n ?? 0) + 1 }))}
      fill={fill} onFill={(f) => setFill((p) => ({ ...f, n: (p?.n ?? 0) + 1 }))} onDraft={setDraft} draftEdit={draftEdit} />
  );

  return (
    <div ref={setWrap} className="flex flex-col lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
      <nav aria-label={tr("ui.trade.terminal.chuyenNhanh")} className="sticky top-9 z-20 flex overflow-x-auto border-b border-line bg-bg lg:hidden [scrollbar-width:none]">
        {JUMP.map(([id, l]) => <a key={id} href={`#${id}`} className="min-h-11 shrink-0 px-3 py-3 text-xs font-medium text-muted hover:text-fg">{tr(l)}</a>)}
      </nav>
      <div ref={gridRef} data-terminal-grid style={chartPx === null ? undefined : { "--r1": `${chartPx}px`, "--r2": `${bottomPx}px`, "--grid-h": `${FIXED_ROWS + chartPx + bottomPx}px` } as React.CSSProperties} className={cn("flex flex-1 flex-col gap-[3px] bg-line lg:min-h-0 lg:grid lg:grid-cols-[minmax(0,1351fr)_minmax(0,392fr)_minmax(0,437fr)] lg:grid-rows-[42px_minmax(0,var(--r1,563fr))_minmax(0,var(--r2,608fr))_28px]", chartPx !== null && "lg:h-[var(--grid-h)] lg:flex-none")}>
        <section data-panel="info" id="t-info" className={cn(PANEL, "scroll-mt-24 max-lg:order-1 lg:col-span-2 lg:col-start-1 lg:row-start-1")}><InfoBar i={i} siblings={siblings} all={all} quote={quote} data={state} onAnalyze={() => setAnalysisOpen(true)} /></section>
        <section data-panel="chart" id="t-chart" aria-label={tr("ui.trade.terminal.bieuDo")} className={cn(PANEL, "relative scroll-mt-24 max-lg:order-2 h-[60dvh] min-h-[360px] lg:col-start-1 lg:row-start-2 lg:h-auto lg:min-h-0", pinned && "max-lg:sticky max-lg:top-20 max-lg:z-10 max-lg:!h-[48dvh] max-lg:!min-h-[300px]", full && "!fixed inset-0 z-40 !h-auto !min-h-0")}>
          <button type="button" aria-pressed={full} aria-label={full ? tr("ui.trade.terminal.thuNhoBieuDo") : tr("ui.trade.terminal.xemBieuDoToan")} title={full ? tr("ui.trade.terminal.thuNhoEsc") : tr("ui.trade.terminal.toanManHinh")} onClick={() => setFull((v) => !v)}
            className="absolute right-1 top-1 z-20 hidden size-7 items-center justify-center border border-line bg-bg text-muted hover:text-fg lg:inline-flex">
            {full ? <Minimize2 className="size-4" aria-hidden /> : <Maximize2 className="size-4" aria-hidden />}
          </button>
          <button type="button" aria-pressed={pinned} aria-label={pinned ? tr("ui.trade.terminal.boGhimBieuDo") : tr("ui.trade.terminal.ghimBieuDoDe")} onClick={() => setPinned((v) => !v)}
            className="absolute right-12 top-1 z-20 inline-flex min-h-9 items-center gap-1 border border-line bg-bg px-2 text-xs text-muted hover:text-fg lg:hidden">
            {pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />}{pinned ? tr("ui.trade.terminal.boGhim") : "Ghim"}
          </button>
          <Tabs defaultValue="chart" className="flex h-full min-h-0 flex-col">
            <TabsList aria-label={tr("ui.trade.terminal.bieuDoVaThong")} className="shrink-0"><TabsTrigger value="chart">{tr("ui.trade.terminal.bieuDo")}</TabsTrigger><TabsTrigger value="specs">{tr("ui.trade.terminal.thongTinHopDong")}</TabsTrigger></TabsList>
            <TabsContent value="chart" className="flex min-h-0 flex-1 flex-col pt-0">
              {!analysisOpen && <SuggestionBar symbol={symbol} timeframe={tf} grp={i.grp} onPick={() => setAnalysisOpen(true)} />}
              <div className="min-h-0 flex-1"><ChartPanel symbol={symbol} decimals={dp} tick={i.tick_size ?? "0.01"} levels={levels} tags={tags} onClosePos={(id) => doClose({ id, symbol })} tf={tf} onTf={setTf} scenario={overlay} order={order} /></div>
            </TabsContent>
            <TabsContent value="specs" className="min-h-0 flex-1 overflow-y-auto p-3"><SpecPanel i={i} /></TabsContent>
          </Tabs>
          <AnalysisDock symbol={symbol} timeframe={tf} tick={i.tick_size ?? "0.01"} lastPrice={quote?.last} priceStale={state !== "live"} hideLauncher
            open={analysisOpen} onOpenChange={setAnalysisOpen} onOverlay={setOverlay} onFill={(f) => setFill((p) => ({ ...f, n: (p?.n ?? 0) + 1 }))} />
        </section>
        <div role="separator" aria-orientation="horizontal" aria-label={tr("ui.trade.terminal.keoDeDoiChieu")} aria-valuemin={Math.round(SPLIT_MIN * 100)} aria-valuemax={Math.round(SPLIT_MAX * 100)} aria-valuenow={Math.round((ratio ?? DEF_CHART) * 100)} tabIndex={0}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={drag} onDoubleClick={() => setRatio(null)} onKeyDown={nudge}
          className="z-10 hidden h-[7px] translate-y-[5px] cursor-row-resize self-end touch-none hover:bg-brand/60 focus-visible:bg-brand/60 active:bg-brand/60 lg:col-span-2 lg:col-start-1 lg:row-start-2 lg:block" />
        <section data-panel="book" id="t-book" aria-label={tr("ui.trade.terminal.soLenh")} className={cn(PANEL, "scroll-mt-24 max-lg:order-4 h-[420px] lg:col-start-2 lg:row-start-2 lg:h-auto")}><OrderBook i={i} quote={quote} live={MOCK_ENABLED ? undefined : live} onPickPrice={(v) => setPicked((p) => ({ v, n: (p?.n ?? 0) + 1 }))} /></section>
        <section data-panel="ticket" id="t-ticket" aria-label={tr("ui.trade.terminal.phieuLenh")} className={cn(PANEL, "scroll-mt-24 max-lg:order-3 overflow-y-auto lg:col-start-3 lg:row-span-3 lg:row-start-1")}><Ticket i={i} quote={quote} data={state} pickedPrice={picked} scenarioFill={fill} onDraft={setDraft} draftEdit={draftEdit} /></section>
        <section data-panel="bottom" id="t-bottom" aria-label={tr("ui.trade.terminal.lenhVaViThe")} className={cn(PANEL, "scroll-mt-24 max-lg:order-5 h-[420px] lg:col-span-2 lg:col-start-1 lg:row-start-3 lg:h-auto")}>
          <Tabs defaultValue="open" className="flex h-full min-h-0 flex-col">
            <TabsList aria-label={tr("ui.trade.terminal.bangLenhVaVi")} className="shrink-0">{BOTTOM.map(([v, l]) => <TabsTrigger key={v} value={v}>{tr(l)}</TabsTrigger>)}</TabsList>
            {BOTTOM.map(([v, , el]) => <TabsContent key={v} value={v} className="min-h-0 flex-1 overflow-y-auto p-2 pt-2">{el}</TabsContent>)}
          </Tabs>
        </section>
        <Favorites current={symbol} quotes={quotes} />
      </div>
    </div>
  );
}

/** Thanh mã yêu thích ở chân màn hình (lưu localStorage). */
function Favorites({ current, quotes }: { current: string; quotes: Record<string, { last: string }> }) {
  const fav = useFavorites();
  return (
    <footer aria-label={tr("ui.trade.terminal.maYeuThich")} className={cn(PANEL, "max-lg:order-6 flex items-center gap-3 overflow-x-auto px-2 text-xs lg:col-span-3 lg:col-start-1 lg:row-start-4 [scrollbar-width:none]")}>
      <button onClick={() => toggleFavorite(current)} aria-pressed={fav.includes(current)} aria-label={fav.includes(current) ? tr("ui.trade.terminal.boKhoiYeuThich", { current }) : tr("ui.trade.terminal.themVaoYeuThich", { current })} className="inline-flex min-h-11 shrink-0 items-center gap-1 text-muted hover:text-fg lg:min-h-0">
        <Star className={cn("size-3.5", fav.includes(current) && "fill-warn text-warn")} aria-hidden />{tr("ui.trade.terminal.yeuThich")}
      </button>
      {fav.length === 0 ? <span className="shrink-0 text-muted">{tr("ui.trade.terminal.chuaCoMaYeu")}</span> : fav.map((s) => (
        <Link key={s} href={`/trade/${s}`} aria-current={s === current ? "page" : undefined} className={cn("inline-flex min-h-11 shrink-0 items-center gap-1 lg:min-h-0", s === current ? "text-brand-text" : "text-muted hover:text-fg")}>
          {s}{quotes[s] && <span className="tabular-nums">{fmtNumber(quotes[s]!.last, 2)}</span>}
        </Link>
      ))}
    </footer>
  );
}

/** Trạng thái dữ liệu từ useLiveMarket: mất kết nối, cũ, chậm hoặc trực tiếp. */
function liveState(l: LiveMarket): DataState {
  if (!l.connected) return "offline";
  if (l.stale) return "stale";
  return "live";
}
