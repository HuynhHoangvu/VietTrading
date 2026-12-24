"use client";
import { Eye, EyeOff, Layers, List, MousePointer2, Redo2, Ruler, Square, Target, TrendingUp, Type, Undo2, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Interaction, InteractionState } from "./interaction";
import { getTool, toolsByGroup } from "./registry";
import { StyleDialog } from "./style-dialog";
import { GROUP_LABEL, type Drawing, type DrawingGroup } from "./types";
import { tr } from "@/i18n/runtime";

const ICON: Record<DrawingGroup, LucideIcon> = { line: TrendingUp, fib: Layers, shape: Square, annotation: Type, measure: Ruler, position: Target };
const FIELD = "min-h-11 rounded-sm border border-line bg-bg px-2 text-xs md:min-h-8";
const BTN = "inline-flex size-8 md:size-9 shrink-0 items-center justify-center rounded-sm text-muted hover:bg-brand-soft hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent";

function RailButton({ label, icon: I, active, ...rest }: { label: string; icon: LucideIcon; active?: boolean } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  return <button type="button" aria-label={label} title={label} aria-pressed={active} className={cn(BTN, active && "bg-brand-soft text-brand-text")} {...rest}><I className="size-[18px]" aria-hidden /></button>;
}

/** Thanh công cụ vẽ dọc bên trái biểu đồ (kiểu TradingView/OKX), sinh từ registry: mỗi nhóm một nút, bấm mở danh sách công cụ của nhóm bên cạnh. */
export function DrawingToolbar({ ctrl, state, ready }: { ctrl: Interaction; state: InteractionState; ready: boolean }) {
  const { history, tool, selected, visible } = state;
  const items = history.current, groups = toolsByGroup();
  const [open, setOpenKey] = useState<DrawingGroup | "saved" | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0, n: 1 }); // vị trí danh sách (fixed) để không bị thanh cuộn của thanh công cụ cắt
  const setOpen = (k: DrawingGroup | "saved" | null, el?: HTMLElement, count = 1) => {
    setOpenKey(k);
    if (k && el) { const b = el.getBoundingClientRect(); setPos({ x: b.right + 4, y: Math.max(4, Math.min(b.top, innerHeight - (count * 36 + 12))), n: count }); }
  };
  const rail = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest?.("[data-rail]")) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenKey(null); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const menu = "fixed z-50 max-h-[70vh] min-w-44 overflow-y-auto border border-line bg-bg py-1 shadow-md";
  const at = { left: pos.x, top: pos.y };
  const row = "flex min-h-9 w-full items-center px-3 text-left text-xs hover:bg-brand-soft";
  return (
    <aside ref={rail} data-rail aria-label={tr("ui.trade.chart.drawings.toolbar.congCuVe")} className="relative z-30 flex w-9 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line bg-bg py-1 [scrollbar-width:none]">
      <RailButton label={tr("ui.trade.chart.drawings.toolbar.conTroThoatCong")} icon={MousePointer2} active={!tool} disabled={!ready} onClick={() => { ctrl.selectTool(""); setOpen(null); }} />
      {groups.map(({ group, tools }) => (
        <div key={group} className="relative">
          <RailButton label={GROUP_LABEL[group]} icon={ICON[group]} data-tool-group={group} aria-haspopup="menu" aria-expanded={open === group} active={open === group || tools.some((t) => t.id === tool)} disabled={!ready} onClick={(e) => setOpen(open === group ? null : group, e.currentTarget, tools.length)} />
          {open === group && (
            <div role="menu" data-rail aria-label={GROUP_LABEL[group]} className={menu} style={at}>
              {tools.map((t) => <button key={t.id} type="button" role="menuitemradio" aria-checked={tool === t.id} data-tool={t.id} onClick={() => { ctrl.selectTool(t.id); setOpen(null); }} className={cn(row, tool === t.id && "font-semibold text-brand-text")}>{t.label}</button>)}
            </div>
          )}
        </div>
      ))}
      <span aria-hidden className="my-1 h-px w-5 bg-line" />
      <RailButton label={tr("ui.trade.chart.drawings.toolbar.hoanTacBanVe")} icon={Undo2} disabled={!history.past.length} onClick={ctrl.undo} />
      <RailButton label={tr("ui.trade.chart.drawings.toolbar.lamLaiBanVe")} icon={Redo2} disabled={!history.future.length} onClick={ctrl.redo} />
      <RailButton label={visible ? tr("ui.trade.chart.drawings.toolbar.anBanVe") : tr("ui.trade.chart.drawings.toolbar.hienBanVe")} icon={visible ? Eye : EyeOff} active={!visible} disabled={!items.length} onClick={() => ctrl.setVisible(!visible)} />
      {items.length > 0 && (
        <div className="relative">
          <RailButton label={tr("ui.trade.chart.drawings.toolbar.banVeDaLuu", { length: items.length })} icon={List} aria-haspopup="menu" aria-expanded={open === "saved"} active={open === "saved"} onClick={(e) => setOpen(open === "saved" ? null : "saved", e.currentTarget, items.length)} />
          {open === "saved" && (
            <div role="menu" data-rail aria-label={tr("ui.trade.chart.drawings.toolbar.banVeDaLuu2")} className={menu} style={at}>
              {items.map((d, i) => <button key={d.id} type="button" role="menuitemradio" aria-checked={d.id === selected} onClick={() => { ctrl.select(d.id); setOpen(null); }} className={cn(row, d.id === selected && "font-semibold text-brand-text")}>{i + 1}. {d.text || getTool(d.tool)?.label}</button>)}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

/** Lớp phủ nổi ở chân biểu đồ (không đẩy biểu đồ nên hình không dịch khi chọn): hướng dẫn khi đang vẽ, hoặc hộp thuộc tính của hình đang chọn. */
export function DrawingPanel({ ctrl, state, extra }: { ctrl: Interaction; state: InteractionState; extra?: (d: Drawing) => ReactNode }) {
  const { tool, text, pending, selected, history } = state, current = history.current.find((d) => d.id === selected);
  if (!tool && !current) return null;
  return (
    <div className="absolute bottom-9 left-11 z-20 max-w-[calc(100%-12.5rem)] border border-line bg-bg/95 px-2">
      {tool ? <div className="flex flex-wrap items-center gap-2 py-1">
        {tool === "text" && <input aria-label={tr("ui.trade.chart.drawings.toolbar.noiDungGhiChu")} placeholder={tr("ui.trade.chart.drawings.toolbar.nhapGhiChu")} value={text} maxLength={120} onChange={(e) => ctrl.setText(e.target.value)} className={FIELD} />}
        <p role="status" className="text-xs text-muted">{tool === "text" && !text.trim() ? tr("ui.trade.chart.drawings.toolbar.nhapNoiDungGhi") : tr("ui.trade.chart.drawings.toolbar.chonDiemTrenVung", { p1: pending.length + 1, clicksNeeded: ctrl.clicksNeeded() })}</p></div>
        : current && <StyleDialog ctrl={ctrl} drawing={current} extra={extra?.(current)} />}
    </div>
  );
}
