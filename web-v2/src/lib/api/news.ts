"use client";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GATEWAY_WS_URL, MOCK_ENABLED } from "@/lib/config";
import { getToken } from "@/lib/auth/session";
import { api, unwrap } from "./client";
import type { components } from "./schema";

/** Tin tức vĩ mô và lịch kinh tế (nguồn công khai, xem services/collector/news.py). Tin mới đến qua WebSocket kênh news, có polling 5 phút làm dự phòng. */
export type NewsItem = components["schemas"]["NewsItem"];
export const useHeadlines = (limit = 8) => useQuery({ queryKey: ["news", "headline", limit], refetchInterval: 300_000,
  queryFn: () => unwrap(api.GET("/news", { params: { query: { kind: "headline", page_size: limit } } })) });
export const useUpcomingEvents = (limit = 8, impact?: "High" | "Medium" | "Low") => useQuery({ queryKey: ["news", "events", limit, impact], refetchInterval: 300_000,
  queryFn: () => unwrap(api.GET("/news", { params: { query: { upcoming: true, page_size: limit, ...(impact ? { impact } : {}) } } })) });

/** Mở một kết nối tới gateway (news=1); mỗi tin mới thì làm mới danh sách. Trả true khi đang nối. Không nối trong chế độ mock. */
export function useNewsPush(): boolean {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (MOCK_ENABLED) return;
    let ws: WebSocket | null = null, timer: ReturnType<typeof setTimeout> | null = null, attempt = 0, dead = false;
    const connect = () => {
      const tok = getToken();
      ws = new WebSocket(`${GATEWAY_WS_URL}?news=1`, tok ? ["gw.v1", `bearer.${tok}`] : ["gw.v1"]);
      ws.onopen = () => { attempt = 0; setOpen(true); };
      ws.onmessage = () => void qc.invalidateQueries({ queryKey: ["news"] });
      ws.onclose = () => { setOpen(false); if (!dead) timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++)); };
    };
    connect();
    return () => { dead = true; if (timer) clearTimeout(timer); if (ws) { ws.onclose = null; ws.close(); } };
  }, [qc]);
  return open;
}
