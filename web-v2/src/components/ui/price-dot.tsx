"use client";
import { useEffect, useState } from "react";
import { DATA_ARIA, RECONNECT_NOTE_MS, type DataState } from "@/lib/feed/hooks";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

/** Chấm trạng thái giá: xanh khi đang nhận giá mới, xám khi tạm chưa có. Không có chữ cảnh báo; chỉ có aria-label cho trình đọc màn hình. */
export function PriceDot({ state, className }: { state: DataState; className?: string }) {
  return <span role="img" aria-label={DATA_ARIA[state]} data-testid="data-state" data-state={state === "live" ? "live" : "idle"} className={cn("inline-block size-2 shrink-0 rounded-full", state === "live" ? "bg-up" : "bg-muted", className)} />;
}

/** true khi mất kết nối liên tục quá RECONNECT_NOTE_MS (mặc định 30 giây): lúc đó mới hiện một dòng nhỏ "Đang kết nối lại". */
export function useLongOffline(offline: boolean, afterMs = RECONNECT_NOTE_MS): boolean {
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!offline) { setLong(false); return; }
    const t = setTimeout(() => setLong(true), afterMs);
    return () => clearTimeout(t);
  }, [offline, afterMs]);
  return long;
}
export function ReconnectNote({ offline }: { offline: boolean }) {
  return useLongOffline(offline) ? <span role="status" className="text-xs text-muted">{tr("ui.ui.priceDot.dangKetNoiLai")}</span> : null;
}
