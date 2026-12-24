"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FlashPrice } from "@/components/ui/flash-price";
import { Badge, PriceStatusBadge, SourceBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { mergeStats, stats24h, tenorTag } from "@/features/market/stats";
import { apiMark, hasRealVolume, tickerStats, type Instrument as TInstrument } from "@/lib/market/ticker";
import { Change } from "@/features/market/widgets";
import { useSpark } from "@/lib/api/hooks";
import type { components } from "@/lib/api/schema";
import { ReconnectNote } from "@/components/ui/price-dot";
import type { DataState, Quote } from "@/lib/feed/hooks";
import { fmtDate, fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { markOf } from "@/lib/trading/ticket";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];

/** Thời gian còn lại tới hết ngày đáo hạn (UTC): "7 ngày 02:11:05". Hàm thuần để test. */
export function countdown(expiry: string | null | undefined, now: number): string | null {
  if (!expiry) return null;
  const end = Date.parse(`${expiry}T23:59:59Z`); if (Number.isNaN(end)) return null;
  let s = Math.floor((end - now) / 1000); if (s < 0) return tr("ui.trade.infoBar.daDaoHan");
  const d = Math.floor(s / 86400); s %= 86400;
  const p = (n: number) => String(n).padStart(2, "0");
  return tr("ui.trade.infoBar.ngay", { d, p2: p(Math.floor(s / 3600)), p3: p(Math.floor((s % 3600) / 60)), p4: p(s % 60) });
}

function Item({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return <div className={cn("min-w-0", className)}><dt className="truncate text-[11px] text-muted">{label}</dt><dd className="truncate text-xs tabular-nums">{children}</dd></div>;
}

export function InfoBar({ i, siblings, all, quote, data, onAnalyze }: { i: Instrument; siblings: Instrument[]; all: Instrument[]; quote?: Quote; data: DataState; onAnalyze?: () => void }) {
  const router = useRouter(), dp = i.price_decimals ?? 2;
  const spark = useSpark(i.symbol), st = mergeStats(stats24h(spark.data, quote?.last), tickerStats(i as TInstrument));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const prev = useRef<string | null>(null), [dir, setDir] = useState<"up" | "down" | "flat">("flat");
  useEffect(() => { // màu giá theo hướng tick gần nhất
    const cur = quote?.last; if (!cur) return;
    const a = dec(cur), b = dec(prev.current); if (a && b && !a.eq(b)) setDir(a.gt(b) ? "up" : "down");
    prev.current = cur;
  }, [quote?.last]);
  useEffect(() => { prev.current = null; setDir("flat"); }, [i.symbol]);
  const mark = markOf(quote) ?? apiMark(i as TInstrument), cd = countdown(i.expiry_date, now);
  const unders = [...new Map(all.map((x) => [x.underlying ?? x.symbol, x])).values()];
  const go = (sym: string) => router.push(`/trade/${sym}`);
  const sel = "min-h-11 rounded-md border border-line bg-bg px-2 text-xs font-medium lg:min-h-7";
  return (
    <section aria-label={tr("ui.trade.infoBar.thongTinHopDong")} className="flex flex-col gap-2 p-2 lg:flex-row lg:items-center lg:gap-4 lg:overflow-hidden lg:px-3 lg:py-0">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="sel-under">{tr("ui.trade.infoBar.matHang")}</label>
        <select id="sel-under" className={sel} value={i.underlying ?? i.symbol} onChange={(e) => { const t = all.filter((x) => (x.underlying ?? x.symbol) === e.target.value); go((t.find((x) => x.status === "active") ?? t[0])!.symbol); }}>
          {unders.map((x) => <option key={x.underlying ?? x.symbol} value={x.underlying ?? x.symbol}>{x.underlying ?? x.symbol}</option>)}
        </select>
        <label className="sr-only" htmlFor="sel-tenor">{tr("ui.trade.infoBar.kyHan")}</label>
        <select id="sel-tenor" className={sel} value={i.symbol} onChange={(e) => go(e.target.value)}>
          {siblings.map((x) => <option key={x.symbol} value={x.symbol}>{tenorTag(x)}{x.expiry_date ? ` · ${fmtDate(x.expiry_date)}` : ""}{x.status !== "active" ? tr("ui.trade.infoBar.tamDung") : ""}</option>)}
        </select>
        <SourceBadge source={i.price_source} simulated={i.is_simulated} />
        <PriceStatusBadge status={quote?.status} stale={i.price_source === "yahoo" && data !== "live"} />
        <Badge>{i.kind === "perpetual" ? tr("ui.trade.infoBar.vinhCuu") : tr("ui.trade.infoBar.kyHan")}</Badge>
        {i.status !== "active" && <Badge tone="down">{tr("ui.trade.infoBar.tamDung2")}</Badge>}
      </div>
      <div className="flex shrink-0 items-baseline gap-2">
        <FlashPrice value={quote?.last} disabled={data !== "live"} data-testid="last-price" data-state={data === "live" ? "live" : "idle"} className={cn("text-xl font-semibold tabular-nums lg:text-lg", dir === "up" ? "text-up" : dir === "down" ? "text-down" : "text-fg", data !== "live" && "opacity-70")}>{quote ? fmtNumber(quote.last, dp) : "—"}</FlashPrice>
        <Change pct={st?.changePct} className="text-xs" />
        <ReconnectNote offline={data === "offline"} />
      </div>
      <dl className="grid min-w-0 flex-1 grid-cols-3 gap-x-4 gap-y-1 lg:flex lg:gap-x-6">
        <Item label={tr("ui.trade.infoBar.giaDanhDau")}>{mark ? fmtNumber(mark.toString(), dp) : "—"}</Item>
        <Item label={tr("ui.trade.infoBar.thap24h")}>{st ? fmtNumber(st.low, dp) : "—"}</Item>
        <Item label="Cao 24h">{st ? fmtNumber(st.high, dp) : "—"}</Item>
        <Item label={tr("ui.trade.infoBar.kl24hHd")}>{st && hasRealVolume(i) ? fmtNumber(st.volume, 2) : "—"}</Item>
        {i.expiry_date && <Item label={tr("ui.trade.infoBar.daoHan", { p1: fmtDate(i.expiry_date) })} className="col-span-2 lg:col-span-1">{cd}</Item>}
        {i.kind === "perpetual" && <Item label="Funding">{tr("ui.trade.infoBar.chuaCoDuLieu")}</Item>}
      </dl>
      <div className="shrink-0"><Button variant="outline" size="sm" onClick={onAnalyze} data-testid="open-analysis">{tr("ui.trade.infoBar.phanTich")}</Button></div>
    </section>
  );
}
