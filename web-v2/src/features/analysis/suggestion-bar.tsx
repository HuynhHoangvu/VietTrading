"use client";
import { MessageSquare } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Timeframe } from "@/lib/charts/candles";
import { cn } from "@/lib/utils";
import { suggestionsFor, type SymbolGroup } from "./suggestions";
import { tr } from "@/i18n/runtime";

export const ROTATE_MS = 6000;

export interface SuggestionBarProps {
  symbol: string; timeframe: Timeframe; grp?: SymbolGroup;
  /** Khách bấm một câu: mở chat và hỏi đúng câu đó. */
  onPick: (question: string) => void;
  className?: string;
}

/** Thanh mỏng đổi câu gợi ý theo mã và khung đang xem. Không gọi API. Dừng khi rê chuột hoặc tập trung bằng bàn phím (bấm chuột xong không giữ dừng mãi). Chỉ đổi chữ, không có hiệu ứng chuyển động nên không tắt theo "giảm chuyển động". */
export function SuggestionBar({ symbol, timeframe, grp, onPick, className }: SuggestionBarProps) {
  const list = useMemo(() => suggestionsFor(symbol, timeframe, grp), [symbol, timeframe, grp]);
  const [i, setI] = useState(0), [paused, setPaused] = useState(false);

  useEffect(() => { setI(0); }, [symbol, timeframe]);
  useEffect(() => {
    if (paused || list.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % list.length), ROTATE_MS);
    return () => clearInterval(t);
  }, [paused, list.length]);

  const q = list[i % list.length]!;
  return (
    <div data-testid="suggestion-bar" className={cn("flex min-h-8 items-center border-b border-line bg-bg px-2 text-xs", className)}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={(e) => setPaused(e.target.matches(":focus-visible"))} onBlur={() => setPaused(false)}>
      <button type="button" onClick={() => onPick(q)} aria-label={tr("ui.analysis.suggestionBar.hoiPhanTich", { q })}
        className="flex min-h-11 w-full min-w-0 items-center gap-2 text-left text-muted hover:text-fg md:min-h-8">
        <MessageSquare className="size-3.5 shrink-0 text-brand" aria-hidden />
        <span data-testid="suggestion-text" className="truncate">{q}</span>
      </button>
    </div>
  );
}
