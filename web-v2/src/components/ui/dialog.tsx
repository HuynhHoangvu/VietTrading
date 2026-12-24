"use client";
import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;
const SIDE = {
  center: "left-1/2 top-1/2 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg",
  bottom: "inset-x-0 bottom-0 max-h-[88dvh] rounded-t-lg pb-[max(1rem,env(safe-area-inset-bottom))]",
} as const;

/** side: center = hộp thoại; bottom = ngăn kéo cho điện thoại. */
export function DialogContent({ title, description, side = "center", className, children }: { title: string; description?: string; side?: keyof typeof SIDE; className?: string; children: ReactNode }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-40 bg-overlay" />
      <D.Content className={cn("fixed z-50 overflow-auto border border-line bg-bg p-4 shadow-xl", SIDE[side], className)}>
        <div className="mb-3 flex items-start justify-between gap-2">
          <D.Title className="text-base font-semibold">{title}</D.Title>
          <D.Close aria-label={tr("ui.ui.dialog.dong")} className="-mr-2 -mt-2 inline-flex size-11 items-center justify-center rounded-md hover:bg-brand-soft"><X className="size-5" aria-hidden /></D.Close>
        </div>
        {description ? <D.Description className="mb-3 text-sm text-muted">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
        {children}
      </D.Content>
    </D.Portal>
  );
}
