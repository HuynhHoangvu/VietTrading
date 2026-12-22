import * as React from "react";
import { cn } from "@/lib/utils";

type Props = React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean };
/** text-base (16px) để iOS không tự phóng to khi chạm vào ô nhập. */
export const Input = React.forwardRef<HTMLInputElement, Props>(({ className, invalid, ...p }, ref) => (
  <input ref={ref} aria-invalid={invalid || undefined}
    className={cn("min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base text-fg placeholder:text-muted disabled:opacity-60 aria-[invalid=true]:border-down md:min-h-10 md:text-sm", className)} {...p} />
));
Input.displayName = "Input";

export function Field({ label, htmlFor, error, hint, children }: { label: string; htmlFor: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-medium">{label}</label>
      {children}
      {hint && !error && <p className="text-xs text-muted">{hint}</p>}
      {error && <p id={`${htmlFor}-error`} role="alert" className="text-xs text-down">{error}</p>}
    </div>
  );
}
