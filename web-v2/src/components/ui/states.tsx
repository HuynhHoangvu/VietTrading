import { AlertCircle, Inbox, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { friendly } from "@/lib/api/problem";
import { Button } from "./button";
import { Skeleton } from "./skeleton";
import { tr } from "@/i18n/runtime";

const box = "flex flex-col items-center gap-2 rounded-lg border border-dashed border-line px-4 py-8 text-center";

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className={box}>
      <Inbox className="size-7 text-muted" aria-hidden />
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="text-sm text-muted">{hint}</p>}
      {action}
    </div>
  );
}
export function ErrorState({ error, title = tr("ui.ui.states.khongTaiDuocDu"), onRetry }: { error?: unknown; title?: string; onRetry?: () => void }) {
  const f = error === undefined ? null : friendly(error);
  if (f?.forbidden) return <ForbiddenState detail={f.message} />;
  return (
    <div className={box} role="alert">
      <AlertCircle className="size-7 text-down" aria-hidden />
      <p className="text-sm font-medium">{title}</p>
      {f && <p className="text-sm text-muted">{f.message}</p>}
      {onRetry && <Button variant="outline" onClick={onRetry}>{tr("ui.ui.states.thuLai")}</Button>}
    </div>
  );
}
export function ForbiddenState({ detail }: { detail?: string }) {
  return (
    <div className={box} role="alert">
      <Lock className="size-7 text-muted" aria-hidden />
      <p className="text-sm font-medium">{tr("ui.ui.states.banKhongCoQuyen")}</p>
      <p className="text-sm text-muted">{detail ?? tr("ui.ui.states.vaiTroHoacPham")}</p>
    </div>
  );
}
export function LoadingState({ rows = 3, className = "h-12" }: { rows?: number; className?: string }) {
  return <div role="status" aria-label={tr("ui.ui.states.dangTai")} className="space-y-2">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={`${className} w-full`} />)}</div>;
}

/** Bốn trạng thái của mọi vùng dữ liệu: tải, lỗi (kèm thiếu quyền), rỗng, có dữ liệu. */
export function QueryView<T>({ q, empty, rows, render }: {
  q: { isPending: boolean; isError: boolean; error: unknown; data: T | undefined; refetch: () => unknown };
  empty?: { when: (d: T) => boolean; title: string; hint?: string; action?: ReactNode };
  rows?: number; render: (d: T) => ReactNode;
}) {
  if (q.isPending) return <LoadingState rows={rows} />;
  if (q.isError || q.data === undefined) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (empty?.when(q.data)) return <EmptyState title={empty.title} hint={empty.hint} action={empty.action} />;
  return <>{render(q.data)}</>;
}
