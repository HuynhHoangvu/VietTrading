"use client";
import { Hint, HINTS } from "@/components/ui/hint";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import type { TicketFill } from "@/features/analysis";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { NumberField } from "@/components/ui/number-field";
import { useToast } from "@/components/ui/toast";
import { useAccount, isDemoAccount } from "@/lib/account";
import { useClosePosition, usePlaceOrder, usePositions, useSummary } from "@/lib/api/hooks";
import { friendly } from "@/lib/api/problem";
import type { components } from "@/lib/api/schema";
import type { DataState, Quote } from "@/lib/feed/hooks";
import { fmtDate, fmtMoney, fmtNumber, fmtQty } from "@/lib/format";
import { Decimal, dec } from "@/lib/money";
import { denyReason } from "@/lib/permissions";
import { IdempotentOp } from "@/lib/trading/idempotency";
import { apiBand, type Instrument as TInstrument } from "@/lib/market/ticker";
import { evaluateTicket, markOf, priceUnavailableMsg, priceUnavailable, maxQty, priceBand, qtyForPct, refPrice, type OrderType } from "@/lib/trading/ticket";
import type { Side } from "@/lib/trading/preview";
import { defaultUnit, fromContracts, notionalUsd, toContracts, unitOptions, unitStep, type QtyUnit } from "@/lib/trading/units";
import { FundButton } from "@/features/account/fund-button";
import { sideOfDraft, type DraftEdit, type DraftOrder } from "./chart/draft-order-lines";
import { livePnl } from "./tables";
import { pnlClass, signed } from "@/features/account/summary-card";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];

/** Phiếu lệnh: Mở/Đóng, Giới hạn/Thị trường, số lượng theo bước, thanh trượt 0-100%, ký quỹ và phí ước tính, SL/TP, xác nhận. */
/** Giá trị điền phiếu kèm số thứ tự (để điền lại cùng giá trị vẫn kích hoạt) và nguồn: gợi ý phân tích hoặc hình vị thế trên biểu đồ. */
export type TicketFillEvent = TicketFill & { n: number; from?: "drawing" };

