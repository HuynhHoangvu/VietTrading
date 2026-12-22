"use client";
import * as M from "@radix-ui/react-dropdown-menu";
import { MoreVertical } from "lucide-react";
import type { ReactNode } from "react";

export interface MenuItem { label: string; onSelect: () => void; disabled?: boolean; danger?: boolean }
/** Menu ba chấm (Radix DropdownMenu: bàn phím, focus, Escape có sẵn). Mục cao 44px để chạm được trên điện thoại. */
/** compact: nút nhỏ (20px) trên màn hình rộng, dùng trong chú giải biểu đồ để mỗi dòng chỉ cao 20px. Màn hình cảm ứng vẫn giữ vùng chạm 44px. */
export function KebabMenu({ label, items, trigger, compact }: { label: string; items: MenuItem[]; trigger?: ReactNode; compact?: boolean }) {
  return (
    <M.Root>
      <M.Trigger aria-label={label} className={`inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted hover:bg-brand-soft ${compact ? "md:size-5" : "md:size-8"}`}>{trigger ?? <MoreVertical className="size-4" aria-hidden />}</M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={4} className="z-50 min-w-44 rounded-md border border-line bg-bg p-1 shadow-lg">
          {items.map((it) => (
            <M.Item key={it.label} disabled={it.disabled} onSelect={it.onSelect} className={`flex min-h-11 cursor-pointer items-center rounded-sm px-3 text-sm outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-brand-soft md:min-h-9 ${it.danger ? "text-down" : ""}`}>{it.label}</M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
