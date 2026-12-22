import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dataState, STALE_MS, type Quote } from "@/lib/feed/hooks";
import { priceUnavailable, PRICE_UNAVAILABLE_MSG } from "@/lib/trading/ticket";
import { PriceDot, ReconnectNote, useLongOffline } from "./price-dot";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const q = (ts: number, stale?: boolean): Quote => ({ bid: "1", ask: "2", last: "1.5", ts, stale });

describe("dataState: không còn trạng thái chậm", () => {
  it("giá cũ vài giây vẫn là live, chỉ quá STALE_MS hoặc nguồn báo stale mới là stale", () => {
    const now = 1_000_000;
    expect(dataState("open", q(now - 8_000), now)).toBe("live");
    expect(dataState("open", q(now - STALE_MS - 1), now)).toBe("stale");
    expect(dataState("open", q(now, true), now)).toBe("stale");
    expect(dataState("open", undefined, now)).toBe("stale");
    expect(dataState("retrying", q(now), now)).toBe("offline");
  });
});

describe("priceUnavailable: lệnh thị trường cần giá mới", () => {
  it("chặn lệnh thị trường khi stale/offline, không chặn lệnh giới hạn", () => {
    expect(priceUnavailable("market", "live")).toBe(false);
    expect(priceUnavailable("market", "stale")).toBe(true);
    expect(priceUnavailable("market", "offline")).toBe(true);
    expect(priceUnavailable("limit", "stale")).toBe(false);
  });
  it("câu thông báo trung tính, không có chữ cảnh báo chậm/cũ", () => expect(PRICE_UNAVAILABLE_MSG).toBe("Chưa có giá mới, vui lòng thử lại sau vài giây."));
});

describe("PriceDot", () => {
  it("chỉ có chấm và aria-label, không có chữ hiển thị", () => {
    const { container, rerender } = render(<PriceDot state="live" />);
    expect(container.textContent).toBe(""); expect(screen.getByRole("img", { name: "Đang nhận giá mới" }).className).toContain("bg-up");
    rerender(<PriceDot state="stale" />);
    expect(container.textContent).toBe(""); expect(screen.getByRole("img", { name: "Tạm chưa có giá mới" }).className).toContain("bg-muted");
  });
});

describe("mất kết nối: im lặng, quá 30 giây mới có một dòng nhỏ", () => {
  it("useLongOffline", () => {
    const h = renderHook(({ o }) => useLongOffline(o), { initialProps: { o: true } });
    expect(h.result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(29_000); }); expect(h.result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(1_500); }); expect(h.result.current).toBe(true);
    h.rerender({ o: false }); expect(h.result.current).toBe(false);
  });
  it("ReconnectNote hiện 'Đang kết nối lại' chỉ sau 30 giây", () => {
    const { container } = render(<ReconnectNote offline />);
    expect(container.textContent).toBe("");
    act(() => { vi.advanceTimersByTime(30_100); });
    expect(container.textContent).toBe("Đang kết nối lại");
  });
});
