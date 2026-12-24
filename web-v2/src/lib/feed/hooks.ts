"use client";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getFeed, type FeedStatus, type Tick } from "./feed";
import { trMap } from "@/i18n/runtime";

export type Quote = Pick<Tick, "bid" | "ask" | "last" | "ts" | "stale" | "status" | "as_of" | "max_age_ms">;
/** live = đang nhận giá mới; stale = nguồn báo cũ, im lặng quá STALE_MS hoặc chưa có giá; offline = mất kết nối gateway.
 *  Không có trạng thái "chậm": khách chỉ thấy chấm xanh/xám, không thấy chữ cảnh báo. Logic đặt lệnh vẫn chặn lệnh thị trường khi stale/offline. */
export type DataState = "live" | "stale" | "offline";
export const STALE_MS = 15_000;
export function dataState(status: FeedStatus, q: Quote | undefined, now: number): DataState {
  if (status === "retrying") return "offline";
  if (!q) return status === "open" ? "stale" : "offline";
  const age = now - q.ts;
  if (q.stale || age > (q.max_age_ms ?? STALE_MS)) return "stale"; // nguồn trễ (yahoo) báo ngưỡng riêng qua max_age_ms
  return "live";
}
/** Nhãn ngắn cho trình đọc màn hình (chấm trạng thái giá), không hiện thành chữ. */
export const DATA_ARIA: Record<DataState, string> = trMap({ live: "ui.feed.dataAria.live", stale: "ui.feed.dataAria.stale", offline: "ui.feed.dataAria.stale" });
export const RECONNECT_NOTE_MS = 30_000;

export function useFeedStatus(): FeedStatus {
  const feed = getFeed();
  return useSyncExternalStore((l) => feed.onStatus(l), () => feed.status, () => "idle" as FeedStatus);
}

/** Giá trực tiếp của nhiều hợp đồng qua Feed dùng chung. */
export function useQuotes(symbols: string[]) {
  const key = symbols.join(",");
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [now, setNow] = useState(() => Date.now());
  const status = useFeedStatus();
  useEffect(() => {
    const feed = getFeed();
    const offs = key.split(",").filter(Boolean).map((s) => feed.subscribe(`tick:${s}`, (e) => {
      if (e.type !== "tick") return;
      setQuotes((q) => ({ ...q, [e.symbol]: { bid: e.bid, ask: e.ask, last: e.last, ts: e.ts, stale: e.stale, status: e.status, as_of: e.as_of, max_age_ms: e.max_age_ms } }));
    }));
    const t = setInterval(() => setNow(Date.now()), 2000);
    return () => { offs.forEach((f) => f()); clearInterval(t); };
  }, [key]);
  return useMemo(() => ({ quotes, status, now, stateOf: (s: string) => dataState(status, quotes[s], now) }), [quotes, status, now]);
}
