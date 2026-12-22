import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reduceLive, emptyState, LiveSocket } from "./client";
import { useLiveMarket } from "./useLiveMarket";
import type { BookMsg, TradesMsg } from "./types";

// WebSocket giả: ghi lại các kết nối để test điều khiển mở/đóng/tin nhắn.
class FakeWS {
  static all: FakeWS[] = [];
  onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null; onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string, public protocols?: string | string[]) { FakeWS.all.push(this); }
  close() { this.closed = true; }
  open() { this.onopen?.(); }
  send(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop(code = 1006) { this.onclose?.({ code }); }
}
const WS = FakeWS as unknown as ConstructorParameters<typeof LiveSocket>[0]["WebSocketImpl"];
const cur = (): FakeWS => { const w = FakeWS.all[FakeWS.all.length - 1]; if (!w) throw new Error("chưa có kết nối"); return w; };

const book = (seq: number, extra: Partial<BookMsg> = {}): BookMsg => ({ v: 1, type: "orderbook", symbol: "BTC-USD-261225", source: "okx", simulated: false, seq, ts: 1, bids: [{ price: "1", size: "2" }], asks: [{ price: "3", size: "4" }], ...extra });
const trades = (ids: string[], snapshot = false): TradesMsg => ({ v: 1, type: "trades", symbol: "BTC-USD-261225", source: "okx", simulated: false, snapshot, trades: ids.map((id, i) => ({ id, time: i, price: "1", size: "1", side: "buy" as const })) });
const opts = { url: "ws://gw/stream/ws", token: () => "JWT", WebSocketImpl: WS, backoff: () => 100 };

beforeEach(() => { vi.useFakeTimers(); FakeWS.all = []; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("reduceLive", () => {
  it("giữ sổ lệnh mới nhất, bỏ tin của symbol khác", () => {
    let s = reduceLive(emptyState(), book(1), "BTC-USD-261225", 10);
    s = reduceLive(s, book(2, { symbol: "ETH-USDT" }), "BTC-USD-261225", 11);
    expect(s.book?.seq).toBe(1);
    s = reduceLive(s, book(3), "BTC-USD-261225", 12);
    expect(s.book?.seq).toBe(3); expect(s.lastMessageAt).toBe(12);
  });
  it("khớp lệnh: snapshot thay cả danh sách, lô mới thêm lên đầu, không trùng id, cắt theo max", () => {
    let s = reduceLive(emptyState(), trades(["1", "2", "3"], true), "BTC-USD-261225", 1);
    expect(s.trades.map((t) => t.id)).toEqual(["3", "2", "1"]);
    s = reduceLive(s, trades(["3", "4", "5"]), "BTC-USD-261225", 2);
    expect(s.trades.map((t) => t.id)).toEqual(["5", "4", "3", "2", "1"]);
    s = reduceLive(s, trades(["6", "7", "8"]), "BTC-USD-261225", 3, 4);
    expect(s.trades.map((t) => t.id)).toEqual(["8", "7", "6", "5"]);
  });
});

describe("useLiveMarket", () => {
  it("nối đúng địa chỉ, subprotocol có token, nhận sổ lệnh và khớp lệnh", () => {
    const { result } = renderHook(() => useLiveMarket("BTC-USD-261225", { ...opts, book: true, trades: true }));
    expect(cur().url).toBe("ws://gw/stream/ws?symbols=BTC-USD-261225&book=1&trades=1");
    expect(cur().protocols).toEqual(["gw.v1", "bearer.JWT"]);
    expect(result.current.connected).toBe(false);
    act(() => cur().open());
    expect(result.current.connected).toBe(true);
    expect(result.current.stale).toBe(false); // chưa có tin: không stale
    act(() => { cur().send(book(1)); cur().send(trades(["9"], true)); });
    expect(result.current.book?.seq).toBe(1);
    expect(result.current.trades).toHaveLength(1);
    expect(result.current.simulated).toBe(false);
    expect(result.current.stale).toBe(false);
  });

  it("không đăng ký sổ lệnh khi không xin (chỉ tick)", () => {
    renderHook(() => useLiveMarket("BTC-USDT", { ...opts }));
    expect(cur().url).toBe("ws://gw/stream/ws?symbols=BTC-USDT");
  });

  it("stale khi im lặng quá staleMs hoặc gateway báo stale; hồi lại khi có tin mới", () => {
    const { result } = renderHook(() => useLiveMarket("BTC-USD-261225", { ...opts, book: true, staleMs: 3000 }));
    act(() => { cur().open(); cur().send(book(1)); });
    expect(result.current.stale).toBe(false);
    act(() => { vi.advanceTimersByTime(4000); });
    expect(result.current.stale).toBe(true);
    act(() => cur().send(book(2)));
    expect(result.current.stale).toBe(false);
    act(() => cur().send(book(3, { stale: true })));
    expect(result.current.stale).toBe(true);
  });

  it("mất kết nối: connected=false, stale, tự nối lại có backoff và nhận lại ảnh mới", () => {
    const { result } = renderHook(() => useLiveMarket("BTC-USD-261225", { ...opts, book: true }));
    act(() => { cur().open(); cur().send(book(1)); });
    act(() => cur().drop());
    expect(result.current.status).toBe("retrying");
    expect(result.current.connected).toBe(false);
    expect(result.current.stale).toBe(true);
    expect(FakeWS.all).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(99); });
    expect(FakeWS.all).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(2); });
    expect(FakeWS.all).toHaveLength(2);
    act(() => { cur().open(); cur().send(book(7)); });
    expect(result.current.connected).toBe(true);
    expect(result.current.book?.seq).toBe(7);
    expect(result.current.stale).toBe(false);
  });

  it("backoff tăng dần theo số lần thất bại và đặt lại sau khi nối được", () => {
    const calls: number[] = [];
    renderHook(() => useLiveMarket("BTC-USD-261225", { ...opts, backoff: (a) => { calls.push(a); return 10; } }));
    for (let i = 0; i < 3; i++) { act(() => cur().drop()); act(() => { vi.advanceTimersByTime(11); }); }
    act(() => { cur().open(); });
    act(() => cur().drop());
    expect(calls).toEqual([0, 1, 2, 0]);
  });

  it("dừng khi tab ẩn và nối lại khi tab hiện", () => {
    const { result } = renderHook(() => useLiveMarket("BTC-USD-261225", { ...opts, book: true }));
    act(() => cur().open());
    const first = cur();
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(first.closed).toBe(true);
    expect(result.current.status).toBe("paused");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(FakeWS.all).toHaveLength(1); // ẩn thì không nối lại
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(FakeWS.all).toHaveLength(2);
    act(() => cur().open());
    expect(result.current.connected).toBe(true);
  });

  it("đổi symbol thì đóng kết nối cũ, mở kết nối mới và xoá dữ liệu cũ; gỡ hook thì đóng", () => {
    const { result, rerender, unmount } = renderHook(({ s }) => useLiveMarket(s, { ...opts, book: true }), { initialProps: { s: "BTC-USD-261225" } });
    act(() => { cur().open(); cur().send(book(1)); });
    const first = cur();
    rerender({ s: "BTC-USD-270326" });
    expect(first.closed).toBe(true);
    expect(cur().url).toContain("symbols=BTC-USD-270326");
    expect(result.current.book).toBeUndefined();
    const second = cur();
    unmount();
    expect(second.closed).toBe(true);
  });
});
