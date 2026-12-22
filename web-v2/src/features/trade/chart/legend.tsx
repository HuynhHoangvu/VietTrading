"use client";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { KebabMenu } from "@/components/ui/menu";
import { isOverlay, moveIndicator, patchIndicator, removeIndicator, toggleCollapsed, toggleMaximized, type ChartPrefs, type Computed } from "@/lib/charts/config";
import type { Bar } from "@/lib/charts/indicators";
import type { PaneLayout } from "@/lib/charts/layout";
import { Decimal } from "@/lib/money";
import { fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const compact = (v: number) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(2)}K` : v.toFixed(2));
export function indicatorValue(kind: string, v: number | null | undefined, decimals: number): string {
  if (v == null) return "—";
  if (kind === "volume") return compact(v);
  if (kind === "rsi") return v.toFixed(2);
  return v.toFixed(kind === "macd" ? decimals + 1 : decimals);
}
const idxOf = (bars: Bar[], time: number | null) => { if (!bars.length) return -1; if (time === null) return bars.length - 1; let lo = 0, hi = bars.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m]!.time < time) lo = m + 1; else hi = m; } return bars[lo]!.time === time ? lo : bars.length - 1; };

/** Số liệu của nến: thay đổi = đóng - mở; biên độ = (cao - thấp) / thấp. Decimal, không float. */
export function candleStats(b: Bar) {
  const o = new Decimal(b.open), c = new Decimal(b.close), ch = c.minus(o);
  return { change: ch, changePct: o.isZero() ? null : ch.div(o).mul(100), range: b.low > 0 ? new Decimal(b.high).minus(b.low).div(b.low).mul(100) : null };
}

interface Props { bars: Bar[]; computed: Computed[]; hover: number | null; layout: PaneLayout; decimals: number; prefs: ChartPrefs; onPrefs: (p: ChartPrefs) => void; onOpenPanel: () => void }

/** Chú giải nổi trên biểu đồ: O H L C, thay đổi, biên độ, giá trị từng chỉ báo tại con trỏ (hoặc nến cuối), và menu thao tác từng ngăn. */
export function Legend({ bars, computed, hover, layout, decimals, prefs, onPrefs, onOpenPanel }: Props) {
  const i = idxOf(bars, hover), b = bars[i];
  const st = b ? candleStats(b) : null;
  const f = (n: number) => fmtNumber(String(n), decimals);
  const up = st ? st.change.gte(0) : true;
  const overlays = computed.filter((c) => isOverlay(c.cfg.kind)), lower = computed.filter((c) => !isOverlay(c.cfg.kind));
  // Giống TradingView: nhiều chỉ báo phủ lên giá thì mặc định gộp thành một dòng "Chỉ báo (n)", bấm mũi tên để mở; ít thì mở sẵn.
  const [foldPick, setFold] = useState<boolean | null>(null), folded = foldPick ?? overlays.length > 2;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 text-[11px] leading-4 [&_button]:pointer-events-auto">
      <div className="absolute left-1 max-w-[calc(100%-4.5rem)] rounded-sm bg-bg/60 px-1 tabular-nums" style={{ top: layout.tops[0] }}>
        {b ? (
          <p data-testid="legend-ohlc">
            <span className="text-muted">{new Date(b.time * 1000).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })}</span>{" "}
            <span>O <b className="font-medium">{f(b.open)}</b></span>{" "}<span>H <b className="font-medium">{f(b.high)}</b></span>{" "}<span>L <b className="font-medium">{f(b.low)}</b></span>{" "}<span>C <b className="font-medium">{f(b.close)}</b></span>{" "}
            <span className={up ? "text-up" : "text-down"}>{up ? "+" : ""}{st!.change.toFixed(decimals)} ({st!.changePct ? `${up ? "+" : ""}${st!.changePct.toFixed(2)}%` : "—"})</span>{" "}
            <span className="text-muted">Biên độ {st!.range ? `${st!.range.toFixed(2)}%` : "—"}</span>
          </p>
        ) : <p className="text-muted">Chưa có nến</p>}
        {overlays.length > 0 && (
          <button type="button" onClick={() => setFold(!folded)} aria-expanded={!folded} aria-label={folded ? "Mở danh sách chỉ báo trên giá" : "Gộp danh sách chỉ báo trên giá"}
            className="pointer-events-auto flex h-5 items-center gap-1 text-muted hover:text-fg">
            {folded ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronUp className="size-3.5" aria-hidden />}{folded && <span>Chỉ báo ({overlays.length})</span>}
          </button>
        )}
        {!folded && overlays.map((c) => <Row key={c.cfg.id} c={c} i={i} decimals={decimals} prefs={prefs} onPrefs={onPrefs} onOpenPanel={onOpenPanel} pane={false} />)}
      </div>
      <div className="pointer-events-auto absolute right-14 flex" style={{ top: layout.tops[0] }}>
        <KebabMenu compact label="Ngăn giá: thao tác" items={[{ label: prefs.maximized === "price" ? "Thu nhỏ ngăn giá" : "Phóng to ngăn giá", onSelect: () => onPrefs(toggleMaximized(prefs, "price")) }, { label: "Bảng chỉ báo", onSelect: onOpenPanel }]} />
      </div>
      {lower.map((c, k) => (
        <div key={c.cfg.id} className="absolute left-1 right-14 w-fit max-w-[calc(100%-4.5rem)] rounded-sm bg-bg/60 px-1" style={{ top: layout.tops[k + 1] }}>
          <Row c={c} i={i} decimals={decimals} prefs={prefs} onPrefs={onPrefs} onOpenPanel={onOpenPanel} pane />
        </div>
      ))}
    </div>
  );
}

function Row({ c, i, decimals, prefs, onPrefs, onOpenPanel, pane }: { c: Computed; i: number; decimals: number; prefs: ChartPrefs; onPrefs: (p: ChartPrefs) => void; onOpenPanel: () => void; pane: boolean }) {
  const id = c.cfg.id, collapsed = !!prefs.collapsed[id];
  const items = [
    ...(pane ? [{ label: "Lên", onSelect: () => onPrefs(moveIndicator(prefs, id, -1)) }, { label: "Xuống", onSelect: () => onPrefs(moveIndicator(prefs, id, 1)) }, { label: collapsed ? "Mở rộng ngăn" : "Thu gọn ngăn", onSelect: () => onPrefs(toggleCollapsed(prefs, id)) }, { label: prefs.maximized === id ? "Thu nhỏ ngăn" : "Phóng to ngăn", onSelect: () => onPrefs(toggleMaximized(prefs, id)) }] : []),
    { label: "Cài đặt", onSelect: onOpenPanel },
    { label: "Ẩn", onSelect: () => onPrefs(patchIndicator(prefs, id, { visible: false })) },
    { label: "Xoá", danger: true, onSelect: () => onPrefs(removeIndicator(prefs, id)) },
  ];
  const shown = c.lines.filter((l) => (c.cfg.kind === "volume" ? true : l.kind !== "hist" || c.cfg.kind === "macd"));
  return (
    <div className="group flex h-5 items-center gap-1" data-testid={`legend-${c.cfg.kind}`}>
      <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: `var(--${c.cfg.color})` }} aria-hidden />
      <span className="font-medium">{c.label}</span>
      {shown.map((l) => <span key={l.key} className={cn("tabular-nums", c.cfg.kind === "bb" && "text-muted")}>{indicatorValue(c.cfg.kind, l.values[i], decimals)}</span>)}
      <span className="md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"><KebabMenu compact label={`${c.label}: thao tác`} items={items} /></span>
    </div>
  );
}
