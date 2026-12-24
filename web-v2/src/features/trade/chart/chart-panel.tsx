"use client";
import { SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { ScenarioOverlay } from "@/features/analysis";
import { Button } from "@/components/ui/button";
import { useAccount } from "@/lib/account";
import { TIMEFRAMES, type Timeframe } from "@/lib/charts/candles";
import { DEFAULT_PREFS, loadPrefs, savePrefs, type ChartPrefs } from "@/lib/charts/config";
import type { ChartOrderLink } from "./draft-order-lines";
import { IndicatorPanel } from "./indicator-panel";
import { PriceChart, type Level } from "./price-chart";
import type { PosTag } from "./position-tags";
import { tr } from "@/i18n/runtime";

/** Thanh khung thời gian + nút Chỉ báo + biểu đồ. Cấu hình chỉ báo lưu theo người dùng trong localStorage. */
export function ChartPanel({ symbol, decimals, tick, levels, tf, onTf, scenario, order, tags, onClosePos, hideTools }: { hideTools?: boolean; tags?: PosTag[]; onClosePos?: (id: number) => void; symbol: string; decimals: number; tick: string; levels: Level[]; tf: Timeframe; onTf: (t: Timeframe) => void; scenario?: ScenarioOverlay | null; order?: ChartOrderLink }) {
  const { user } = useAccount();
  const [prefs, setPrefs] = useState<ChartPrefs>(DEFAULT_PREFS);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(false);
  useEffect(() => { setPrefs(loadPrefs(user?.id)); }, [user?.id]);
  const update = useCallback((p: ChartPrefs) => { setPrefs(p); savePrefs(user?.id, p); }, [user?.id]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line px-2">
        <div role="radiogroup" aria-label={tr("ui.trade.chart.chartPanel.khungThoiGian")} className="flex overflow-x-auto [scrollbar-width:none]">
          {TIMEFRAMES.map((t) => <button key={t} role="radio" aria-checked={tf === t} onClick={() => onTf(t)} className={`min-h-11 min-w-11 shrink-0 px-2 text-sm font-medium md:min-h-9 ${tf === t ? "border-b-2 border-brand text-brand-text" : "text-muted hover:text-fg"}`}>{t}</button>)}
        </div>
        <Button variant="ghost" size="sm" className="shrink-0 whitespace-nowrap" onClick={() => { setActive(false); setOpen(true); }}><SlidersHorizontal className="size-4" aria-hidden />{tr("ui.trade.chart.chartPanel.chiBao")}</Button>
      </div>
      <div className="min-h-0 flex-1"><PriceChart hideTools={hideTools} symbol={symbol} tf={tf} userId={user?.id} decimals={decimals} tick={tick} prefs={prefs} onPrefs={update} levels={levels} tags={tags} onClosePos={onClosePos} scenario={scenario} order={order} onOpenPanel={() => { setActive(true); setOpen(true); }} /></div>
      <IndicatorPanel open={open} onOpenChange={setOpen} prefs={prefs} onPrefs={update} active={active} onActiveChange={setActive} />
    </div>
  );
}
