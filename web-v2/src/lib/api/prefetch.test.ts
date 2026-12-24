import { afterEach, describe, expect, it, vi } from "vitest";
import { candlesKey, prefetchTrade, take } from "./prefetch";

afterEach(() => vi.unstubAllGlobals());

describe("prefetchTrade", () => {
  it("ở /trade/<mã> tải nến của mã trong URL cùng danh mục hợp đồng, mỗi mục chỉ lấy ra được một lần", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); return { ok: true, json: async () => [{ x: 1 }] }; }));
    window.history.pushState({}, "", "/trade/btc-usdt");
    prefetchTrade("tok", "5m");
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatch(/\/v1\/instruments$/);
    expect(calls[1]).toContain("/v1/candles?symbol=BTC-USDT&timeframe=5m&limit=300");
    expect(await take(candlesKey("BTC-USDT", "5m"))).toEqual([{ x: 1 }]);
    expect(take(candlesKey("BTC-USDT", "5m"))).toBeUndefined();
  });

  it("trang khác thì không tải gì; lỗi HTTP thì promise bị từ chối để nơi dùng gọi lại", async () => {
    const f = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }));
    vi.stubGlobal("fetch", f);
    window.history.pushState({}, "", "/dashboard");
    prefetchTrade("tok", "5m");
    expect(f).not.toHaveBeenCalled();
    window.history.pushState({}, "", "/trade/XAU-USD");
    prefetchTrade("tok", "1h");
    await expect(take("instruments")).rejects.toThrow("401");
  });
});
