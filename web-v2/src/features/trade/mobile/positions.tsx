"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { pnlClass, signed } from "@/features/account/summary-card";
import { useAccount } from "@/lib/account";
import { useInstruments, usePositions } from "@/lib/api/hooks";
import type { components } from "@/lib/api/schema";
import { useQuotes } from "@/lib/feed/hooks";
import { fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { livePnl, usePositionCloser } from "../tables";

type Position = components["schemas"]["Position"];

/** Máy chủ trả "0.01000000": bỏ số 0 thừa và viết theo kiểu Việt Nam. */
const qtyText = (q: string) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 8 }).format(Number(q));

/** Vị thế mở dạng thẻ; đóng phải xác nhận trong ngăn trượt (tránh chạm nhầm). */
export function MobilePositions() {
  const { account } = useAccount();
  const q = usePositions(account?.id, "open", true), ins = useInstruments();
  const rows = q.data ?? [];
  const { quotes } = useQuotes([...new Set(rows.map((p) => p.symbol))]);
  const { doClose, closingId } = usePositionCloser();
  const [ask, setAsk] = useState<Position | null>(null);
  const insOf = (s: string) => ins.data?.find((i) => i.symbol === s);
  if (q.isPending) return <p className="p-4 text-center text-sm text-muted">Đang tải vị thế…</p>;
  if (q.isError) return <div className="p-4 text-center text-sm"><p className="mb-2 text-down">Không tải được vị thế.</p><Button variant="outline" onClick={() => void q.refetch()}>Thử lại</Button></div>;
  if (!rows.length) return <p className="p-4 text-center text-sm text-muted">Chưa có vị thế mở.</p>;
  const pnlOf = (p: Position) => livePnl(p, insOf(p.symbol)?.contract_size, quotes[p.symbol]).pnl;
  return (
    <>
      <ul className="divide-y divide-line">
        {rows.map((p) => {
          const pnl = pnlOf(p), dp = insOf(p.symbol)?.price_decimals ?? 2;
          return (
            <li key={p.id} className="space-y-2 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold"><span className={p.side === "buy" ? "text-up" : "text-down"}>{p.side === "buy" ? "Long" : "Short"}</span> {p.symbol}</p>
                <p className={cn("text-base font-semibold tabular-nums", pnlClass(pnl))}>{pnl ? signed(pnl) : "—"}</p>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-xs">
                <div><dt className="text-muted">Khối lượng</dt><dd className="tabular-nums">{qtyText(p.qty)} HĐ</dd></div>
                <div><dt className="text-muted">Giá vào</dt><dd className="tabular-nums">{fmtNumber(p.entry_price, dp)}</dd></div>
                <div><dt className="text-muted">SL / TP</dt><dd className="truncate tabular-nums">{p.sl ? fmtNumber(p.sl, dp) : "—"} / {p.tp ? fmtNumber(p.tp, dp) : "—"}</dd></div>
              </dl>
              <Button variant="outline" className="min-h-11 w-full" loading={closingId === p.id} aria-label={`Đóng vị thế ${p.symbol} #${p.id}`} onClick={() => setAsk(p)}>Đóng</Button>
            </li>
          );
        })}
      </ul>
      <Dialog open={ask !== null} onOpenChange={(o) => { if (!o) setAsk(null); }}>
        {ask && (
          <DialogContent title={`Đóng vị thế ${ask.symbol}`} description="Đóng toàn bộ tại giá thị trường hiện tại. Không hoàn tác được." side="bottom">
            <p className="mb-3 flex justify-between text-sm"><span>{ask.side === "buy" ? "Long" : "Short"} {qtyText(ask.qty)} HĐ</span><span className={cn("font-semibold tabular-nums", pnlClass(pnlOf(ask)))}>{pnlOf(ask) ? signed(pnlOf(ask)!) : "—"}</span></p>
            <div className="grid grid-cols-2 gap-2">
              <DialogClose asChild><Button variant="outline" className="min-h-11">Huỷ</Button></DialogClose>
              <Button className="min-h-11" onClick={() => { doClose(ask); setAsk(null); }}>Xác nhận đóng</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
