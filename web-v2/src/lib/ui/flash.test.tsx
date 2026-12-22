import { act, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlashPrice } from "@/components/ui/flash-price";
import { flashDirection, FLASH_HOLD_MS, FLASH_MIN_GAP_MS, useFlashDirection } from "./flash";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const run = (v: string | undefined, o?: { disabled?: boolean }) => renderHook(({ x, d }) => useFlashDirection(x, { disabled: d }), { initialProps: { x: v, d: o?.disabled } });

describe("flashDirection", () => {
  it("so sánh bằng số: 9 -> 10 là tăng, 10 -> 9 là giảm, 1.50 = 1.5 là bằng nhau", () => { expect(flashDirection("9", "10")).toBe("up"); expect(flashDirection("10", "9")).toBe("down"); expect(flashDirection("1.50", "1.5")).toBeNull(); });
  it("thiếu hoặc không phải số thì null", () => { expect(flashDirection(undefined, "1")).toBeNull(); expect(flashDirection("1", "abc")).toBeNull(); });
});

describe("useFlashDirection", () => {
  it("lần render đầu trả null (không chớp khi vừa tải)", () => expect(run("100").result.current).toBeNull());
  it("tăng trả up, giảm trả down", () => {
    const h = run("100");
    act(() => h.rerender({ x: "101", d: undefined })); expect(h.result.current).toBe("up");
    act(() => { vi.advanceTimersByTime(FLASH_HOLD_MS + FLASH_MIN_GAP_MS); });
    act(() => h.rerender({ x: "100.5", d: undefined })); expect(h.result.current).toBe("down");
  });
  it("giá bằng nhau trả null", () => { const h = run("100"); act(() => h.rerender({ x: "100.00", d: undefined })); expect(h.result.current).toBeNull(); });
  it("giữ 600 ms rồi về null", () => {
    const h = run("100"); act(() => h.rerender({ x: "101", d: undefined })); expect(h.result.current).toBe("up");
    act(() => { vi.advanceTimersByTime(FLASH_HOLD_MS - 1); }); expect(h.result.current).toBe("up");
    act(() => { vi.advanceTimersByTime(1); }); expect(h.result.current).toBeNull();
  });
  it("dữ liệu cũ (disabled) thì không chớp, nhưng nhớ giá để lần sau so đúng", () => {
    const h = run("100", { disabled: true });
    act(() => h.rerender({ x: "105", d: true })); expect(h.result.current).toBeNull();
    act(() => h.rerender({ x: "105", d: false })); expect(h.result.current).toBeNull();
    act(() => h.rerender({ x: "106", d: false })); expect(h.result.current).toBe("up");
  });
  it("tick dồn dập trong 120 ms chỉ chớp một lần, hướng của lần đầu", () => {
    const h = run("100");
    act(() => h.rerender({ x: "101", d: undefined })); act(() => h.rerender({ x: "99", d: undefined }));
    expect(h.result.current).toBe("up");
  });
  it("giá chưa có (undefined) rồi có giá không chớp", () => { const h = run(undefined); act(() => h.rerender({ x: "100", d: undefined })); expect(h.result.current).toBeNull(); });
});

const mm = (reduce: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
describe("FlashPrice", () => {
  it("chớp có nền và hoạt ảnh bằng lớp token khi bình thường", () => {
    mm(false);
    const { container, rerender } = render(<FlashPrice value="100" />);
    rerender(<FlashPrice value="101" />);
    const el = container.firstElementChild as HTMLElement;
    expect(el.dataset.flash).toBe("up"); expect(el.className).toContain("bg-up/20"); expect(el.className).toContain("transition-colors");
  });
  it("giảm chuyển động: không nền, không transition, chỉ đổi màu chữ", () => {
    mm(true);
    const { container, rerender } = render(<FlashPrice value="100" />);
    rerender(<FlashPrice value="99" />);
    const el = container.firstElementChild as HTMLElement;
    expect(el.dataset.flash).toBe("down"); expect(el.dataset.motion).toBe("reduced"); expect(el.className).toContain("text-down"); expect(el.className).not.toContain("bg-down"); expect(el.className).not.toContain("transition");
  });
  it("disabled: không chớp", () => {
    mm(false);
    const { container, rerender } = render(<FlashPrice value="100" disabled />);
    rerender(<FlashPrice value="101" disabled />);
    expect((container.firstElementChild as HTMLElement).dataset.flash).toBeUndefined();
  });
});