export function Ticket({ i, quote, data, pickedPrice, scenarioFill, onDraft, draftEdit, compact = false }: { compact?: boolean; i: Instrument; quote?: Quote; data: DataState; pickedPrice?: { v: string; n: number }; scenarioFill?: TicketFillEvent; onDraft?: (d: DraftOrder | null) => void; draftEdit?: DraftEdit & { n: number } }) {
  const { account, role } = useAccount(), toast = useToast();
  const sq = useSummary(account?.id, true), place = usePlaceOrder(account?.id ?? 0);
  const [mode, setMode] = useState<"open" | "close">("open");
  const [type, setType] = useState<OrderType>("market");
  const [amount, setAmount] = useState(""), [unit, setUnit] = useState<QtyUnit>(defaultUnit(i)), [price, setPrice] = useState(""), [sl, setSl] = useState(""), [tp, setTp] = useState(""), [tpsl, setTpsl] = useState(false), [pct, setPct] = useState(0);
  const [confirm, setConfirm] = useState<Side | null>(null);
  const op = useRef(new IdempotentOp()), frozenPx = useRef<Decimal | null>(null);
  const dp = i.price_decimals ?? 2;
  useEffect(() => { if (pickedPrice) { setType("limit"); setPrice(pickedPrice.v); } }, [pickedPrice]);
  // Gợi ý tham khảo từ trợ lý phân tích: chỉ điền loại giới hạn, giá, SL, TP. Không điền khối lượng, không gửi lệnh.
  const [filled, setFilled] = useState<{ side: TicketFill["side"]; from?: "drawing" } | null>(null);
  useEffect(() => { if (!scenarioFill) return; setMode("open"); setType("limit"); setPrice(scenarioFill.price); setTpsl(true); setSl(scenarioFill.sl); setTp(scenarioFill.tp); setFilled({ side: scenarioFill.side, from: scenarioFill.from }); }, [scenarioFill]);
  // Kéo đường nháp trên biểu đồ: đổi ô giá, SL, TP trong phiếu (đã làm tròn và kẹp theo phía lệnh, dải giá ở biểu đồ).
  useEffect(() => {
    if (!draftEdit) return;
    if (draftEdit.price !== undefined) { setType("limit"); setPrice(draftEdit.price); }
    if (draftEdit.sl !== undefined) { setTpsl(true); setSl(draftEdit.sl); }
    if (draftEdit.tp !== undefined) { setTpsl(true); setTp(draftEdit.tp); }
  }, [draftEdit]);
  const lastSymbol = useRef(i.symbol); // điện thoại: phiếu mount SAU khi gợi ý đã điền, nên chỉ xoá khi đổi mã thật, không xoá lúc mount
  useEffect(() => { if (lastSymbol.current === i.symbol) return; lastSymbol.current = i.symbol; setAmount(""); setUnit(defaultUnit(i)); setPrice(""); setSl(""); setTp(""); setPct(0); setFilled(null); op.current.reset(); }, [i.symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lệnh nháp lên biểu đồ (3 đường Vào, SL, TP). Lệnh thị trường chỉ cần giá tham chiếu khi có SL/TP.
  const mark = markOf(quote)?.toString() ?? "", dSl = tpsl ? sl : "", dTp = tpsl ? tp : "";
  const dRef = type === "market" && (dSl || dTp) ? mark : "";
  const dSide = mode === "open" ? sideOfDraft(price, dSl, dTp, type, dRef, filled?.side ?? null) : null;
  useEffect(() => { onDraft?.(mode === "open" ? { type, price: type === "limit" ? price : "", sl: dSl, tp: dTp, side: dSide, ref: dRef } : null); }, [mode, type, price, dSl, dTp, dSide, dRef]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDraft?.(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Khách nhập theo USD, số coin hoặc HĐ; backend luôn nhận số HĐ (qty), tính từ giá lệnh giới hạn hoặc giá đánh dấu và làm tròn xuống theo bước.
  const livePx = (type === "limit" ? dec(price) : null) ?? markOf(quote), unitPx = confirm && frozenPx.current ? frozenPx.current : livePx, qty = toContracts(unit, amount, i, unitPx); // hộp xác nhận mở thì khoá giá quy đổi để số HĐ không nhảy theo từng tick
  const notional = notionalUsd(qty, i, unitPx), uopts = unitOptions(i);
  const changeUnit = (u: QtyUnit) => { setUnit(u); setAmount(qty ? (u === "ct" ? qty : fromContracts(u, qty, i, unitPx)) : ""); setPct(0); };
  const ctx = { instrument: i, summary: sq.data, quote, data, role, account, account_loading: !account };
  const base = { type, qty, price, sl: tpsl ? sl : "", tp: tpsl ? tp : "" };
  const buy = useMemo(() => evaluateTicket({ ...base, side: "buy" }, ctx), [type, qty, price, sl, tp, tpsl, i, sq.data, quote, data, role, account]); // eslint-disable-line react-hooks/exhaustive-deps
  const sell = useMemo(() => evaluateTicket({ ...base, side: "sell" }, ctx), [type, qty, price, sl, tp, tpsl, i, sq.data, quote, data, role, account]); // eslint-disable-line react-hooks/exhaustive-deps
  const tick = dec(i.tick_size), band = apiBand(i as TInstrument) ?? priceBand(markOf(quote), tick);
  const maxBuy = maxQty(i, sq.data, refPrice("buy", type, price, quote)), maxSell = maxQty(i, sq.data, refPrice("sell", type, price, quote));
  const shown = confirm === "sell" ? sell : buy;
  // Đã biết phía lệnh (từ SL/TP hoặc từ hình trên biểu đồ) thì chỉ hiện lý do và lỗi ô của phía đó.
  const reasons = [...new Set([...(dSide === "sell" ? [] : buy.reasons), ...(dSide === "buy" ? [] : sell.reasons)])];
  const slErr = dSide === "sell" ? sell.fieldErrors.sl : dSide === "buy" ? buy.fieldErrors.sl : buy.fieldErrors.sl ?? sell.fieldErrors.sl;
  const tpErr = dSide === "sell" ? sell.fieldErrors.tp : dSide === "buy" ? buy.fieldErrors.tp : buy.fieldErrors.tp ?? sell.fieldErrors.tp;
  const bothBlocked = !buy.canSubmit && !sell.canSubmit;
  // Vị thế tối đa hiển thị theo đơn vị khách đang chọn (kèm HĐ khi không phải HĐ).
  const maxIn = (m: string) => unit === "ct" ? tr("ui.trade.ticket.hd", { m: fmtQty(m) }) : tr("ui.trade.ticket.hd2", { p1: fmtQty(fromContracts(unit, m, i, unitPx) || "0"), label: uopts.find((o) => o.id === unit)?.label, m: fmtQty(m) });
  const setPctQty = (p: number) => { setPct(p); const q = qtyForPct(maxBuy, p, i.qty_step ?? "0.01"); setAmount(unit === "ct" ? q : fromContracts(unit, q, i, unitPx)); };

  const blockedNoPrice = () => { if (!priceUnavailable(type, data)) return false; toast({ title: priceUnavailableMsg(), tone: "error" }); return true; };
  const submit = () => {
    if (blockedNoPrice()) { setConfirm(null); return; }
    const side = confirm!;
    const body: components["schemas"]["OrderCreate"] = { account_id: account!.id, symbol: i.symbol, side, type, qty: new Decimal(qty).toString(), ...(type === "limit" ? { price: new Decimal(price).toString() } : {}), ...(tpsl && sl ? { sl: new Decimal(sl).toString() } : {}), ...(tpsl && tp ? { tp: new Decimal(tp).toString() } : {}) };
    place.mutate({ body, key: op.current.keyFor(body) }, {
      onSuccess: (o) => { op.current.settle(); setConfirm(null); setAmount(""); setPct(0); toast({ title: o.status === "pending" ? tr("ui.trade.ticket.daDatLenhCho") : tr("ui.trade.ticket.lenhDaKhop"), description: `${side === "buy" ? tr("ui.trade.ticket.mua") : tr("ui.trade.ticket.ban")} ${fmtQty(o.qty)} ${i.symbol}` }); },
      onError: (e) => { op.current.settle(e); },
    });
  };
  const err = place.isError ? friendly(place.error) : null;
  const sym = i.symbol;

  return (
    <section aria-label={tr("ui.trade.ticket.phieuLenh")} className="flex h-full min-h-0 flex-col text-xs">
      {!compact && <div className="flex shrink-0 items-center justify-between border-b border-line px-3"><h2 className="min-h-11 content-center border-b-2 border-brand text-sm font-medium text-brand-text lg:min-h-10">{tr("ui.trade.ticket.giaoDich")}</h2><Badge tone="warn">{tr("ui.trade.ticket.tienAo")}</Badge></div>}
      <div className={cn("min-h-0 flex-1 space-y-2.5", compact ? "p-2" : "overflow-y-auto p-3")}>
        {!compact && <div role="radiogroup" aria-label={tr("ui.trade.ticket.moHayDongVi")} className="grid grid-cols-2 gap-1 rounded-md bg-bg-alt p-0.5">
          {([["open", tr("ui.trade.ticket.mo")], ["close", tr("ui.trade.ticket.dong")]] as const).map(([m, l]) => <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={cn("min-h-11 rounded-sm text-sm font-medium lg:min-h-7 lg:text-xs", mode === m ? (m === "open" ? "bg-up text-bg" : "bg-line text-fg") : "text-muted")}>{l}</button>)}
        </div>}
        {mode === "close" ? <ClosePanel symbol={sym} quote={quote} cs={i.contract_size} dp={dp} /> : <>
          <div role="radiogroup" aria-label={tr("ui.trade.ticket.loaiLenh")} className="flex gap-3 border-b border-line">
            {([["limit", tr("ui.trade.ticket.gioiHan")], ["market", tr("ui.trade.ticket.thiTruong")]] as const).map(([t, l]) => <button key={t} role="radio" aria-checked={type === t} onClick={() => setType(t)} className={cn("min-h-11 border-b-2 px-1 text-sm lg:min-h-8 lg:text-xs", type === t ? "border-brand font-medium text-fg" : "border-transparent text-muted")}>{l}</button>)}
          </div>
          {type === "limit" && <NumberField dense id="t-price" label={tr("ui.trade.ticket.giaUsd")} value={price} onChange={setPrice} step={i.tick_size} min={i.tick_size} error={buy.fieldErrors.price} placeholder={quote ? fmtNumber(quote.last, dp) : ""} />}
          <div role="radiogroup" aria-label={tr("ui.trade.ticket.donViKhoiLuong")} className="flex gap-3 text-xs">
            {uopts.map((o) => <button key={o.id} type="button" role="radio" aria-checked={unit === o.id} onClick={() => changeUnit(o.id)} className={cn("min-h-9 border-b-2 px-1", unit === o.id ? "border-brand font-medium text-fg" : "border-transparent text-muted")}>{o.label}</button>)}
          </div>
          <NumberField dense id="t-qty" label={tr("ui.trade.ticket.soLuong", { label: uopts.find((o) => o.id === unit)?.label })} value={amount} onChange={(v) => { setAmount(v); setPct(0); }} step={unitStep(unit, i)} min={unit === "ct" ? (i.min_qty ?? i.qty_step) : unitStep(unit, i)} error={buy.fieldErrors.qty}
            hint={unit === "ct" ? (notional ? `≈ ${fmtNumber(notional, 2)} USD` : undefined) : qty ? `≈ ${qty} ${tr("ui.common.unitContracts")}${notional ? ` · ${fmtNumber(notional, 2)} USD` : ""}` : undefined} placeholder={unit === "ct" && i.min_qty ? String(Number(i.min_qty)) : undefined} />
          <div>
            <input type="range" min={0} max={100} step={25} value={pct} onChange={(e) => setPctQty(Number(e.target.value))} aria-label={tr("ui.trade.ticket.phanTramKhoiLuong")} aria-valuetext={tr("ui.trade.ticket.cuaToiDa", { pct })} className="h-6 w-full accent-[var(--brand-text)]" disabled={maxBuy === "0"} list="pct-ticks" />
            <datalist id="pct-ticks">{[0, 25, 50, 75, 100].map((p) => <option key={p} value={p} />)}</datalist>
            <div className="flex justify-between text-[11px] text-muted" aria-hidden>{[0, 25, 50, 75, 100].map((p) => <span key={p}>{p}%</span>)}</div>
          </div>
          <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5">
            <dt className="text-muted">{tr("ui.trade.ticket.khaDung")}</dt><dd className="tabular-nums" data-testid="avail">{sq.data ? fmtMoney(sq.data.free_margin, sq.data.currency) : "—"}</dd>
            <dt className="text-muted">{compact ? tr("ui.trade.ticket.muaToiDa") : tr("ui.trade.ticket.viTheMuaToi")}</dt><dd className="tabular-nums">{maxIn(maxBuy)}</dd>
            <dt className="text-muted">{compact ? tr("ui.trade.ticket.banToiDa") : tr("ui.trade.ticket.viTheBanToi")}</dt><dd className="tabular-nums">{maxIn(maxSell)}</dd>
            {compact && <><dt className="text-muted">{tr("ui.trade.ticket.mucKyQuy")} <Hint text={HINTS.marginLevel} /></dt><dd className="tabular-nums">{sq.data?.margin_level ? `${fmtNumber(sq.data.margin_level, 0)}%` : "—"}</dd>
              <dt className="text-muted">{tr("ui.trade.ticket.kyQuyCan")} <Hint text={HINTS.marginNeeded} /></dt><dd className="tabular-nums">{buy.preview.margin ? fmtMoney(buy.preview.margin) : "—"}</dd>
              {i.expiry_date && <><dt className="text-muted">{tr("ui.trade.ticket.daoHan")}</dt><dd className="tabular-nums">{fmtDate(i.expiry_date)}</dd></>}</>}
          </dl>
          <label className="flex min-h-11 items-center gap-2 lg:min-h-6"><input type="checkbox" checked={tpsl} onChange={(e) => setTpsl(e.target.checked)} className="size-4" /> {tr("ui.trade.ticket.chotLoiCatLo")} <Hint text={tr("ui.trade.ticket.chotLoiTpTu")} /></label>
          {tpsl && <div className="grid grid-cols-2 gap-2"><NumberField dense id="t-sl" label={tr("ui.trade.ticket.catLo")} value={sl} onChange={setSl} step={i.tick_size} error={slErr} /><NumberField dense id="t-tp" label={tr("ui.trade.ticket.chotLoi")} value={tp} onChange={setTp} step={i.tick_size} error={tpErr} /></div>}
          {filled && <p role="status" data-testid="scenario-fill-note" className="text-[11px] text-muted">{filled.from === "drawing" ? tr("ui.trade.ticket.daDienTheoHinh") : tr("ui.trade.ticket.daDienTheoGoi")} {tr("ui.trade.ticket.phia")} {filled.side === "buy" ? tr("ui.trade.ticket.mua2") : tr("ui.trade.ticket.ban2")}{tr("ui.trade.ticket.banNhapKhoiLuong")}</p>}
          <div className={cn("grid gap-2", compact ? "grid-cols-1" : "grid-cols-2")}>
            <Button variant="buy" className="min-h-11 lg:min-h-9" disabled={!buy.canSubmit} onClick={() => { if (blockedNoPrice()) return; place.reset(); frozenPx.current = livePx; setConfirm("buy"); }} aria-describedby={reasons.length ? "t-why" : undefined}>{tr("ui.trade.ticket.muaLong")}</Button>
            <Button variant="sell" className="min-h-11 lg:min-h-9" disabled={!sell.canSubmit} onClick={() => { if (blockedNoPrice()) return; place.reset(); frozenPx.current = livePx; setConfirm("sell"); }} aria-describedby={reasons.length ? "t-why" : undefined}>{tr("ui.trade.ticket.banShort")}</Button>
          </div>
          {bothBlocked && reasons.length > 0 && <ul id="t-why" className="space-y-0.5 text-ref">{reasons.map((r) => <li key={r}>• {r}</li>)}</ul>}
          {!bothBlocked && reasons.length > 0 && <ul id="t-why" className="space-y-0.5 text-muted">{reasons.map((r) => <li key={r}>• {r}</li>)}</ul>}
          {[...buy.warnings].map((w) => <p key={w} className="text-ref">{w}</p>)}
          <details open={!compact} className="border-t border-line pt-2"><summary className={cn("min-h-9 cursor-pointer content-center text-muted", !compact && "hidden")}>{tr("ui.trade.ticket.phiGiaChayDai")}</summary>
          <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5" data-testid="cost">
            <dt className="text-muted">{tr("ui.trade.ticket.chiPhiKyQuy")}</dt><dd className="tabular-nums">{buy.preview.margin ? fmtMoney(buy.preview.margin) : "—"}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.phiUocTinh")}</dt><dd className="tabular-nums">{buy.preview.fee ? fmtMoney(buy.preview.fee) : "—"}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.giaChayUocTinh")}</dt><dd className="tabular-nums">{buy.preview.liquidation ? fmtNumber(buy.preview.liquidation, dp) : "—"} / {sell.preview.liquidation ? fmtNumber(sell.preview.liquidation, dp) : "—"}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.giaToiThieu")}</dt><dd className="tabular-nums">{band ? fmtNumber(band.min, dp) : "—"}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.giaToiDa")}</dt><dd className="tabular-nums">{band ? fmtNumber(band.max, dp) : "—"}</dd>
          </dl></details>
          {!!sq.data && new Decimal(sq.data.free_margin).lte(0) && isDemoAccount(account) && !denyReason(role, "portal.demo") && <div className="rounded-sm border border-dashed border-line p-2"><p className="mb-1 text-muted">{tr("ui.trade.ticket.chuaCoKyQuy")}</p><FundButton variant="outline" /></div>}
        </>}
      </div>

      <Dialog open={confirm !== null} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
        <DialogContent side={compact ? "bottom" : "center"} title={tr("ui.trade.ticket.xacNhan", { p1: confirm === "buy" ? tr("ui.trade.ticket.mua") : tr("ui.trade.ticket.ban"), sym })} description={tr("ui.trade.ticket.lenhMoPhongBang")}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted">{tr("ui.trade.ticket.loai")}</dt><dd>{type === "market" ? tr("ui.trade.ticket.thiTruong") : tr("ui.trade.ticket.gioiHan2", { price })}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.khoiLuong")}</dt><dd className="tabular-nums">{tr("ui.trade.ticket.hd3", { qty })}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.giaVaoDuKien")}</dt><dd className="tabular-nums">{shown.ref ? fmtNumber(shown.ref.toString(), dp) : "—"}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.kyQuy")}</dt><dd className="tabular-nums">{shown.preview.margin ? fmtMoney(shown.preview.margin) : "—"}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.phiUocTinh")}</dt><dd className="tabular-nums">{shown.preview.fee ? fmtMoney(shown.preview.fee) : "—"}</dd>
            <dt className="text-muted">{tr("ui.trade.ticket.khaDungSauLenh")}</dt><dd className="tabular-nums">{shown.preview.freeAfter ? fmtMoney(shown.preview.freeAfter) : "—"}</dd>
            {tpsl && sl && <><dt className="text-muted">{tr("ui.trade.ticket.catLo")}</dt><dd className="tabular-nums">{sl}</dd></>}
            {tpsl && tp && <><dt className="text-muted">{tr("ui.trade.ticket.chotLoi")}</dt><dd className="tabular-nums">{tp}</dd></>}
          </dl>
          {err && <p role="alert" className="mt-3 rounded-md border border-down px-3 py-2 text-sm" data-testid="order-error">{err.message}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <DialogClose asChild><Button variant="outline">{tr("ui.trade.ticket.huy")}</Button></DialogClose>
            <Button variant={confirm === "buy" ? "buy" : "sell"} onClick={submit} loading={place.isPending}>{err && err.status !== 422 && err.status !== 409 ? tr("ui.trade.ticket.thuLai") : tr("ui.trade.ticket.xacNhanDatLenh")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Tab Đóng: các vị thế đang mở của hợp đồng này, đóng bằng POST /positions/{id}/close (một Idempotency-Key cho mỗi vị thế). */
function ClosePanel({ symbol, quote, cs, dp }: { symbol: string; quote?: Quote; cs?: string; dp: number }) {
  const { account } = useAccount(), toast = useToast();
  const q = usePositions(account?.id, "open", true), close = useClosePosition(account?.id ?? 0), ops = useRef(new Map<number, IdempotentOp>());
  const mine = (q.data ?? []).filter((p) => p.symbol === symbol);
  if (q.isPending) return <p className="text-muted">{tr("ui.trade.ticket.dangTaiViThe")}</p>;
  if (!mine.length) return <p className="rounded-sm border border-dashed border-line p-3 text-center text-muted">{tr("ui.trade.ticket.khongCoViThe", { symbol })}</p>;
  return (
    <ul className="space-y-2">
      {mine.map((p) => {
        const { pnl } = livePnl(p, cs, quote);
        const o = ops.current.get(p.id) ?? new IdempotentOp(); ops.current.set(p.id, o);
        return (
          <li key={p.id} className="rounded-sm border border-line p-2">
            <p className="flex justify-between"><span className={cn("font-semibold", p.side === "buy" ? "text-up" : "text-down")}>{p.side === "buy" ? tr("ui.trade.ticket.mua") : tr("ui.trade.ticket.ban")} {p.qty}</span><span className="tabular-nums">@ {fmtNumber(p.entry_price, dp)}</span></p>
            <p className="flex justify-between text-muted"><span>{tr("ui.trade.ticket.laiLoChuaChot")}</span><span className={cn("tabular-nums", pnlClass(pnl))}>{pnl ? signed(pnl) : "—"}</span></p>
            <Button className="mt-2 w-full" variant="outline" loading={close.isPending && close.variables?.id === p.id} onClick={() => close.mutate({ id: p.id, key: o.keyFor({ close: p.id }) }, { onSuccess: () => { o.settle(); toast({ title: tr("ui.trade.ticket.daDong", { symbol }) }); }, onError: (e) => { o.settle(e); toast({ title: tr("ui.trade.ticket.chuaDongDuoc"), description: friendly(e).message, tone: "error" }); } })}>{tr("ui.trade.ticket.dongViTheTai")}</Button>
          </li>
        );
      })}
    </ul>
  );
}
