"use client";
import Link from "next/link";
import { useMemo, useRef } from "react";
import { FlashPrice } from "@/components/ui/flash-price";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable, type Col } from "@/components/ui/data-table";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account";
import { useCancelOrder, useClosePosition, useInstruments, useOrders, usePositions } from "@/lib/api/hooks";
import { friendly } from "@/lib/api/problem";
import type { components } from "@/lib/api/schema";
import { useQuotes } from "@/lib/feed/hooks";
import { fmtDateTime, fmtMoney, fmtNumber, fmtQty } from "@/lib/format";
import { dec } from "@/lib/money";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { FundButton } from "@/features/account/fund-button";
import { SummaryCard, pnlClass, signed } from "@/features/account/summary-card";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

type Position = components["schemas"]["Position"];
type Order = components["schemas"]["Order"];
const SIDE = { buy: ["ui.trade.tables.side.buy", "text-up"], sell: ["ui.trade.tables.side.sell", "text-down"] } as const;
const SideTag = ({ side }: { side: "buy" | "sell" }) => <span className={cn("font-semibold", SIDE[side][1])}>{tr(SIDE[side][0])}</span>;
const REASON: Record<string, string> = { manual: "ui.trade.tables.reason.manual", sl: "ui.trade.tables.reason.sl", tp: "ui.trade.tables.reason.tp", stop_out: "ui.trade.tables.reason.stopOut" };
const ORDER_STATUS: Record<Order["status"], [string, "up" | "down" | "warn" | "neutral"]> = { pending: ["ui.trade.tables.status.pending", "warn"], filled: ["ui.trade.tables.status.filled", "up"], cancelled: ["ui.trade.tables.status.cancelled", "neutral"], rejected: ["ui.trade.tables.status.rejected", "down"], expired: ["ui.trade.tables.status.expired", "neutral"] };
const REJECT: Record<string, string> = { insufficient_margin: "ui.trade.tables.reject.insufficientMargin", invalid_qty: "ui.trade.tables.reject.invalidQty", price_unavailable: "ui.trade.tables.reject.priceUnavailable", invalid_price_tick: "ui.trade.tables.reject.invalidPriceTick", invalid_price_band: "ui.trade.tables.reject.invalidPriceBand", instrument_not_active: "ui.trade.tables.reject.instrumentNotActive", account_not_tradable: "ui.trade.tables.reject.accountNotTradable", invalid_sl_tp: "ui.trade.tables.reject.invalidSlTp" };
const symLink = (s: string) => <Link href={`/trade/${s}`} className="font-medium text-brand-text hover:underline">{s}</Link>;
const typeLabel = (t: Order["type"]) => (t === "limit" ? tr("ui.trade.tables.gioiHan") : t === "stop" ? "Stop" : tr("ui.trade.tables.thiTruong"));

/** P&L trực tiếp: (giá phía đóng - giá vào) * khối lượng * contract_size, Decimal. Mua đóng theo bid, bán đóng theo ask (như máy chủ). */
export function livePnl(p: Position, cs: string | undefined, q: { bid: string; ask: string } | undefined): { mark: string | null; pnl: string | null } {
  const px = dec(p.side === "buy" ? q?.bid : q?.ask), size = dec(cs);
  if (!px || !size) return { mark: p.mark_price ?? null, pnl: p.unrealized_pnl ?? null };
  const d = px.minus(p.entry_price).mul(p.qty).mul(size).mul(p.side === "buy" ? 1 : -1);
  return { mark: px.toString(), pnl: d.toFixed(2) };
}

/** Đóng vị thế: dùng chung cho bảng vị thế và nhãn đóng nhanh trên biểu đồ (khoá idempotency theo từng vị thế, báo kết quả bằng toast). */
export function usePositionCloser() {
  const { account } = useAccount(), toast = useToast(), close = useClosePosition(account?.id ?? 0), op = useRef(new Map<number, IdempotentOp>());
  const doClose = (p: Pick<Position, "id" | "symbol">) => {
    const o = op.current.get(p.id) ?? new IdempotentOp(); op.current.set(p.id, o);
    close.mutate({ id: p.id, key: o.keyFor({ close: p.id }) }, {
      onSuccess: () => { o.settle(); toast({ title: tr("ui.trade.tables.daDongViThe", { symbol: p.symbol }) }); },
      onError: (e) => { o.settle(e); toast({ title: tr("ui.trade.tables.chuaDongDuocVi"), description: friendly(e).message, tone: "error" }); },
    });
  };
  return { doClose, closingId: close.isPending ? close.variables?.id : undefined };
}

