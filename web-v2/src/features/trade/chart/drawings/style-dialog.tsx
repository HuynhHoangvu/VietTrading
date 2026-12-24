"use client";
import { Copy, Eye, EyeOff, Lock, LockOpen, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Interaction } from "./interaction";
import { getTool } from "./registry";
import { COLOR_TOKENS, type ColorToken, type Drawing } from "./types";
import { tr, trMap } from "@/i18n/runtime";

/** Lớp Tailwind phải viết đủ chữ để được sinh ra; mỗi token màu một lớp nền. */
const SWATCH: Record<ColorToken, string> = { brand: "bg-brand-text", up: "bg-up", down: "bg-down", ref: "bg-ref", text: "bg-fg", muted: "bg-muted" };
const COLOR_NAME: Record<ColorToken, string> = trMap({ brand: "ui.trade.chart.drawings.color.brand", up: "ui.trade.chart.drawings.color.up", down: "ui.trade.chart.drawings.color.down", ref: "ui.trade.chart.drawings.color.ref", text: "ui.trade.chart.drawings.color.text", muted: "ui.trade.chart.drawings.color.muted" });
const WIDTHS = [1, 1.5, 2, 3, 4];
const FIELD = "min-h-11 rounded-sm border border-line bg-bg px-2 text-xs md:min-h-8";

/** Hộp thuộc tính của hình đang chọn: màu (token), độ dày, kiểu nét, nhãn, khoá, ẩn, nhân bản, xoá. `extra` cho công cụ thêm nút riêng (vd "Đặt theo hình"). */
export function StyleDialog({ ctrl, drawing: d, extra }: { ctrl: Interaction; drawing: Drawing; extra?: ReactNode }) {
  const tool = getTool(d.tool);
  return (
    <div role="group" aria-label={tr("ui.trade.chart.drawings.styleDialog.thuocTinhBanVe")} data-testid="drawing-props" className="flex items-center gap-2 py-1 max-sm:overflow-x-auto sm:flex-wrap [&>*]:shrink-0">
      <span className="text-xs font-medium">{tool?.label}</span>
      <div role="radiogroup" aria-label={tr("ui.trade.chart.drawings.styleDialog.mauNet")} className="flex gap-1">
        {COLOR_TOKENS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={d.style.color === c} aria-label={tr("ui.trade.chart.drawings.styleDialog.mau", { p1: COLOR_NAME[c] })} disabled={d.locked}
            onClick={() => ctrl.patch(d.id, { style: { ...d.style, color: c } })}
            className={cn("size-6 border border-line", SWATCH[c], d.style.color === c && "outline outline-2 outline-offset-1 outline-fg", d.locked && "opacity-50")} />
        ))}
      </div>
      <select aria-label={tr("ui.trade.chart.drawings.styleDialog.doDayNet")} value={d.style.width} disabled={d.locked} onChange={(e) => ctrl.patch(d.id, { style: { ...d.style, width: Number(e.target.value) } })} className={FIELD}>
        {(WIDTHS.includes(d.style.width) ? WIDTHS : [...WIDTHS, d.style.width].sort()).map((w) => <option key={w} value={w}>{w} px</option>)}
      </select>
      <select aria-label={tr("ui.trade.chart.drawings.styleDialog.kieuNet")} value={d.style.dash} disabled={d.locked} onChange={(e) => ctrl.patch(d.id, { style: { ...d.style, dash: e.target.value as "solid" | "dashed" } })} className={FIELD}>
        <option value="solid">{tr("ui.trade.chart.drawings.styleDialog.lien")}</option><option value="dashed">{tr("ui.trade.chart.drawings.styleDialog.dut")}</option>
      </select>
      <input aria-label={d.tool === "text" ? tr("ui.trade.chart.drawings.styleDialog.noiDungGhiChu") : tr("ui.trade.chart.drawings.styleDialog.nhan")} placeholder={tr("ui.trade.chart.drawings.styleDialog.nhan")} value={d.text ?? ""} maxLength={120} disabled={d.locked}
        onChange={(e) => ctrl.patch(d.id, { text: e.target.value }, true)} className={`${FIELD} w-32`} />
      <Button variant="ghost" size="sm" aria-pressed={!!d.locked} aria-label={d.locked ? tr("ui.trade.chart.drawings.styleDialog.moKhoaBanVe") : tr("ui.trade.chart.drawings.styleDialog.khoaBanVe")} onClick={() => ctrl.patch(d.id, { locked: !d.locked })}>{d.locked ? <Lock className="size-4" aria-hidden /> : <LockOpen className="size-4" aria-hidden />}</Button>
      <Button variant="ghost" size="sm" aria-pressed={!!d.hidden} aria-label={d.hidden ? tr("ui.trade.chart.drawings.styleDialog.hienBanVeNay") : tr("ui.trade.chart.drawings.styleDialog.anBanVeNay")} onClick={() => ctrl.patch(d.id, { hidden: !d.hidden })}>{d.hidden ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}</Button>
      <Button variant="ghost" size="sm" aria-label={tr("ui.trade.chart.drawings.styleDialog.nhanBanBanVe")} onClick={() => ctrl.duplicate(d.id)}><Copy className="size-4" aria-hidden /></Button>
      <Button variant="ghost" size="sm" aria-label={tr("ui.trade.chart.drawings.styleDialog.xoaBanVeDa")} disabled={d.locked} onClick={() => ctrl.remove(d.id)}><Trash2 className="size-4" aria-hidden /></Button>
      {extra}
    </div>
  );
}
