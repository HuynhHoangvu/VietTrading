"use client";
import { useQueries } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Badge, SourceBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FlashPrice } from "@/components/ui/flash-price";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, unwrap } from "@/lib/api/client";
import { qk, useInstruments } from "@/lib/api/hooks";
import { hasRealVolume, tickerStats, type Instrument } from "@/lib/market/ticker";
import { ReconnectNote } from "@/components/ui/price-dot";
import { useQuotes, type DataState } from "@/lib/feed/hooks";
import { useFavorites } from "@/lib/favorites";
import { fmtDate, fmtPrice } from "@/lib/format";
import { dec } from "@/lib/money";
import { cn } from "@/lib/utils";
import { compactUsd, inTab, matchesSearch, paginate, sortRows, TABS, turnover24h, type Sort, type SortKey, type Tab } from "./filter";
import { SentimentBlock } from "./sentiment";
import { daysToExpiry, mergeStats, stats24h, tenorTag, type Stats24h } from "./stats";
import { Change, FavStar, MoodBar, Sparkline } from "./widgets";
import { tr } from "@/i18n/runtime";

type Chip = "gainers" | "losers" | null;
interface Row { i: Instrument; last: string | null; state: DataState; st: Stats24h | null; turnover: string | null; loading: boolean }

export function Markets() {
  const ins = useInstruments(30_000), favs = useFavorites();
  const [tab, setTab] = useState<Tab>("all"), [chip, setChip] = useState<Chip>(null), [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>({ key: "none", dir: "desc" }), [page, setPage] = useState(1);
  const all = useMemo(() => (ins.data ?? []) as Instrument[], [ins.data]);
  const filtered = useMemo(() => all.filter((i) => inTab(i, tab, favs) && matchesSearch(i, search)), [all, tab, favs, search]);
  // Sắp xếp theo giá/24h/doanh số hoặc lọc Top cần số liệu của mọi dòng; mặc định chỉ tải số liệu của trang đang xem.
  const hasTicker = all.length > 0 && all.every((i) => tickerStats(i)), needAll = (sort.key !== "none" && sort.key !== "name" || chip !== null) && !hasTicker;
  const pageSlice = paginate(filtered, page);
  const wanted = useMemo(() => new Set((needAll ? filtered : pageSlice.items).map((i) => i.symbol)), [needAll, filtered, pageSlice.items]);
  const sparks = useQueries({ queries: all.map((i) => ({ queryKey: qk.spark(i.symbol), enabled: wanted.has(i.symbol) || pageSlice.items.includes(i), queryFn: () => unwrap(api.GET("/candles", { params: { query: { symbol: i.symbol, timeframe: "1h", limit: 24 } } })), staleTime: 60_000, retry: 3, retryDelay: (n: number) => 1500 * (n + 1) })) });
  const sparkOf = useMemo(() => new Map(all.map((i, k) => [i.symbol, sparks[k]!])), [all, sparks]);

  // Giá trực tiếp chỉ đăng ký cho các dòng đang hiện (tối đa PAGE_SIZE) để không mở 100+ kênh một lúc.
  const liveSymbols = useMemo(() => pageSlice.items.map((i) => i.symbol), [pageSlice.items]);
  const { quotes, stateOf, status } = useQuotes(liveSymbols);

  const build = (i: Instrument): Row => {
    const sp = sparkOf.get(i.symbol), ts = tickerStats(i), last = quotes[i.symbol]?.last ?? ts?.last ?? sp?.data?.[sp.data.length - 1]?.close ?? null;
    const state = stateOf(i.symbol), st = mergeStats(stats24h(sp?.data, last), ts);
    return { i, last, state: quotes[i.symbol] || !ts ? state : ts.stale ? "stale" : "live", st, turnover: hasRealVolume(i) ? ts?.turnover ?? turnover24h(sp?.data, i.contract_size) : null, loading: !!sp && sp.isFetching && !sp.data && !ts };
  };
  const ordered = useMemo(() => {
    const rows = (needAll ? filtered : pageSlice.items).map(build);
    const sr = rows.map((r) => ({ ...r, price: r.last, changePct: r.st?.changePct ?? null }));
    if (chip) return sortRows(sr.filter((r) => r.changePct), { key: "change", dir: chip === "gainers" ? "desc" : "asc" }).slice(0, 5);
    return needAll ? paginate(sortRows(sr, sort), page).items : sortRows(sr, sort);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needAll, filtered, pageSlice.items, chip, sort, page, quotes, sparks]);
  const pages = chip ? 1 : needAll ? paginate(filtered, page).pages : pageSlice.pages;
  const cur = chip ? 1 : Math.min(page, pages);
  const multi = useMemo(() => { const c = new Map<string, number>(); for (const i of filtered) c.set(i.underlying ?? i.symbol, (c.get(i.underlying ?? i.symbol) ?? 0) + 1); return c; }, [filtered]);
  useEffect(() => { setPage(1); }, [tab, search, sort, chip]);

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? (s.dir === "desc" ? { key, dir: "asc" } : { key: "none", dir: "desc" }) : { key, dir: "desc" }));
  const th = (key: SortKey, label: string, cls = "text-right") => (
    <th scope="col" className={cn("font-medium", cls)} aria-sort={sort.key === key ? (sort.dir === "desc" ? "descending" : "ascending") : "none"}>
      <button onClick={() => toggleSort(key)} className="inline-flex min-h-8 items-center gap-0.5 hover:text-fg">{label}{sort.key === key && (sort.dir === "desc" ? <ArrowDown className="size-3" aria-hidden /> : <ArrowUp className="size-3" aria-hidden />)}</button>
    </th>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-3 p-3 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{tr("ui.market.markets.thiTruong")}</h1>
      </div>
      {/* Chỉ số Sợ hãi và Tham lam là của CẢ thị trường crypto (một số mỗi ngày): chỉ hiện ở tab có crypto; tâm lý từng mã nằm ở cột tr("ui.market.markets.tamLy1h"). */}
      {(tab === "all" || tab === "crypto" || tab === "altcoin") && <SentimentBlock />}
      <ReconnectNote offline={status === "retrying"} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList aria-label={tr("ui.market.markets.nhomHopDong")}>{TABS.map(([v, l]) => <TabsTrigger key={v} value={v} aria-controls={undefined}>{tr(l)}</TabsTrigger>)}</TabsList>
      </Tabs>
      <div className="flex flex-wrap items-center gap-2">
        <div role="search" className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <label htmlFor="mk-search" className="sr-only">{tr("ui.market.markets.timTheoMa")}</label>
          <Input id="mk-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("ui.market.markets.timTheoMaVi")} className="pl-8" autoComplete="off" />
        </div>
        <div className="flex gap-2" role="group" aria-label={tr("ui.market.markets.locNhanh")}>
          {([["gainers", tr("ui.market.markets.topTang")], ["losers", tr("ui.market.markets.topGiam")]] as const).map(([v, l]) => (
            <Button key={v} size="sm" variant={chip === v ? "primary" : "outline"} aria-pressed={chip === v} onClick={() => setChip(chip === v ? null : v)}>{l}</Button>
          ))}
        </div>
        {!ins.isPending && <p className="ml-auto text-xs text-muted" aria-live="polite">{tr("ui.market.markets.hopDong", { length: filtered.length })}</p>}
      </div>
      {ins.isPending ? <LoadingState rows={6} className="h-14" />
        : ins.isError ? <ErrorState error={ins.error} onRetry={() => void ins.refetch()} />
        : filtered.length === 0 ? <EmptyState title={tab === "fav" && !search ? tr("ui.market.markets.chuaCoMaYeu") : tr("ui.market.markets.khongCoHopDong")} hint={tab === "fav" && !search ? tr("ui.market.markets.bamNgoiSaoO") : search ? tr("ui.market.markets.khongCoMaNao", { search }) : undefined} />
        : <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[64rem] text-sm">
              <caption className="sr-only">{tr("ui.market.markets.bangGiaHopDong")}</caption>
              <thead><tr className="border-b border-line text-left text-xs text-muted">
                <th className="w-10" scope="col"><span className="sr-only">{tr("ui.market.markets.yeuThich")}</span></th>{th("name", tr("ui.market.markets.hopDong2"), "py-2 text-left")}<th scope="col" className="font-medium">{tr("ui.market.markets.kyHan")}</th>{th("price", tr("ui.market.markets.gia"))}{th("change", "24h")}{th("turnover", tr("ui.market.markets.doanhSo24h"))}
                <th scope="col" className="pl-4 font-medium">{tr("ui.market.markets.duong24h")}</th><th scope="col" className="font-medium" title={tr("ui.market.markets.moodHelp")}>{tr("ui.market.markets.tamLy1h")}</th><th scope="col" className="font-medium">{tr("ui.market.markets.nguon")}</th><th scope="col" className="text-right font-medium">{tr("ui.market.markets.thaoTac")}</th>
              </tr></thead>
              <tbody>
                {ordered.map((r, k) => {
                  const u = r.i.underlying ?? r.i.symbol, head = !chip && sort.key === "none" && (multi.get(u) ?? 0) > 1 && (k === 0 || (ordered[k - 1]!.i.underlying ?? ordered[k - 1]!.i.symbol) !== u);
                  return <Fragment key={r.i.symbol}>
                    {head && <tr className="bg-bg-alt"><th scope="rowgroup" colSpan={10} className="px-3 py-1.5 text-left text-xs font-semibold">{r.i.name.replace(/\s*kỳ hạn.*$/i, "")} <span className="font-normal text-muted">· {u}</span></th></tr>}
                    <TableRow r={r} fav={favs.includes(r.i.symbol)} />
                  </Fragment>;
                })}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line rounded-lg border border-line md:hidden">{ordered.map((r) => <li key={r.i.symbol}><Card r={r} fav={favs.includes(r.i.symbol)} /></li>)}</ul>
          {pages > 1 && (
            <nav aria-label={tr("ui.market.markets.phanTrang")} className="flex items-center justify-center gap-2">
              <Button size="sm" variant="outline" disabled={cur <= 1} onClick={() => setPage(cur - 1)} aria-label={tr("ui.market.markets.trangTruoc")}><ChevronLeft className="size-4" aria-hidden /></Button>
              <span className="text-sm tabular-nums" aria-live="polite">Trang {cur}/{pages}</span>
              <Button size="sm" variant="outline" disabled={cur >= pages} onClick={() => setPage(cur + 1)} aria-label="Trang sau"><ChevronRight className="size-4" aria-hidden /></Button>
            </nav>
          )}
        </>}
    </div>
  );
}

