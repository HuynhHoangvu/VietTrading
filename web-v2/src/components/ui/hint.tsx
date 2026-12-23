"use client";
import { CircleHelp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Giải thích ngắn cho thuật ngữ. Một nơi duy nhất để sửa lời, Stat tự gắn dấu ? theo nhãn. */
export const HINTS: Record<string, string> = {
  "Equity": "Vốn thực của tài khoản: số dư cộng lãi lỗ chưa chốt của các vị thế đang mở.",
  "Ký quỹ đang dùng": "Phần tiền bị giữ lại để duy trì các vị thế đang mở.",
  "Ký quỹ khả dụng": "Tiền còn lại có thể dùng để mở vị thế mới.",
  "Ký quỹ cần": "Số tiền cần giữ lại để mở lệnh này, tính theo khối lượng và đòn bẩy.",
  "Mức ký quỹ": "Equity chia cho ký quỹ đang dùng. Càng thấp càng gần ngưỡng bị đóng vị thế.",
  "Hoa hồng IB phát sinh": "Hoa hồng tính cho các IB từ phí giao dịch của khách thuộc nhánh của họ.",
};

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
      <button type="button" aria-label="Giải thích" aria-expanded={open} aria-describedby={open ? id : undefined} onClick={() => setOpen(true)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} className="inline-flex size-4 items-center justify-center rounded-full text-muted hover:text-fg focus-visible:outline focus-visible:outline-2">
        <CircleHelp className="size-3.5" aria-hidden />
      </button>
      {open && <span role="tooltip" id={id} className="absolute left-1/2 top-full z-40 mt-1 w-56 -translate-x-1/2 rounded-md border border-line bg-bg p-2 text-xs font-normal normal-case leading-snug text-fg shadow-lg">{text}</span>}
    </span>
  );
}
