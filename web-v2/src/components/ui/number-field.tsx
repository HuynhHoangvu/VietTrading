"use client";
import { Minus, Plus } from "lucide-react";
import { Decimal, dec, roundToStep } from "@/lib/money";
import { Field } from "./input";
import { tr } from "@/i18n/runtime";

/** Chuẩn hoá chữ gõ vào: dấu phẩy thành chấm, bỏ ký tự lạ, chỉ giữ một dấu chấm. */
export function sanitizeNumber(raw: string): string {
  const s = raw.replace(",", ".").replace(/[^0-9.]/g, "");
  const i = s.indexOf(".");
  return i < 0 ? s : s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, "");
}
/** Bấm +/-: cộng/trừ đúng một bước bằng Decimal (không sai số float), không xuống dưới `min`. */
export function stepValue(value: string, step: string, dir: 1 | -1, min?: string): string {
  const st = dec(step); if (!st || st.lte(0)) return value;
  const dp = Math.max(0, st.decimalPlaces());
  const cur = dec(value);
  if (!cur) return (dec(min) ?? st).toFixed(dp);
  let next = cur.plus(st.mul(dir));
  const mn = dec(min); if (mn && next.lt(mn)) next = mn;
  if (next.lt(0)) next = new Decimal(0);
  return next.toFixed(dp);
}

export function NumberField({ id, label, value, onChange, step, min, error, hint, disabled, suffix, placeholder, dense }: {
  dense?: boolean; id: string; label: string; value: string; onChange: (v: string) => void; step: string; min?: string; error?: string; hint?: string; disabled?: boolean; suffix?: string; placeholder?: string;
}) {
  const btn = `inline-flex size-11 shrink-0 items-center justify-center text-muted hover:bg-brand-soft disabled:opacity-40 ${dense ? "lg:size-8" : "md:size-10"}`;
  return (
    <Field label={label} htmlFor={id} error={error} hint={hint}>
      <div className={`flex items-stretch overflow-hidden rounded-md border bg-bg ${error ? "border-down" : "border-line"}`}>
        <button type="button" className={btn} disabled={disabled} aria-label={tr("ui.ui.numberField.giam", { label })} onClick={() => onChange(stepValue(value, step, -1, min))}><Minus className="size-4" aria-hidden /></button>
        <input id={id} value={value} disabled={disabled} inputMode="decimal" autoComplete="off" enterKeyHint="done" placeholder={placeholder} aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => onChange(sanitizeNumber(e.target.value))}
          onBlur={() => { const d = dec(value); if (d && d.gt(0)) onChange(roundToStep(d, new Decimal(step))); }}
          className={`min-h-11 w-full min-w-0 bg-transparent px-1 text-center text-base tabular-nums text-fg disabled:opacity-60 md:text-sm ${dense ? "lg:min-h-8" : "md:min-h-10"}`} />
        {suffix && <span className="flex items-center pr-1 text-xs text-muted">{suffix}</span>}
        <button type="button" className={btn} disabled={disabled} aria-label={tr("ui.ui.numberField.tang", { label })} onClick={() => onChange(stepValue(value, step, 1, min))}><Plus className="size-4" aria-hidden /></button>
      </div>
    </Field>
  );
}
