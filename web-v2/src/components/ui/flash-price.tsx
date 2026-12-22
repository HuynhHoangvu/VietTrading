"use client";
import type { ReactNode } from "react";
import { useFlashDirection } from "@/lib/ui/flash";
import { usePrefersReducedMotion } from "@/lib/ui/reduced-motion";
import { cn } from "@/lib/utils";

/** Giá chớp nền xanh khi tăng, đỏ khi giảm rồi mờ dần (màu lấy từ token up/down). Giảm chuyển động: không có nền và không có hoạt ảnh, chỉ đổi màu chữ.
 *  `value` là chuỗi thập phân để so sánh; `children` là cách hiển thị (mặc định in chính value). `disabled`: không chớp khi dữ liệu cũ hoặc vừa kết nối lại. */
export function FlashPrice({ value, children, disabled, className, ...rest }: { value: string | undefined; children?: ReactNode; disabled?: boolean; className?: string } & Omit<React.HTMLAttributes<HTMLSpanElement>, "children">) {
  const dir = useFlashDirection(value, { disabled }), reduced = usePrefersReducedMotion();
  return (
    <span
      data-flash={dir ?? undefined} data-motion={reduced ? "reduced" : undefined}
      className={cn("rounded-sm px-0.5", !reduced && "transition-colors duration-500", dir === "up" && "text-up", dir === "down" && "text-down", !reduced && dir === "up" && "bg-up/20", !reduced && dir === "down" && "bg-down/20", className)}
      {...rest}
    >{children ?? value}</span>
  );
}
