"use client";
import { ChartCandlestick, ChevronDown, ChevronUp, ClipboardList, Maximize2, Minimize2, PenLine, Pin, PinOff, Sparkles, Star } from "lucide-react";
import { useState, type ReactNode } from "react";
import { FlashPrice } from "@/components/ui/flash-price";
import { PriceStatusBadge, SourceBadge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnalysisDock, type ScenarioOverlay } from "@/features/analysis";
import { mergeStats, stats24h } from "@/features/market/stats";
import { Change } from "@/features/market/widgets";
import { useAccount } from "@/lib/account";
import { useOrders, usePositions, useSpark } from "@/lib/api/hooks";
import type { components } from "@/lib/api/schema";
import type { Timeframe } from "@/lib/charts/candles";
import type { DataState, Quote } from "@/lib/feed/hooks";
import { toggleFavorite, useFavorites } from "@/lib/favorites";
import { fmtDate, fmtNumber } from "@/lib/format";
import type { LiveMarket } from "@/lib/live";
import { hasRealVolume, tickerStats, type Instrument as TInstrument } from "@/lib/market/ticker";
import { cn } from "@/lib/utils";
import { ChartPanel } from "../chart/chart-panel";
import type { ChartOrderLink, DraftEdit, DraftOrder } from "../chart/draft-order-lines";
import type { Level } from "../chart/price-chart";
import type { PosTag } from "../chart/position-tags";
import { OrderBook } from "../orderbook";
import { SpecPanel } from "../spec-panel";
import { OrderHistoryTable, PendingOrdersTable, PositionHistoryTable } from "../tables";
import { Ticket, type TicketFillEvent } from "../ticket";
import { MobilePositions } from "./positions";
import { SymbolSheet } from "./symbol-sheet";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];

export interface MobileTerminalProps {
  i: Instrument; all: Instrument[]; quote?: Quote; state: DataState; live?: LiveMarket; tf: Timeframe; onTf: (t: Timeframe) => void;
  levels: Level[]; tags: PosTag[]; onClosePos: (id: number) => void; overlay: ScenarioOverlay | null; onOverlay: (o: ScenarioOverlay | null) => void; order?: ChartOrderLink;
  picked?: { v: string; n: number }; onPick: (v: string) => void; fill?: TicketFillEvent; onFill: (f: Omit<TicketFillEvent, "n">) => void;
  onDraft: (d: DraftOrder | null) => void; draftEdit?: DraftEdit & { n: number };
}

const miniH = (big: boolean) => (big ? "h-[55dvh] min-h-[320px]" : "h-[240px]");
const iconBtn = "inline-flex size-11 items-center justify-center rounded-md";

