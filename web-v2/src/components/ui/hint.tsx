"use client";
import { CircleHelp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { tr, trMap } from "@/i18n/runtime";

/** Giải thích ngắn cho thuật ngữ, khoá theo mã (không theo nhãn, vì nhãn đổi theo ngôn ngữ). Một nơi duy nhất để sửa lời. */
export type HintId = "Equity" | "marginUsed" | "freeMargin" | "marginNeeded" | "marginLevel" | "ibCommission";
export const HINTS: Record<HintId, string> = trMap({
  Equity: "ui.hint.Equity", marginUsed: "ui.hint.marginUsed", freeMargin: "ui.hint.freeMargin",
  marginNeeded: "ui.hint.marginNeeded", marginLevel: "ui.hint.marginLevel", ibCommission: "ui.hint.ibCommission",
});

export function Hint({ text, className }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false), id = useId(), ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <span ref={ref} className={cn("relative inline-flex align-middle", className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={tr("ui.ui.hint.giaiThich")} aria-expanded={open} aria-describedby={open ? id : undefined} onClick={() => setOpen(true)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} className="relative inline-flex size-4 after:absolute after:-inset-3 items-center justify-center rounded-full text-muted hover:text-fg focus-visible:outline focus-visible:outline-2">
        <CircleHelp className="size-3.5" aria-hidden />
      </button>
      {open && <span role="tooltip" id={id} className="absolute left-1/2 top-full z-40 mt-1 w-56 -translate-x-1/2 rounded-md border border-line bg-bg p-2 text-xs font-normal normal-case leading-snug text-fg shadow-lg">{text}</span>}
    </span>
  );
}
