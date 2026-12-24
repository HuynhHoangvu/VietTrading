// Client WebSocket dùng chung tới gateway. Giao thức: services/gateway/README.md (?symbols&tf&signals; subprotocol ["gw.v1","bearer.<jwt>"]);
// sự kiện: contracts/events.schema.json (tick.ts là mili giây, candle.time là giây).
import { GATEWAY_WS_URL, MOCK_ENABLED } from "@/lib/config";
import { getToken, refresh } from "@/lib/auth/session";
import { tr } from "@/i18n/runtime";

export type Tick = { v: 1; type: "tick"; symbol: string; ts: number; bid: string; ask: string; last: string; stale?: boolean; status?: string; as_of?: number; max_age_ms?: number };
export type CandleEvent = { v: 1; type: "candle"; symbol: string; timeframe: string; time: number; open: string; high: string; low: string; close: string; volume: string; closed: boolean };
export type FeedEvent = Tick | CandleEvent;
export type FeedStatus = "idle" | "connecting" | "open" | "retrying" | "paused";
type Handler = (e: FeedEvent) => void;

/** Tên kênh nội bộ của một sự kiện: tick:SYM hoặc candle:SYM:TF. */
export const channelOf = (e: FeedEvent): string => (e.type === "tick" ? `tick:${e.symbol}` : `candle:${e.symbol}:${e.timeframe}`);
/** Chuỗi truy vấn đăng ký của gateway dựng từ các kênh đang nghe (cố định theo lúc nối, nên đổi tập kênh thì phải nối lại). */
export function buildQuery(channels: Iterable<string>): string {
  const syms = new Set<string>(), tfs = new Set<string>();
  for (const ch of channels) { const [kind, sym, tf] = ch.split(":"); if (sym && (kind === "tick" || kind === "candle")) syms.add(sym); if (kind === "candle" && tf) tfs.add(tf); }
  const q = new URLSearchParams();
  if (syms.size) q.set("symbols", [...syms].sort().join(","));
  if (tfs.size) q.set("tf", [...tfs].sort().join(","));
  return q.toString();
}
/** Lùi theo cấp số nhân có jitter, tối đa 30 giây. */
export const backoff = (attempt: number, rnd = Math.random()) => Math.min(30_000, 500 * 2 ** attempt) * (0.5 + rnd / 2);

export interface FeedOptions { url?: string; token?: () => string | null; mock?: boolean; refreshToken?: () => Promise<boolean> }

export class Feed {
  private socket: WebSocket | null = null;
  private subs = new Map<string, Set<Handler>>();
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private resub: ReturnType<typeof setTimeout> | null = null;
  private mockTimer: ReturnType<typeof setInterval> | null = null;
  private connSig = "";
  status: FeedStatus = "idle";
  /** Lúc nhận gói tin cuối (mili giây); dùng để báo dữ liệu cũ khi socket còn mở mà không có tin. */
  lastMessage = 0;
  private listeners = new Set<() => void>();
  constructor(private opts: FeedOptions) {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => (document.hidden ? this.pause() : this.resume()));
      window.addEventListener("online", () => this.resume());
    }
  }
  onStatus(fn: () => void) { this.listeners.add(fn); return () => void this.listeners.delete(fn); }
  private set(s: FeedStatus) { this.status = s; this.listeners.forEach((f) => f()); }

  subscribe(channel: string, h: Handler): () => void {
    let set = this.subs.get(channel);
    if (!set) { set = new Set(); this.subs.set(channel, set); this.reconnectIfChanged(); }
    set.add(h);
    this.connect();
    return () => {
      set.delete(h);
      if (!set.size) { this.subs.delete(channel); this.reconnectIfChanged(); }
      if (!this.subs.size) this.pause("idle");
    };
  }
  private emit(e: FeedEvent) { this.lastMessage = Date.now(); this.subs.get(channelOf(e))?.forEach((h) => h(e)); }

  private reconnectIfChanged() {
    if (this.opts.mock || !this.socket || buildQuery(this.subs.keys()) === this.connSig) return;
    this.resub ??= setTimeout(() => { // gộp các lần đổi liên tiếp
      this.resub = null;
      const ws = this.socket; this.socket = null; this.set("idle"); ws?.close(); this.connect();
    }, 150);
  }

  private connect() {
    if (this.status === "open" || this.status === "connecting" || (typeof document !== "undefined" && document.hidden)) return;
    if (this.opts.mock) return this.startMock();
    const sig = buildQuery(this.subs.keys());
    if (!this.opts.url || !sig) return; // gateway từ chối đăng ký rỗng
    const tok = this.opts.token?.();
    this.set("connecting");
    this.connSig = sig;
    const ws = new WebSocket(`${this.opts.url}?${sig}`, tok ? ["gw.v1", `bearer.${tok}`] : ["gw.v1"]);
    this.socket = ws;
    ws.onopen = () => { this.attempt = 0; this.lastMessage = Date.now(); this.set("open"); };
    ws.onmessage = (m) => { try { const e = JSON.parse(String(m.data)) as FeedEvent; if (e.type === "tick" || e.type === "candle") this.emit(e); } catch { /* bỏ qua khung lỗi */ } };
    ws.onclose = (ev) => {
      if (this.socket !== ws) return;
      this.socket = null;
      if (this.status === "paused" || this.status === "idle") return;
      // 1008: token hết hạn hoặc bị gateway ngắt. Xin token mới trước khi nối lại.
      if (ev.code === 1008) void this.opts.refreshToken?.().finally(() => this.retry()); else this.retry();
    };
  }
  private retry() {
    this.set("retrying");
    this.timer = setTimeout(() => { this.set("idle"); this.connect(); }, backoff(this.attempt++));
  }

  private startMock() {
    this.set("open");
    this.mockTimer ??= setInterval(async () => {
      const { stepLive, quote } = await (process.env.NEXT_PUBLIC_API_MOCK === "1" ? import("@/lib/api/mock/data") : Promise.reject(new Error(tr("ui.feed.feed.duLieuGiaDang"))));
      for (const ch of this.subs.keys()) {
        if (!ch.startsWith("tick:")) continue;
        const symbol = ch.slice(5);
        stepLive(symbol);
        const q = quote(symbol);
        this.emit({ v: 1, type: "tick", symbol, ts: q.stale ? Date.now() - 60_000 : q.ts, bid: q.bid, ask: q.ask, last: q.last, stale: q.stale || undefined });
      }
    }, 1000);
  }
  pause(to: FeedStatus = "paused") {
    if (this.timer) clearTimeout(this.timer);
    if (this.resub) clearTimeout(this.resub);
    if (this.mockTimer) clearInterval(this.mockTimer);
    this.timer = this.resub = this.mockTimer = null;
    const ws = this.socket; this.socket = null; this.set(to); ws?.close();
  }
  resume() { if (this.status === "paused" || this.status === "retrying") { this.attempt = 0; this.set("idle"); this.connect(); } }
}

let shared: Feed | null = null;
/** Một kết nối dùng chung cho cả ứng dụng. */
export const getFeed = (): Feed => (shared ??= new Feed({ mock: MOCK_ENABLED, url: GATEWAY_WS_URL, token: getToken, refreshToken: refresh }));
