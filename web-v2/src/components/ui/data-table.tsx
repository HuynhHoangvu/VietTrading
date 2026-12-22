import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Col<T> { key: string; label: string; render: (r: T) => ReactNode; align?: "right"; /** chỉ hiện ở bảng (máy tính), thẻ điện thoại bỏ qua */ hideCard?: boolean; primary?: boolean }
/** Bảng ở màn hình rộng, thẻ xếp dọc ở điện thoại (không cuộn ngang). */
export function DataTable<T>({ cols, rows, rowKey, caption }: { cols: Col<T>[]; rows: T[]; rowKey: (r: T) => string | number; caption: string }) {
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-xs">
          <caption className="sr-only">{caption}</caption>
          <thead><tr className="border-b border-line text-muted">{cols.map((c) => <th key={c.key} scope="col" className={cn("whitespace-nowrap px-2 py-1.5 font-medium", c.align === "right" ? "text-right" : "text-left")}>{c.label}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={rowKey(r)} className="border-b border-line last:border-0 hover:bg-bg-alt">{cols.map((c) => <td key={c.key} className={cn("whitespace-nowrap px-2 py-1.5 tabular-nums", c.align === "right" && "text-right")}>{c.render(r)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden" aria-label={caption}>
        {rows.map((r) => (
          <li key={rowKey(r)} className="rounded-md border border-line p-3 text-sm">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              {cols.filter((c) => !c.hideCard).map((c) => <div key={c.key} className={c.primary ? "col-span-2" : ""}><dt className="text-[11px] text-muted">{c.label}</dt><dd className="tabular-nums">{c.render(r)}</dd></div>)}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
