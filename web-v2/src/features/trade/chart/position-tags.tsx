"use client";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { fmtNumber } from "@/lib/format";
import { intlLocale } from "@/i18n/runtime";
import { tr } from "@/i18n/runtime";

/** Một vị thế mở vẽ trên biểu đồ: nhãn tương tác nằm trên đường giá vào (giống đường vị thế của TradingView). */
export interface PosTag { id: number; side: "buy" | "sell"; qty: string; price: string; pnl: string | null; closing?: boolean }
const H = 24, CONFIRM_MS = 6000;

/** Nhãn trên đường vào: "Short 0,1" + giá vào + lãi/lỗ trực tiếp; rê chuột thì hiện dấu X, bấm X hỏi "Chốt lệnh này?" rồi mới đóng (tự huỷ hỏi sau 6 giây). */
export function PositionTags({ chart, series, tags, decimals, onClose }: { chart: IChartApi; series: ISeriesApi<"Candlestick">; tags: PosTag[]; decimals: number; onClose: (id: number) => void }) {
  const [ys, setYs] = useState<Record<number, number>>({});
  const [armed, setArmed] = useState<number | null>(null);
  const latest = useRef(tags); latest.current = tags;
  // shortcut: đo lại vị trí mỗi khung hình (đổi giá/kéo/zoom đều đổi toạ độ), chỉ setState khi có đổi; nâng cấp bằng sự kiện của chart nếu tốn pin.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const h = chart.paneSize(0).height, next: Record<number, number> = {};
      for (const t of latest.current) { const y = series.priceToCoordinate(Number(t.price)); if (y !== null && y >= 0 && y <= h) next[t.id] = Math.round(y); }
      setYs((p) => { const a = Object.keys(next), same = a.length === Object.keys(p).length && a.every((k) => p[Number(k)] === next[Number(k)]); return same ? p : next; });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [chart, series]);
  useEffect(() => { if (armed === null) return; const t = setTimeout(() => setArmed(null), CONFIRM_MS); return () => clearTimeout(t); }, [armed]);

  // Hai vị thế sát nhau thì đẩy nhãn thứ hai xuống để không chồng.
  const shown = tags.filter((t) => ys[t.id] !== undefined).sort((a, b) => ys[a.id]! - ys[b.id]!);
  let floor = -Infinity;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" data-testid="position-tags">
      {shown.map((t) => {
        const top = Math.max(ys[t.id]! - H / 2, floor); floor = top + H + 2;
        const pnl = t.pnl === null ? null : Number(t.pnl), up = t.side === "buy";
        const sure = armed === t.id;
        return (
          <div key={t.id} data-testid={`pos-tag-${t.id}`} style={{ top }} className={cn("group pointer-events-auto absolute left-2 flex items-stretch border bg-bg text-xs shadow-sm", up ? "border-up" : "border-down")}>
            <span className={cn("flex items-center px-1.5 font-semibold tabular-nums", up ? "bg-up text-on-brand" : "bg-down text-on-brand")}>{up ? "Long" : "Short"} {Number(t.qty).toLocaleString(intlLocale(), { maximumFractionDigits: 8 })}</span>
            <span className="flex items-center px-1.5 tabular-nums text-muted">{fmtNumber(t.price, decimals)}</span>
            {pnl !== null && <span data-testid={`pos-tag-pnl-${t.id}`} className={cn("flex items-center px-1.5 font-semibold tabular-nums", pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-muted")}>{pnl > 0 ? "+" : ""}{fmtNumber(t.pnl!, 2)}</span>}
            {sure ? (
              <span role="alertdialog" aria-label={tr("ui.trade.chart.positionTags.xacNhanChotLenh")} className="flex items-center gap-1 border-l border-line px-1.5">
                <span className="text-fg">{tr("ui.trade.chart.positionTags.chotLenhNay")}</span>
                <button type="button" disabled={t.closing} onClick={() => { setArmed(null); onClose(t.id); }} className="bg-brand px-1.5 py-0.5 font-semibold text-on-brand disabled:opacity-50">{tr("ui.trade.chart.positionTags.chot")}</button>
                <button type="button" onClick={() => setArmed(null)} className="px-1 py-0.5 text-muted hover:text-fg">{tr("ui.trade.chart.positionTags.khong")}</button>
              </span>
            ) : (
              // Dấu X chỉ hiện khi rê chuột/focus; màn cảm ứng không có hover nên luôn hiện.
              <button type="button" disabled={t.closing} onClick={() => setArmed(t.id)} aria-label={tr("ui.trade.chart.positionTags.chotLenh", { id: t.id })} title={tr("ui.trade.chart.positionTags.chotLenh2")}
                className="flex min-w-6 items-center justify-center border-l border-line px-1 text-muted opacity-0 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-50 [@media(hover:none)]:opacity-100">
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
