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
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { FundButton } from "@/features/account/fund-button";
import { SummaryCard, pnlClass, signed } from "@/features/account/summary-card";
import { cn } from "@/lib/utils";

type Position = components["schemas"]["Position"];
type Order = components["schemas"]["Order"];
const SIDE = { buy: ["Mua", "text-up"], sell: ["Bán", "text-down"] } as const;
const SideTag = ({ side }: { side: "buy" | "sell" }) => <span className={cn("font-semibold", SIDE[side][1])}>{SIDE[side][0]}</span>;
const REASON: Record<string, string> = { manual: "Đóng tay", sl: "Cắt lỗ (SL)", tp: "Chốt lời (TP)", stop_out: "Stop-out" };
const ORDER_STATUS: Record<Order["status"], [string, "up" | "down" | "warn" | "neutral"]> = { pending: ["Chờ khớp", "warn"], filled: ["Đã khớp", "up"], cancelled: ["Đã huỷ", "neutral"], rejected: ["Bị từ chối", "down"], expired: ["Hết hạn", "neutral"] };
const REJECT: Record<string, string> = { insufficient_margin: "Thiếu ký quỹ", invalid_qty: "Sai khối lượng", price_unavailable: "Giá cũ", invalid_price_tick: "Sai bước giá", invalid_price_band: "Giá ngoài dải", instrument_not_active: "Hợp đồng tạm dừng", account_not_tradable: "Tài khoản bị khoá", invalid_sl_tp: "SL/TP sai" };
const symLink = (s: string) => <Link href={`/trade/${s}`} className="font-medium text-brand-text hover:underline">{s}</Link>;
const typeLabel = (t: Order["type"]) => (t === "limit" ? "Giới hạn" : t === "stop" ? "Stop" : "Thị trường");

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
      onSuccess: () => { o.settle(); toast({ title: `Đã đóng vị thế ${p.symbol}` }); },
      onError: (e) => { o.settle(e); toast({ title: "Chưa đóng được vị thế", description: friendly(e).message, tone: "error" }); },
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
    { key: "sym", label: "Hợp đồng", primary: true, render: (p) => <span className="flex items-center gap-2">{symLink(p.symbol)}<SideTag side={p.side} /></span> },
    { key: "qty", label: "Khối lượng", align: "right", render: (p) => p.qty },
    { key: "entry", label: "Giá vào", align: "right", render: (p) => fmtNumber(p.entry_price, dpOf(p.symbol)) },
    { key: "mark", label: "Giá đóng (trực tiếp)", align: "right", render: (p) => { const m = livePnl(p, csOf(p.symbol), quotes[p.symbol]).mark; return m ? <FlashPrice value={m}>{fmtNumber(m, dpOf(p.symbol))}</FlashPrice> : "—"; } },
    { key: "pnl", label: "Lãi/lỗ chưa chốt", align: "right", render: (p) => { const v = livePnl(p, csOf(p.symbol), quotes[p.symbol]).pnl; return <span className={cn("font-semibold", pnlClass(v))} data-testid={`pnl-${p.id}`}>{v ? <FlashPrice value={v}>{signed(v)}</FlashPrice> : "—"}</span>; } },
    ...(compact ? [] : [{ key: "margin", label: "Ký quỹ", align: "right" as const, render: (p: Position) => fmtMoney(p.margin_used) }, { key: "sltp", label: "SL / TP", align: "right" as const, render: (p: Position) => `${p.sl ?? "—"} / ${p.tp ?? "—"}` }]),
    { key: "act", label: "", align: "right", render: (p) => <Button size="sm" variant="outline" onClick={() => doClose(p)} loading={closingId === p.id} aria-label={`Đóng vị thế ${p.symbol} #${p.id}`}>Đóng</Button> },
  ];
  return <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: "Chưa có vị thế mở", hint: "Đặt một lệnh Mua hoặc Bán ở terminal, vị thế sẽ hiện ở đây cùng lãi/lỗ trực tiếp." }} render={(d) => <DataTable cols={cols} rows={d} rowKey={(p) => p.id} caption="Vị thế đang mở" />} />;
}

