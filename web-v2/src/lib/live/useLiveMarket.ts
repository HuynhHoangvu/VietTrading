"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { GATEWAY_WS_URL } from "@/lib/config";
import { getToken, refresh } from "@/lib/auth/session";
import { emptyState, LiveSocket, MAX_TRADES, reduceLive, type WSCtor } from "./client";
import type { BookMsg, LiveState, LiveStatus, TradePrint, Tick } from "./types";

export interface UseLiveMarketOptions {
  /** Giữ tick giá (mặc định true). Gateway luôn gửi tick của symbol đã đăng ký. */
  tick?: boolean;
  book?: boolean;
  trades?: boolean;
  /** Im lặng quá ngần này mili giây khi đang nối thì coi là stale (mặc định 15000; gateway tự báo stale sau ~10s). */
  staleMs?: number;
  maxTrades?: number;
  // Chỉ cho test / môi trường đặc biệt:
  url?: string;
  token?: () => string | null;
  WebSocketImpl?: WSCtor;
  backoff?: (attempt: number) => number;
}

export interface LiveMarket {
  tick?: Tick;
  book?: BookMsg;
  /** Mới nhất trước. */
  trades: TradePrint[];
  /** Hợp đồng mô phỏng (từ cờ simulated của sổ lệnh/khớp lệnh gateway); undefined khi chưa có tin. */
  simulated?: boolean;
  status: LiveStatus;
  connected: boolean;
  /** Dữ liệu không còn đáng tin: gateway báo stale, hoặc đang nối mà im lặng quá staleMs, hoặc đã mất kết nối khi từng có dữ liệu. Chưa có tin nào thì false (hiển thị "đang tải"). */
  stale: boolean;
  /** Tuổi tin cuối (ms), null nếu chưa có. */
  ageMs: number | null;
}

/** Giá trực tiếp của MỘT hợp đồng qua gateway: tick, sổ lệnh, khớp lệnh. Nối lại có backoff, dừng khi tab ẩn. */
export function useLiveMarket(symbol: string | null | undefined, opts: UseLiveMarketOptions = {}): LiveMarket {
  const { tick = true, book = false, trades = false, staleMs = 15_000, maxTrades = MAX_TRADES } = opts;
  const [state, setState] = useState<LiveState>(emptyState);
  const [status, setStatus] = useState<LiveStatus>("idle");
  const [now, setNow] = useState(() => Date.now());
  const o = useRef(opts);
  o.current = opts;

  useEffect(() => {
    setState(emptyState());
    if (!symbol) { setStatus("idle"); return; }
    const sym = symbol;
    const sock = new LiveSocket({
      url: o.current.url ?? GATEWAY_WS_URL, symbol: sym, book, trades,
      token: o.current.token ?? getToken, refreshToken: refresh,
      WebSocketImpl: o.current.WebSocketImpl, backoff: o.current.backoff,
      onStatus: setStatus,
      onMessage: (m) => setState((s) => reduceLive(s, m, sym, Date.now(), maxTrades)),
    });
    sock.start();
    const vis = () => (document.hidden ? sock.pause() : sock.resume());
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", vis);
    if (document.hidden) sock.pause();
    return () => { document.removeEventListener("visibilitychange", vis); window.removeEventListener("online", vis); sock.stop(); };
  }, [symbol, book, trades, maxTrades]);

  useEffect(() => { // đồng hồ để stale tự cập nhật khi không có tin
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return useMemo(() => {
    const connected = status === "open";
    const has = state.lastMessageAt > 0;
    const ageMs = has ? Math.max(0, now - state.lastMessageAt) : null;
    const flagged = !!(state.book?.stale || state.tick?.stale);
    const stale = has && (flagged || !connected || (ageMs ?? 0) > staleMs);
    const simulated = state.book?.simulated;
    return { tick: tick ? state.tick : undefined, book: book ? state.book : undefined, trades: trades ? state.trades : [], simulated, status, connected, stale, ageMs };
  }, [state, status, now, staleMs, tick, book, trades]);
}
