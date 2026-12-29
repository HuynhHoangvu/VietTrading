"use client";
import * as T from "@radix-ui/react-tabs";
import * as React from "react";
import { cn } from "@/lib/utils";

export const Tabs = T.Root;
export const TabsContent = ({ className, ...p }: React.ComponentProps<typeof T.Content>) => <T.Content className={cn("pt-3 outline-none", className)} {...p} />;
export const TabsList = ({ className, ...p }: React.ComponentProps<typeof T.List>) => <T.List className={cn("flex overflow-x-auto border-b border-line [scrollbar-width:none]", className)} {...p} />;
export const TabsTrigger = ({ className, ...p }: React.ComponentProps<typeof T.Trigger>) => (
  <T.Trigger className={cn("min-h-11 shrink-0 border-b-2 border-transparent px-3 text-sm font-medium -outline-offset-2! text-muted hover:text-fg data-[state=active]:border-brand data-[state=active]:text-brand-text md:min-h-10", className)} {...p} />
);