export function OpenPositionsTable({ compact = false, poll = false }: { compact?: boolean; poll?: boolean }) {
  const { account } = useAccount();
  const q = usePositions(account?.id, "open", poll), ins = useInstruments();
  const symbols = useMemo(() => [...new Set((q.data ?? []).map((p) => p.symbol))], [q.data]);
  const { quotes } = useQuotes(symbols);
  const { doClose, closingId } = usePositionCloser();
  const csOf = (s: string) => ins.data?.find((i) => i.symbol === s)?.contract_size, dpOf = (s: string) => ins.data?.find((i) => i.symbol === s)?.price_decimals ?? 2;
  const cols: Col<Position>[] = [
    { key: "sym", label: tr("ui.trade.tables.hopDong"), primary: true, render: (p) => <span className="flex items-center gap-2">{symLink(p.symbol)}<SideTag side={p.side} /></span> },
    { key: "qty", label: tr("ui.trade.tables.khoiLuong"), align: "right", render: (p) => fmtQty(p.qty) },
    { key: "entry", label: tr("ui.trade.tables.giaVao"), align: "right", render: (p) => fmtNumber(p.entry_price, dpOf(p.symbol)) },
    { key: "mark", label: tr("ui.trade.tables.giaDongTrucTiep"), align: "right", render: (p) => { const m = livePnl(p, csOf(p.symbol), quotes[p.symbol]).mark; return m ? <FlashPrice value={m}>{fmtNumber(m, dpOf(p.symbol))}</FlashPrice> : "—"; } },
    { key: "pnl", label: tr("ui.trade.tables.laiLoChuaChot"), align: "right", render: (p) => { const v = livePnl(p, csOf(p.symbol), quotes[p.symbol]).pnl; return <span className={cn("font-semibold", pnlClass(v))} data-testid={`pnl-${p.id}`}>{v ? <FlashPrice value={v}>{signed(v)}</FlashPrice> : "—"}</span>; } },
    { key: "sltp", label: "SL / TP", align: "right", render: (p) => <span className="whitespace-nowrap"><span className={cn(p.sl && "text-down")}>{fmtQty(p.sl)}</span> / <span className={cn(p.tp && "text-up")}>{fmtQty(p.tp)}</span></span> },
    ...(compact ? [] : [{ key: "margin", label: tr("ui.trade.tables.kyQuy"), align: "right" as const, render: (p: Position) => fmtMoney(p.margin_used) }]),
    { key: "act", label: "", align: "right", render: (p) => <Button size="sm" variant="outline" onClick={() => doClose(p)} loading={closingId === p.id} aria-label={tr("ui.trade.tables.dongViThe", { symbol: p.symbol, id: p.id })}>{tr("ui.trade.tables.dong")}</Button> },
  ];
  return <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.trade.tables.chuaCoViThe"), hint: tr("ui.trade.tables.datMotLenhMua") }} render={(d) => <DataTable cols={cols} rows={d} rowKey={(p) => p.id} caption={tr("ui.trade.tables.viTheDangMo")} />} />;
}

export function PendingOrdersTable() {
  const { account } = useAccount(), toast = useToast();
  const q = useOrders(account?.id, true), cancel = useCancelOrder(account?.id ?? 0), ops = useRef(new Map<number, IdempotentOp>());
  const go = (o: Order) => {
    const op = ops.current.get(o.id) ?? new IdempotentOp(); ops.current.set(o.id, op);
    cancel.mutate({ id: o.id, key: op.keyFor({ cancel: o.id }) }, {
      onSuccess: () => { op.settle(); toast({ title: tr("ui.trade.tables.daHuyLenhCho") }); },
      onError: (e) => { op.settle(e); toast({ title: tr("ui.trade.tables.chuaHuyDuocLenh"), description: friendly(e).message, tone: "error" }); },
    });
  };
  const cols: Col<Order>[] = [
    { key: "t", label: tr("ui.trade.tables.thoiGian"), render: (o) => fmtDateTime(o.created_at) }, { key: "s", label: tr("ui.trade.tables.hopDong"), primary: true, render: (o) => <span className="flex items-center gap-2">{symLink(o.symbol)}<SideTag side={o.side} /></span> },
    { key: "type", label: tr("ui.trade.tables.loai"), render: (o) => typeLabel(o.type) }, { key: "p", label: tr("ui.trade.tables.gia"), align: "right", render: (o) => fmtQty(o.price) }, { key: "q", label: tr("ui.trade.tables.khoiLuong"), align: "right", render: (o) => fmtQty(o.qty) },
    { key: "a", label: "", align: "right", render: (o) => <Button size="sm" variant="outline" onClick={() => go(o)} loading={cancel.isPending && cancel.variables?.id === o.id} aria-label={tr("ui.trade.tables.huyLenh", { id: o.id })}>{tr("ui.trade.tables.huy")}</Button> },
  ];
  return <QueryView q={q} rows={2} empty={{ when: (d) => !d.items.some((o) => o.status === "pending"), title: tr("ui.trade.tables.khongCoLenhCho"), hint: tr("ui.trade.tables.lenhGioiHanChua") }} render={(d) => <DataTable cols={cols} rows={d.items.filter((o) => o.status === "pending")} rowKey={(o) => o.id} caption={tr("ui.trade.tables.lenhChoKhop")} />} />;
}

