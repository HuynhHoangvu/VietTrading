import type { LiveMsg, LiveState, LiveStatus } from "./types";

export const MAX_TRADES = 100;
export const emptyState = (): LiveState => ({ trades: [], lastMessageAt: 0 });

/** Gộp một tin vào trạng thái (hàm thuần). Tin của symbol khác bị bỏ. */
export function reduceLive(s: LiveState, m: LiveMsg, symbol: string, now: number, maxTrades = MAX_TRADES): LiveState {
  if (m.symbol !== symbol) return s;
  switch (m.type) {
    case "tick": return { ...s, tick: m, lastMessageAt: now };
    case "orderbook": return { ...s, book: m, lastMessageAt: now };
    case "trades": {
      const incoming = [...m.trades].reverse(); // gateway gửi cũ trước; ta giữ mới nhất trước
      if (m.snapshot) return { ...s, trades: incoming.slice(0, maxTrades), lastMessageAt: now };
      const seen = new Set(s.trades.map((t) => t.id));
      const fresh = incoming.filter((t) => !seen.has(t.id));
      return { ...s, trades: [...fresh, ...s.trades].slice(0, maxTrades), lastMessageAt: now };
    }
  }
}

/** Lùi theo cấp số nhân có jitter, 0.5s .. 30s. */
export const backoffMs = (attempt: number, rnd = Math.random()) => Math.min(30_000, 500 * 2 ** attempt) * (0.5 + rnd / 2);

export type WSCtor = new (url: string, protocols?: string | string[]) => WebSocket;
export interface LiveSocketOpts {
  url: string;
  symbol: string;
  book?: boolean;
  trades?: boolean;
  /** Access token (đi qua subprotocol `bearer.<jwt>`, không qua query). */
  token?: () => string | null;
  /** Gọi khi gateway đóng 1008 (token hết hạn / client chậm): xin token mới rồi mới nối lại. */
  refreshToken?: () => Promise<unknown>;
  onMessage: (m: LiveMsg) => void;
  onStatus: (s: LiveStatus) => void;
  WebSocketImpl?: WSCtor;
  backoff?: (attempt: number) => number;
}

/** Một kết nối tới gateway cho MỘT symbol: nối lại có backoff, tạm dừng khi tab ẩn (pause/resume). Không phụ thuộc React. */
export class LiveSocket {
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private paused = false;
  constructor(private o: LiveSocketOpts) {}

  static query(symbol: string, book?: boolean, trades?: boolean): string {
    const q = new URLSearchParams({ symbols: symbol });
    if (book) q.set("book", "1");
    if (trades) q.set("trades", "1");
    return q.toString();
  }

  start() { this.stopped = false; this.paused = false; this.connect(); }
  stop() { this.stopped = true; this.teardown(); this.o.onStatus("idle"); }
  pause() { if (this.stopped) return; this.paused = true; this.teardown(); this.o.onStatus("paused"); }
  resume() { if (this.stopped || !this.paused) return; this.paused = false; this.attempt = 0; this.connect(); }

  private teardown() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; ws.close(); }
  }

  private connect() {
    if (this.stopped || this.paused || this.ws) return;
    const Ctor = this.o.WebSocketImpl ?? WebSocket;
    const tok = this.o.token?.();
    this.o.onStatus("connecting");
    const ws = new Ctor(`${this.o.url}?${LiveSocket.query(this.o.symbol, this.o.book, this.o.trades)}`, tok ? ["gw.v1", `bearer.${tok}`] : ["gw.v1"]);
    this.ws = ws;
    ws.onopen = () => { this.attempt = 0; this.o.onStatus("open"); };
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(String(ev.data)) as LiveMsg;
        if (m && (m.type === "tick" || m.type === "orderbook" || m.type === "trades")) this.o.onMessage(m);
      } catch { /* bỏ khung lỗi */ }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopped || this.paused) return;
      this.o.onStatus("retrying");
      const wait = (this.o.backoff ?? backoffMs)(this.attempt++);
      const go = () => { this.timer = setTimeout(() => { this.timer = null; this.connect(); }, wait); };
      if (ev.code === 1008 && this.o.refreshToken) void this.o.refreshToken().catch(() => undefined).finally(go); else go();
    };
    ws.onerror = () => { /* onclose xử lý nối lại */ };
  }
}