function Price({ r }: { r: Row }) {
  const dp = r.i.price_decimals ?? 2;
  return <span className={cn("tabular-nums font-semibold", r.state !== "live" && "text-muted")}>{r.last ? <FlashPrice value={r.last} disabled={r.state !== "live"}>{fmtPrice(r.last, dp)}</FlashPrice> : "—"}</span>;
}
function Tenor({ i }: { i: Instrument }) {
  if (i.kind === "perpetual" || !i.expiry_date) return <Badge>{tr("ui.market.markets.vinhCuu")}</Badge>;
  const d = daysToExpiry(i.expiry_date);
  return <span className="flex flex-col"><span className="font-medium">{tenorTag(i)}</span><span className="text-xs text-muted">{tr("ui.market.markets.daoHan", { p1: fmtDate(i.expiry_date) })}{d !== null && d >= 0 ? tr("ui.market.markets.conNgay", { d }) : ""}</span></span>;
}
function Actions({ i }: { i: Instrument }) {
  const halted = i.status !== "active";
  return (
    <span className="inline-flex gap-1">
      <Button asChild size="sm" variant="outline"><Link href={`/trade/${i.symbol}?tab=info`} aria-label={tr("ui.market.markets.chiTiet", { symbol: i.symbol })}>{tr("ui.market.markets.chiTiet2")}</Link></Button>
      <Button asChild size="sm"><Link href={`/trade/${i.symbol}`} aria-label={tr("ui.market.markets.giaoDich", { symbol: i.symbol })}>{halted ? "Xem" : tr("ui.market.markets.giaoDich2")}</Link></Button>
    </span>
  );
}
function TableRow({ r, fav }: { r: Row; fav: boolean }) {
  const { i, st } = r;
  return (
    <tr className="border-b border-line">
      <td><FavStar symbol={i.symbol} on={fav} /></td>
      <td className="py-2"><span className="font-medium">{i.symbol}</span><span className="block text-xs text-muted">{i.name}</span>{i.status !== "active" && <Badge tone="down" className="mt-0.5">{i.status === "delisted" ? tr("ui.trade.infoBar.daDaoHan") : tr("ui.market.markets.tamDung")}</Badge>}</td>
      <td><Tenor i={i} /></td>
      <td className="text-right"><Price r={r} /></td>
      <td className="text-right">{r.loading ? <span className="text-muted">…</span> : <Change pct={st?.changePct} />}</td>
      <td className="text-right tabular-nums">{compactUsd(r.turnover)}</td>
      <td className="pl-4">{st ? <Sparkline values={st.series} up={(dec(st.change)?.gte(0) ?? true)} label={tr("ui.market.markets.duongGia24Gio", { symbol: i.symbol })} /> : <span className="text-xs text-muted">{r.loading ? "…" : "—"}</span>}</td>
      <td>{st && r.last ? <MoodBar series={st.series} /> : <span className="text-xs text-muted">—</span>}</td>
      <td><SourceBadge source={i.price_source} simulated={i.is_simulated} /></td>
      <td className="py-1 text-right"><Actions i={i} /></td>
    </tr>
  );
}
function Card({ r, fav }: { r: Row; fav: boolean }) {
  const { i, st } = r;
  return (
    <div className="space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0"><p className="truncate text-sm font-semibold">{i.symbol}</p><Tenor i={i} /></div>
        <div className="flex items-center gap-1"><SourceBadge source={i.price_source} simulated={i.is_simulated} /><FavStar symbol={i.symbol} on={fav} /></div>
      </div>
      <div className="flex items-end justify-between gap-2">
        <div><p className="text-lg"><Price r={r} /></p><Change pct={st?.changePct} className="text-sm" /><p className="text-xs text-muted">{tr("ui.market.markets.doanhSo24h2", { p1: compactUsd(r.turnover) })}</p></div>
        {st ? <Sparkline values={st.series} up={(dec(st.change)?.gte(0) ?? true)} label={tr("ui.market.markets.duongGia24Gio", { symbol: i.symbol })} /> : null}
      </div>
      {st && <div title={tr("ui.market.markets.moodHelp")}><p className="mb-1 text-[11px] text-muted">{tr("ui.market.markets.tamLy1h")}</p><MoodBar series={st.series} /></div>}
      <div className="flex justify-end"><Actions i={i} /></div>
    </div>
  );
}
