"use client";
import * as T from "@radix-ui/react-toast";
import { X } from "lucide-react";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { tr } from "@/i18n/runtime";

type Item = { id: number; title: string; description?: string; tone?: "default" | "error" };
const Ctx = createContext<(t: Omit<Item, "id">) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const push = useCallback((t: Omit<Item, "id">) => setItems((l) => [...l, { ...t, id: Date.now() + Math.random() }]), []);
  return (
    <Ctx.Provider value={push}>
      <T.Provider swipeDirection="right" duration={6000}>
        {children}
        {items.map((i) => (
          <T.Root key={i.id} onOpenChange={(o) => !o && setItems((l) => l.filter((x) => x.id !== i.id))} className={`flex items-start gap-2 rounded-lg border bg-bg p-3 shadow-lg ${i.tone === "error" ? "border-down" : "border-line"}`}>
            <div className="min-w-0 flex-1">
              <T.Title className="text-sm font-semibold">{i.title}</T.Title>
              {i.description && <T.Description className="text-sm text-muted">{i.description}</T.Description>}
            </div>
            <T.Close aria-label={tr("ui.ui.toast.dongThongBao")} className="-m-2 inline-flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-brand-soft"><X className="size-4" aria-hidden /></T.Close>
          </T.Root>
        ))}
        <T.Viewport className="fixed inset-x-0 top-14 z-[60] mx-auto flex w-full max-w-sm flex-col gap-2 px-4 outline-none lg:inset-x-auto lg:bottom-4 lg:right-4 lg:mx-0" />
      </T.Provider>
    </Ctx.Provider>
  );
}
