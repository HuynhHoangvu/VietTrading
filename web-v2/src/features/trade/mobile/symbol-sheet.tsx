"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Change } from "@/features/market/widgets";
import { tenorTag } from "@/features/market/stats";
import type { components } from "@/lib/api/schema";
import { tickerStats, type Instrument as TInstrument } from "@/lib/market/ticker";
import { fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];

/** Bảng chọn hợp đồng trượt từ dưới lên, có ô tìm. Hiện tối đa 40 dòng để điện thoại không phải dựng cả trăm mã. */
export function SymbolSheet({ open, onOpenChange, all, current }: { open: boolean; onOpenChange: (o: boolean) => void; all: Instrument[]; current: string }) {
  const router = useRouter(), [text, setText] = useState("");
  const q = text.trim().toLowerCase();
  const hit = all.filter((x) => !q || x.symbol.toLowerCase().includes(q) || (x.name ?? "").toLowerCase().includes(q));
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setText(""); }}>
      <DialogContent title={tr("ui.trade.mobile.symbolSheet.chonHopDong")} side="bottom">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("ui.trade.mobile.symbolSheet.timMaHoacTen")} aria-label={tr("ui.trade.mobile.symbolSheet.timHopDong")} className="mb-2 min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base" />
        <ul className="max-h-[55dvh] divide-y divide-line overflow-y-auto">
          {hit.slice(0, 40).map((x) => {
            const st = tickerStats(x as TInstrument);
            return (
              <li key={x.symbol}>
                <button type="button" aria-current={x.symbol === current ? "true" : undefined} onClick={() => { onOpenChange(false); setText(""); router.push(`/trade/${x.symbol}`); }} className={cn("flex min-h-14 w-full items-center gap-2 px-1 text-left", x.symbol === current && "bg-brand-soft")}>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{x.symbol}</span><span className="block truncate text-xs text-muted">{x.name} · {tenorTag(x)}</span></span>
                  <span className="text-right"><span className="block text-sm tabular-nums">{st?.last ? fmtNumber(st.last, x.price_decimals ?? 2) : "—"}</span><Change pct={st?.changePct} className="text-xs" /></span>
                </button>
              </li>
            );
          })}
          {hit.length === 0 && <li className="p-4 text-center text-sm text-muted">{tr("ui.trade.mobile.symbolSheet.khongCoMaPhu")}</li>}
          {hit.length > 40 && <li className="p-2 text-center text-xs text-muted">{tr("ui.trade.mobile.symbolSheet.conMaGoDe", { p1: hit.length - 40 })}</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