export function OrderHistoryTable() {
  const { account } = useAccount();
  const q = useOrders(account?.id);
  const cols: Col<Order>[] = [
    { key: "t", label: tr("ui.trade.tables.thoiGian"), render: (o) => fmtDateTime(o.created_at) }, { key: "s", label: tr("ui.trade.tables.hopDong"), primary: true, render: (o) => <span className="flex items-center gap-2">{symLink(o.symbol)}<SideTag side={o.side} /></span> },
    { key: "type", label: tr("ui.trade.tables.loai"), render: (o) => typeLabel(o.type) }, { key: "p", label: tr("ui.trade.tables.gia"), align: "right", render: (o) => fmtQty(o.price) }, { key: "q", label: tr("ui.trade.tables.khoiLuong"), align: "right", render: (o) => fmtQty(o.qty) },
    { key: "st", label: tr("ui.trade.tables.trangThai"), render: (o) => { const [l, tone] = ORDER_STATUS[o.status]; return <span className="inline-flex flex-wrap items-center gap-1"><Badge tone={tone}>{tr(l)}</Badge>{o.reject_reason && <span className="text-xs text-muted">{REJECT[o.reject_reason] ? tr(REJECT[o.reject_reason]!) : o.reject_reason}</span>}</span>; } },
  ];
  return <QueryView q={q} rows={2} empty={{ when: (d) => d.items.length === 0, title: tr("ui.trade.tables.chuaCoLenhNao") }} render={(d) => <DataTable cols={cols} rows={d.items.filter((o) => o.status !== "pending")} rowKey={(o) => o.id} caption={tr("ui.trade.tables.lichSuLenh")} />} />;
}

export function PositionHistoryTable() {
  const { account } = useAccount();
  const q = usePositions(account?.id, "closed");
  const cols: Col<Position>[] = [
    { key: "t", label: tr("ui.trade.tables.dongLuc"), render: (p) => fmtDateTime(p.closed_at) }, { key: "s", label: tr("ui.trade.tables.hopDong"), primary: true, render: (p) => <span className="flex items-center gap-2">{symLink(p.symbol)}<SideTag side={p.side} /></span> },
    { key: "q", label: tr("ui.trade.tables.khoiLuong"), align: "right", render: (p) => fmtQty(p.qty) }, { key: "e", label: tr("ui.trade.tables.giaVao"), align: "right", render: (p) => fmtQty(p.entry_price) },
    { key: "r", label: tr("ui.trade.tables.lyDoDong"), render: (p) => <Badge tone={p.close_reason === "stop_out" ? "down" : p.close_reason === "tp" ? "up" : "neutral"}>{p.close_reason ? tr(REASON[p.close_reason] ?? "") : "—"}</Badge> },
    { key: "pnl", label: tr("ui.trade.tables.laiLoDaChot"), align: "right", render: (p) => <span className={cn("font-semibold", pnlClass(p.realized_pnl))}>{p.realized_pnl ? signed(p.realized_pnl) : "—"}</span> },
  ];
  return <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: tr("ui.trade.tables.chuaCoViThe2") }} render={(d) => <DataTable cols={cols} rows={d} rowKey={(p) => p.id} caption={tr("ui.trade.tables.lichSuViThe")} />} />;
}

export function AssetsPanel() {
  const { account } = useAccount();
  return <div className="space-y-3"><div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">{tr("ui.trade.tables.taiSanUsdTien", { id: account?.id })}</p><FundButton variant="outline" size="sm" /></div><SummaryCard poll compact /></div>;
}

export function BotTab() {
  return <Card className="text-center text-sm text-muted">{tr("ui.trade.tables.giaoDichBotSap")}</Card>;
}
