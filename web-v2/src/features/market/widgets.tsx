import { Star } from "lucide-react";
import { dec } from "@/lib/money";
import { mood } from "./stats";
import { fmtPercent } from "@/lib/format";
import { toggleFavorite } from "@/lib/favorites";
import { cn } from "@/lib/utils";
import { ArrowDown, ArrowUp } from "lucide-react";

/** Đường mini: SVG thuần. Màu theo hướng 24h; có mô tả cho trình đọc màn hình. */
export function Sparkline({ values, up, label }: { values: number[]; up: boolean; label: string }) {
  if (values.length < 2) return <span className="text-xs text-muted">—</span>;
  const w = 96, h = 28, lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)}`).join(" ");
  return <svg role="img" aria-label={label} viewBox={`0 0 ${w} ${h}`} className="h-7 w-24"><polyline points={pts} fill="none" strokeWidth="1.5" strokeLinejoin="round" className={up ? "stroke-up" : "stroke-down"} /></svg>;
}

/** Tâm lý từng mã: thanh 0-100 của RSI(14, 1h), vùng đỏ <=30 (sợ hãi), xám giữa, xanh >=70 (tham lam). */
export function MoodBar({ series }: { series: number[] }) {
  const m = mood(series);
  if (!m) return <span className="text-xs text-muted">—</span>;
  const tone = m.label === "Sợ hãi" ? "text-down" : m.label === "Tham lam" ? "text-up" : "text-muted";
  return (
    <div role="meter" aria-label={`Tâm lý theo RSI 14 khung 1 giờ: ${Math.round(m.rsi)}, ${m.label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(m.rsi)} className="w-24">
      <div className="relative h-1.5">
        <div className="absolute inset-0 flex overflow-hidden rounded-full"><span className="w-[30%] bg-down/50" /><span className="w-[40%] bg-line" /><span className="w-[30%] bg-up/50" /></div>
        <span className="absolute -top-1 h-3.5 w-1 -translate-x-1/2 rounded-sm bg-brand" style={{ left: `${m.rsi}%` }} />
      </div>
      <p className={cn("mt-1 text-[11px] tabular-nums", tone)}>{Math.round(m.rsi)} · {m.label}</p>
    </div>
  );
}

/** Thay đổi %: luôn kèm mũi tên và dấu (không chỉ dựa vào màu). */
export function Change({ pct, className }: { pct: string | null | undefined; className?: string }) {
  const d = dec(pct);
  if (!d) return <span className={cn("text-muted", className)}>—</span>;
  const up = d.gte(0), I = up ? ArrowUp : ArrowDown;
  return <span className={cn("inline-flex items-center gap-0.5 font-medium tabular-nums", d.isZero() ? "text-muted" : up ? "text-up" : "text-down", className)}><I className="size-3" aria-hidden />{up ? "+" : ""}{fmtPercent(pct)}</span>;
}

export function FavStar({ symbol, on }: { symbol: string; on: boolean }) {
  return (
    <button onClick={() => toggleFavorite(symbol)} aria-pressed={on} aria-label={on ? `Bỏ ${symbol} khỏi yêu thích` : `Thêm ${symbol} vào yêu thích`} className="inline-flex size-11 items-center justify-center rounded-md hover:bg-brand-soft md:size-9">
      <Star className={cn("size-4", on ? "fill-ref text-ref" : "text-muted")} aria-hidden />
    </button>
  );
}