/** Màn giao dịch cho điện thoại: hai chế độ Đặt lệnh và Biểu đồ. Phiếu lệnh, sổ lệnh, biểu đồ dùng chung logic với bản máy tính. */
export function MobileTerminal(p: MobileTerminalProps) {
  const { i, quote, state } = p, dp = i.price_decimals ?? 2;
  const [view, setView] = useState<"order" | "chart">("order");
  const [sheet, setSheet] = useState(false), [mini, setMini] = useState(false), [pinned, setPinned] = useState(false), [big, setBig] = useState(false), [tools, setTools] = useState(false), [analysis, setAnalysis] = useState(false);
  const fav = useFavorites().includes(i.symbol);
  const { account } = useAccount();
  const open = usePositions(account?.id, "open", true), orders = useOrders(account?.id, true);
  const spark = useSpark(i.symbol), st = mergeStats(stats24h(spark.data, quote?.last), tickerStats(i as TInstrument));
  const nOpen = open.data?.length ?? 0, nPending = orders.data?.items.filter((o) => o.status === "pending").length ?? 0;

  const chart = (cls: string) => (
    <div className={cls}><ChartPanel symbol={i.symbol} decimals={dp} tick={i.tick_size ?? "0.01"} levels={p.levels} tags={p.tags} onClosePos={p.onClosePos} tf={p.tf} onTf={p.onTf} scenario={p.overlay} order={p.order} hideTools={!tools} /></div>
  );
  const stat = (label: string, v: ReactNode) => <div className="flex justify-between gap-2"><dt className="text-muted">{label}</dt><dd className="truncate tabular-nums">{v}</dd></div>;

  return (
    <div data-testid="mobile-terminal" className="bg-bg">
      <div className="sticky top-[var(--bar-h)] z-20 flex items-center justify-between gap-1 border-b border-line bg-bg px-2">
        <button type="button" onClick={() => setSheet(true)} aria-haspopup="dialog" aria-label={tr("ui.trade.mobile.mobileTerminal.doiHopDongDang", { symbol: i.symbol })} className="flex min-h-12 min-w-0 items-center gap-1">
          <span className="truncate text-lg font-bold">{i.symbol}</span><ChevronDown className="size-4 shrink-0" aria-hidden />
          <Change pct={st?.changePct} className="shrink-0 text-xs max-[379px]:hidden" />
        </button>
        <div className="flex shrink-0 items-center">
          <button type="button" className={iconBtn} aria-pressed={fav} aria-label={fav ? tr("ui.trade.mobile.mobileTerminal.boYeuThich") : tr("ui.trade.mobile.mobileTerminal.themYeuThich")} onClick={() => toggleFavorite(i.symbol)}><Star className={cn("size-5", fav && "fill-warn text-warn")} aria-hidden /></button>
          <div role="radiogroup" aria-label={tr("ui.trade.mobile.mobileTerminal.cheDoXem")} className="flex rounded-md bg-bg-alt p-0.5">
            {([["order", tr("ui.trade.mobile.mobileTerminal.datLenh"), ClipboardList], ["chart", tr("ui.trade.mobile.mobileTerminal.bieuDo"), ChartCandlestick]] as const).map(([v, l, I]) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} aria-label={l} title={l} onClick={() => setView(v)} className={cn("inline-flex h-10 w-11 items-center justify-center rounded-sm", view === v ? "bg-bg text-brand-text shadow-sm" : "text-muted")}><I className="size-5" aria-hidden /></button>
            ))}
          </div>
        </div>
      </div>

      {view === "order" ? (
        <>
          <div className="grid grid-cols-[minmax(0,58fr)_minmax(0,42fr)] items-start border-b border-line">
            <Ticket compact i={i} quote={quote} data={state} pickedPrice={p.picked} scenarioFill={p.fill} onDraft={p.onDraft} draftEdit={p.draftEdit} />
            <div className="min-w-0 py-1 pr-1"><OrderBook compact i={i} quote={quote} live={p.live} onPickPrice={p.onPick} /></div>
          </div>
          <Tabs defaultValue="open">
            <TabsList aria-label={tr("ui.trade.mobile.mobileTerminal.viTheVaLenh")}>
              <TabsTrigger value="open">{tr("ui.trade.mobile.mobileTerminal.viThe", { nOpen })}</TabsTrigger><TabsTrigger value="pending">{tr("ui.trade.mobile.mobileTerminal.lenhCho", { nPending })}</TabsTrigger>
              <TabsTrigger value="orders">{tr("ui.trade.mobile.mobileTerminal.lichSuLenh")}</TabsTrigger><TabsTrigger value="closed">{tr("ui.trade.mobile.mobileTerminal.daDong")}</TabsTrigger>
            </TabsList>
            <TabsContent value="open" className="pt-0"><MobilePositions /></TabsContent>
            <TabsContent value="pending" className="p-2"><PendingOrdersTable /></TabsContent>
            <TabsContent value="orders" className="p-2"><OrderHistoryTable /></TabsContent>
            <TabsContent value="closed" className="p-2"><PositionHistoryTable /></TabsContent>
          </Tabs>
          {/* Biểu đồ nhỏ: mở/đóng, phóng to/thu nhỏ, ghim cố định phía trên thanh đáy để vừa xem vừa đặt lệnh. Khối đệm giữ chỗ khi ghim. */}
          {mini && pinned && <div aria-hidden className={miniH(big)} />}
          <div data-testid="mini-chart" data-pinned={pinned} className={cn("border-t border-line bg-bg", mini && pinned && "fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 shadow-[0_-4px_12px_rgb(0_0_0/0.25)]")}>
            <div className="flex items-center justify-between pr-1">
              <button type="button" aria-expanded={mini} onClick={() => setMini((v) => !v)} className="flex min-h-12 flex-1 items-center justify-between px-3 text-sm font-medium">
                {tr("ui.trade.mobile.mobileTerminal.bieuDo2", { symbol: i.symbol })}{mini ? <ChevronDown className="size-4" aria-hidden /> : <ChevronUp className="size-4" aria-hidden />}
              </button>
              {mini && <>
                <button type="button" aria-pressed={big} aria-label={big ? tr("ui.trade.mobile.mobileTerminal.thuNhoBieuDo") : tr("ui.trade.mobile.mobileTerminal.phongToBieuDo")} onClick={() => setBig((v) => !v)} className={iconBtn}>{big ? <Minimize2 className="size-5" aria-hidden /> : <Maximize2 className="size-5" aria-hidden />}</button>
                <button type="button" aria-pressed={pinned} aria-label={pinned ? tr("ui.trade.mobile.mobileTerminal.boGhimBieuDo") : tr("ui.trade.mobile.mobileTerminal.ghimBieuDo")} onClick={() => setPinned((v) => !v)} className={cn(iconBtn, pinned && "bg-brand-soft text-brand-text")}>{pinned ? <PinOff className="size-5" aria-hidden /> : <Pin className="size-5" aria-hidden />}</button>
              </>}
            </div>
            {mini && chart(miniH(big))}
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 p-3">
            <div className="min-w-0">
              <FlashPrice value={quote?.last} disabled={state !== "live"} data-testid="last-price" className={cn("block truncate text-3xl font-semibold tabular-nums", state !== "live" && "opacity-70")}>{quote ? fmtNumber(quote.last, dp) : "—"}</FlashPrice>
              <div className="mt-1 flex flex-wrap items-center gap-2"><Change pct={st?.changePct} className="text-sm" /><SourceBadge source={i.price_source} simulated={i.is_simulated} /><PriceStatusBadge status={quote?.status} stale={i.price_source === "yahoo" && state !== "live"} /></div>
              {state !== "live" && <p className="mt-1 text-xs text-ref">{state === "offline" ? tr("ui.trade.mobile.mobileTerminal.matKetNoiGia") : tr("ui.trade.mobile.mobileTerminal.giaChuaCapNhat")}</p>}
            </div>
            <dl className="space-y-0.5 text-xs">
              {stat("Cao 24h", st ? fmtNumber(st.high, dp) : "—")}
              {stat(tr("ui.trade.mobile.mobileTerminal.thap24h"), st ? fmtNumber(st.low, dp) : "—")}
              {stat(tr("ui.trade.mobile.mobileTerminal.kl24hHd"), st && hasRealVolume(i) ? fmtNumber(st.volume, 2) : "—")}
              {i.expiry_date && stat(tr("ui.trade.mobile.mobileTerminal.daoHan"), fmtDate(i.expiry_date))}
            </dl>
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-2 py-1">
            <button type="button" aria-pressed={tools} onClick={() => setTools((v) => !v)} className={cn("inline-flex min-h-11 items-center gap-1 rounded-md px-3 text-sm", tools ? "bg-brand-soft text-brand-text" : "text-muted")}><PenLine className="size-4" aria-hidden />{tr("ui.trade.mobile.mobileTerminal.ve")}</button>
            <button type="button" data-testid="open-analysis" onClick={() => setAnalysis(true)} className="inline-flex min-h-11 items-center gap-1 rounded-md px-3 text-sm text-muted"><Sparkles className="size-4" aria-hidden />{tr("ui.trade.mobile.mobileTerminal.phanTich")}</button>
          </div>
          {chart("h-[52dvh] min-h-[340px]")}
          <details className="border-t border-line px-3"><summary className="min-h-11 cursor-pointer content-center text-sm font-medium">{tr("ui.trade.mobile.mobileTerminal.thongTinHopDong")}</summary><div className="pb-3"><SpecPanel i={i} /></div></details>
          <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 border-t border-line bg-bg p-2 pt-3">
            <button type="button" onClick={() => { setView("order"); window.scrollTo({ top: 0 }); }} className="min-h-12 w-full rounded-full bg-brand text-base font-semibold text-on-brand">{tr("ui.trade.mobile.mobileTerminal.giaoDich")}</button>
          </div>
        </>
      )}

      <AnalysisDock symbol={i.symbol} timeframe={p.tf} tick={i.tick_size ?? "0.01"} lastPrice={quote?.last} priceStale={state !== "live"} hideLauncher
        open={analysis} onOpenChange={setAnalysis} onOverlay={p.onOverlay} onFill={(f) => { p.onFill(f); setAnalysis(false); setView("order"); }} />
      <SymbolSheet open={sheet} onOpenChange={setSheet} all={p.all} current={i.symbol} />
    </div>
  );
}