export function PendingOrdersTable() {
  const { account } = useAccount(), toast = useToast();
  const q = useOrders(account?.id, true), cancel = useCancelOrder(account?.id ?? 0), ops = useRef(new Map<number, IdempotentOp>());
  const go = (o: Order) => {
    const op = ops.current.get(o.id) ?? new IdempotentOp(); ops.current.set(o.id, op);
    cancel.mutate({ id: o.id, key: op.keyFor({ cancel: o.id }) }, {
      onSuccess: () => { op.settle(); toast({ title: "Đã huỷ lệnh chờ" }); },
      onError: (e) => { op.settle(e); toast({ title: "Chưa huỷ được lệnh", description: friendly(e).message, tone: "error" }); },
    });
  };
  const cols: Col<Order>[] = [
    { key: "t", label: "Thời gian", render: (o) => fmtDateTime(o.created_at) }, { key: "s", label: "Hợp đồng", primary: true, render: (o) => <span className="flex items-center gap-2">{symLink(o.symbol)}<SideTag side={o.side} /></span> },
    { key: "type", label: "Loại", render: (o) => typeLabel(o.type) }, { key: "p", label: "Giá", align: "right", render: (o) => o.price ?? "—" }, { key: "q", label: "Khối lượng", align: "right", render: (o) => o.qty },
    { key: "a", label: "", align: "right", render: (o) => <Button size="sm" variant="outline" onClick={() => go(o)} loading={cancel.isPending && cancel.variables?.id === o.id} aria-label={`Huỷ lệnh #${o.id}`}>Huỷ</Button> },
  ];
  return <QueryView q={q} rows={2} empty={{ when: (d) => !d.items.some((o) => o.status === "pending"), title: "Không có lệnh chờ khớp", hint: "Lệnh Giới hạn chưa khớp sẽ nằm ở đây, bạn huỷ được trước khi khớp." }} render={(d) => <DataTable cols={cols} rows={d.items.filter((o) => o.status === "pending")} rowKey={(o) => o.id} caption="Lệnh chờ khớp" />} />;
}

export function OrderHistoryTable() {
  const { account } = useAccount();
  const q = useOrders(account?.id);
  const cols: Col<Order>[] = [
    { key: "t", label: "Thời gian", render: (o) => fmtDateTime(o.created_at) }, { key: "s", label: "Hợp đồng", primary: true, render: (o) => <span className="flex items-center gap-2">{symLink(o.symbol)}<SideTag side={o.side} /></span> },
    { key: "type", label: "Loại", render: (o) => typeLabel(o.type) }, { key: "p", label: "Giá", align: "right", render: (o) => o.price ?? "—" }, { key: "q", label: "Khối lượng", align: "right", render: (o) => o.qty },
    { key: "st", label: "Trạng thái", render: (o) => { const [l, tone] = ORDER_STATUS[o.status]; return <span className="inline-flex flex-wrap items-center gap-1"><Badge tone={tone}>{l}</Badge>{o.reject_reason && <span className="text-xs text-muted">{REJECT[o.reject_reason] ?? o.reject_reason}</span>}</span>; } },
  ];
  return <QueryView q={q} rows={2} empty={{ when: (d) => d.items.length === 0, title: "Chưa có lệnh nào" }} render={(d) => <DataTable cols={cols} rows={d.items.filter((o) => o.status !== "pending")} rowKey={(o) => o.id} caption="Lịch sử lệnh" />} />;
}

export function PositionHistoryTable() {
  const { account } = useAccount();
  const q = usePositions(account?.id, "closed");
  const cols: Col<Position>[] = [
    { key: "t", label: "Đóng lúc", render: (p) => fmtDateTime(p.closed_at) }, { key: "s", label: "Hợp đồng", primary: true, render: (p) => <span className="flex items-center gap-2">{symLink(p.symbol)}<SideTag side={p.side} /></span> },
    { key: "q", label: "Khối lượng", align: "right", render: (p) => p.qty }, { key: "e", label: "Giá vào", align: "right", render: (p) => p.entry_price },
    { key: "r", label: "Lý do đóng", render: (p) => <Badge tone={p.close_reason === "stop_out" ? "down" : p.close_reason === "tp" ? "up" : "neutral"}>{p.close_reason ? REASON[p.close_reason] : "—"}</Badge> },
    { key: "pnl", label: "Lãi/lỗ đã chốt", align: "right", render: (p) => <span className={cn("font-semibold", pnlClass(p.realized_pnl))}>{p.realized_pnl ? signed(p.realized_pnl) : "—"}</span> },
  ];
  return <QueryView q={q} rows={2} empty={{ when: (d) => d.length === 0, title: "Chưa có vị thế đã đóng" }} render={(d) => <DataTable cols={cols} rows={d} rowKey={(p) => p.id} caption="Lịch sử vị thế" />} />;
}

export function AssetsPanel() {
  const { account } = useAccount();
  return <div className="space-y-3"><div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">Tài sản USD (tiền ảo) · demo #{account?.id}</p><FundButton variant="outline" size="sm" /></div><SummaryCard poll compact /></div>;
}

export function BotTab() {
  return <Card className="text-center text-sm text-muted">Giao dịch bot: sắp có. Sẽ nối với tín hiệu bot đã ghi (chỉ đọc, không ghi ngược, không gửi ra ngoài).</Card>;
}
