"use client";
import { AlignJustify, ArrowDownToLine, ArrowUpToLine, Minus, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { FlashPrice } from "@/components/ui/flash-price";
import { SourceBadge } from "@/components/ui/badge";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrderBook, useTrades } from "@/lib/api/hooks";
import type { components } from "@/lib/api/schema";
import { buyRatio, groupLevels, groupSteps, withTotals } from "@/lib/trading/book";
import { fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Quote } from "@/lib/feed/hooks";
import type { LiveMarket } from "@/lib/live";
import { markOf } from "@/lib/trading/ticket";

type Instrument = components["schemas"]["Instrument"];
type Mode = "both" | "asks" | "bids";
const MODES: [Mode, string, typeof AlignJustify][] = [["both", "Hiện cả hai phía", AlignJustify], ["asks", "Chỉ phía bán (đỏ)", ArrowUpToLine], ["bids", "Chỉ phía mua (xanh)", ArrowDownToLine]];

/** Sổ lệnh: giá bán đỏ ở trên, giá mua xanh ở dưới, dòng giữa là giá gần nhất và giá đánh dấu, thanh tỷ lệ mua/bán ở đáy. Làm mới 2 giây. */
/** `live`: dữ liệu WebSocket (useLiveMarket). Có sổ lệnh/khớp trực tiếp thì dùng, không thì rơi về REST (làm mới 2 giây). */
export function OrderBook({ i, quote, onPickPrice, live, compact = false }: { compact?: boolean; i: Instrument; quote?: Quote; onPickPrice?: (p: string) => void; live?: LiveMarket }) {
  if (compact) return <Book compact i={i} quote={quote} onPickPrice={onPickPrice} live={live} />;
  return (
    <Tabs defaultValue="book" className="flex h-full min-h-0 flex-col">
      <TabsList aria-label="Sổ lệnh và lịch sử giao dịch" className="shrink-0"><TabsTrigger value="book">Sổ lệnh</TabsTrigger><TabsTrigger value="trades">Lịch sử giao dịch</TabsTrigger></TabsList>
      <TabsContent value="book" className="min-h-0 flex-1 pt-0"><Book i={i} quote={quote} onPickPrice={onPickPrice} live={live} /></TabsContent>
      <TabsContent value="trades" className="min-h-0 flex-1 pt-0"><Tape i={i} live={live} /></TabsContent>
    </Tabs>
  );
}

