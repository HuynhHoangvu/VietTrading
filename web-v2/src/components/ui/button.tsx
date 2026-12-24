import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

// Đỏ đô chỉ ở nút và liên kết; lãi/lỗ dùng màu thị trường.
export const buttonVariants = cva(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 md:min-h-10",
  {
    variants: {
      variant: {
        primary: "bg-brand text-on-brand hover:bg-brand-dark",
        outline: "border border-line bg-bg text-fg hover:bg-brand-soft",
        ghost: "text-fg hover:bg-brand-soft",
        buy: "bg-up text-bg hover:opacity-90",
        sell: "bg-down text-bg hover:opacity-90",
        link: "px-1 text-brand-text underline-offset-4 hover:underline",
      },
      size: { default: "", sm: "min-h-11 min-w-11 px-3 text-xs md:min-h-8 md:min-w-0", icon: "min-w-11 px-0 md:min-w-10" },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants> & { asChild?: boolean; loading?: boolean };

export const Button = React.forwardRef<HTMLButtonElement, Props>(({ className, variant, size, asChild, loading, children, disabled, type, ...p }, ref) => {
  const C = asChild ? Slot : "button";
  return (
    <C ref={ref} type={asChild ? undefined : (type ?? "button")} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} aria-busy={loading || undefined} {...p}>
      {asChild ? children : (<>{loading && <Loader2 className="size-4 animate-spin" aria-hidden />}{children}</>)}
    </C>
  );
});
Button.displayName = "Button";