function Book({ i, quote, onPickPrice, live, compact = false }: { compact?: boolean; i: Instrument; quote?: Quote; onPickPrice?: (p: string) => void; live?: LiveMarket }) {
  const rest = useOrderBook(i.symbol, 30, !live?.book);
  const lb = live?.book, liveData = useMemo(() => (lb ? { symbol: i.symbol, source: lb.source, simulated: lb.simulated, ts: lb.ts, stale: !!lb.stale || !!live?.stale, bids: lb.bids, asks: lb.asks } : undefined), [lb, live?.stale, i.symbol]);
  const q = { data: liveData ?? rest.data, isPending: !liveData && rest.isPending, isError: !liveData && rest.isError, error: rest.error, refetch: rest.refetch };
  const dp = i.price_decimals ?? 2, tick = i.tick_size;
  const steps = useMemo(() => groupSteps(tick), [tick]);
  const [mode, setMode] = useState<Mode>("both"), [si, setSi] = useState(0);
  const step = steps[Math.min(si, steps.length - 1)] ?? tick;
  const sdp = Math.max(0, (String(Number(i.qty_step ?? "0.01")).split(".")[1] ?? "").length);
  const view = useMemo(() => {
    const d = q.data; if (!d) return null;
    const asks = withTotals(groupLevels(d.asks, step, "ask")), bids = withTotals(groupLevels(d.bids, step, "bid"));
    return { asks, bids, ratio: buyRatio(d.bids, d.asks) };
  }, [q.data, step]);
  if (q.isPending) return <div className="p-2"><LoadingState rows={8} className="h-5" /></div>;
  if (q.isError || !q.data || !view) return <ErrorState error={q.error} title="Chưa có sổ lệnh" onRetry={() => void q.refetch()} />;
  const d = q.data, mark = markOf(quote), lastD = dec(quote?.last), up = !!lastD && !!mark && lastD.gte(mark);
  const row = (r: (typeof view.asks)[number], side: "ask" | "bid") => (
    <li key={side + r.price}>
      <button onClick={() => onPickPrice?.(r.price)} aria-label={`${side === "ask" ? "Giá bán" : "Giá mua"} ${r.price}, khối lượng ${r.size}`} className={cn("relative grid w-full items-center text-xs tabular-nums hover:bg-bg-alt", compact ? "min-h-7 grid-cols-2 px-1" : "min-h-5 grid-cols-3 px-2 text-[11px] leading-5")}>
        <span aria-hidden className={cn("absolute inset-y-0 right-0", side === "ask" ? "bg-book-down" : "bg-book-up")} style={{ width: `${r.depth * 100}%` }} />
        <span className={cn("relative text-left", side === "ask" ? "text-down" : "text-up")}>{fmtNumber(r.price, dp)}</span>
        <span className="relative text-right">{fmtNumber(r.size, sdp)}</span>
        {!compact && <span className="relative text-right">{fmtNumber(r.total, sdp)}</span>}
      </button>
    </li>
  );
  if (compact) return (
    <div className="flex flex-col text-xs" data-testid="book-compact">
      <div className="grid grid-cols-2 px-1 py-1 text-muted"><span>Giá</span><span className="text-right">Số (HĐ)</span></div>
      <ul aria-label="Giá bán">{[...view.asks.slice(0, 6)].reverse().map((r) => row(r, "ask"))}</ul>
      <div className="px-1 py-1.5" data-testid="book-mid">
        <FlashPrice value={quote?.last} disabled={!!d?.stale} className={cn("block text-base font-semibold tabular-nums", up ? "text-up" : "text-down")} aria-label="Giá gần nhất">{quote ? fmtNumber(quote.last, dp) : "—"}</FlashPrice>
        <div className="[&_span]:whitespace-normal"><SourceBadge source={d.source} simulated={d.simulated} /></div>
      </div>
      <ul aria-label="Giá mua">{view.bids.slice(0, 6).map((r) => row(r, "bid"))}</ul>
      {view.ratio !== null && <p className="flex justify-between px-1 pt-1 tabular-nums"><span className="text-up">Mua {view.ratio}%</span><span className="text-down">{100 - view.ratio}% Bán</span></p>}
    </div>
  );
  return (
    <div className="flex h-full min-h-0 flex-col text-xs">
      <div className="flex shrink-0 items-center justify-between gap-1 px-2 py-1">
        <div className="flex items-center" role="group" aria-label="Vị trí hiển thị">
          {MODES.map(([m, label, I]) => <button key={m} aria-pressed={mode === m} aria-label={label} title={label} onClick={() => setMode(m)} className={cn("inline-flex size-11 items-center justify-center rounded-sm lg:size-7", mode === m ? "text-fg" : "text-muted")}><I className="size-4" aria-hidden /></button>)}
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Bước gộp giá">
          <button aria-label="Giảm bước gộp giá" disabled={si <= 0} onClick={() => setSi(si - 1)} className="inline-flex size-11 items-center justify-center rounded-sm text-muted disabled:opacity-30 lg:size-7"><Minus className="size-3" aria-hidden /></button>
          <span className="min-w-10 text-center tabular-nums" aria-live="polite">{step}</span>
          <button aria-label="Tăng bước gộp giá" disabled={si >= steps.length - 1} onClick={() => setSi(si + 1)} className="inline-flex size-11 items-center justify-center rounded-sm text-muted disabled:opacity-30 lg:size-7"><Plus className="size-3" aria-hidden /></button>
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-3 px-2 pb-1 text-[11px] text-muted"><span>Giá (USD)</span><span className="text-right">Số (HĐ)</span><span className="text-right">Tổng (HĐ)</span></div>
      {mode !== "bids" && <ul className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden" aria-label="Giá bán">{[...view.asks.slice(0, 14)].reverse().map((r) => row(r, "ask"))}</ul>}
      <div className="shrink-0 border-y border-line px-2 py-1.5" data-testid="book-mid">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <FlashPrice value={quote?.last} disabled={!!d?.stale} className={cn("text-base font-semibold tabular-nums", up ? "text-up" : "text-down")} aria-label="Giá gần nhất">{quote ? fmtNumber(quote.last, dp) : "—"}</FlashPrice>
          <span className="text-[11px] text-muted" title="Giá đánh dấu (trung bình bid/ask)">ĐD {mark ? fmtNumber(mark.toString(), dp) : "—"}</span>
          <SourceBadge source={d.source} simulated={d.simulated} />
        </div>
      </div>
      {mode !== "asks" && <ul className="min-h-0 flex-1 overflow-hidden" aria-label="Giá mua">{view.bids.slice(0, 14).map((r) => row(r, "bid"))}</ul>}
      <div className="shrink-0 px-2 py-1.5" data-testid="book-ratio">
        {view.ratio === null ? <p className="text-[11px] text-muted">Chưa đủ dữ liệu tỉ lệ mua/bán</p> : (
          <div className="flex items-center gap-1 text-[11px] tabular-nums" role="img" aria-label={`Tỉ lệ mua ${view.ratio}%, bán ${100 - view.ratio}%`}>
            <span className="rounded-sm bg-book-up px-1 text-up">M {view.ratio}%</span>
            <div className="flex h-1.5 flex-1 overflow-hidden rounded-full"><span className="bg-up" style={{ width: `${view.ratio}%` }} /><span className="flex-1 bg-down" /></div>
            <span className="rounded-sm bg-book-down px-1 text-down">{100 - view.ratio}% B</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Tape({ i, live }: { i: Instrument; live?: LiveMarket }) {
  const rest = useTrades(i.symbol, !live?.trades.length);
  const liveData = useMemo(() => (live?.trades.length ? { symbol: i.symbol, source: (live.book?.source ?? (live.simulated ? "sim" : "okx")) as "okx" | "sim", simulated: !!live.simulated, items: live.trades.map((t) => ({ time: t.time, price: t.price, size: t.size, side: t.side })) } : undefined), [live?.trades, live?.book?.source, live?.simulated, i.symbol]);
  const q = { data: liveData ?? rest.data, isPending: !liveData && rest.isPending, isError: !liveData && rest.isError, error: rest.error, refetch: rest.refetch };
  const dp = i.price_decimals ?? 2, sdp = Math.max(0, (String(Number(i.qty_step ?? "0.01")).split(".")[1] ?? "").length);
  if (q.isPending) return <div className="p-2"><LoadingState rows={8} className="h-5" /></div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} title="Chưa có lịch sử khớp" onRetry={() => void q.refetch()} />;
  if (!q.data.items.length) return <p className="p-4 text-center text-sm text-muted">Chưa có giao dịch nào gần đây.</p>;
  return (
    <div className="flex h-full min-h-0 flex-col text-xs">
      <div className="flex shrink-0 items-center justify-between px-2 py-1"><span className="text-[11px] text-muted">Mới nhất trước</span><SourceBadge source={q.data.source} simulated={q.data.simulated} /></div>
      <div className="grid shrink-0 grid-cols-3 px-2 pb-1 text-[11px] text-muted"><span>Giá (USD)</span><span className="text-right">Số (HĐ)</span><span className="text-right">Thời gian</span></div>
      <ul className="min-h-0 flex-1 overflow-y-auto" aria-label="Các lần khớp gần nhất">
        {q.data.items.map((t, k) => (
          <li key={`${t.time}-${k}`} className="grid min-h-5 grid-cols-3 px-2 text-[11px] tabular-nums leading-5">
            {k === 0 ? <FlashPrice value={t.price} disabled={false} className={t.side === "buy" ? "text-up" : "text-down"}>{fmtNumber(t.price, dp)}</FlashPrice> : <span className={t.side === "buy" ? "text-up" : "text-down"}>{fmtNumber(t.price, dp)}</span>}
            <span className="text-right">{fmtNumber(t.size, sdp)}</span>
            <span className="text-right text-muted">{new Date(t.time).toLocaleTimeString("vi-VN", { hour12: false })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
