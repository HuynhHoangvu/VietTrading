import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findBanned } from "./answer";
import { ROTATE_MS, SuggestionBar } from "./suggestion-bar";
import { displayName, suggestionsFor } from "./suggestions";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("suggestionsFor", () => {
  it("BTC: nhắc đúng BTC và khung, không nhắc vàng hay dầu", () => {
    const s = suggestionsFor("BTC-USDT", "1h", "crypto");
    expect(s.length).toBeGreaterThanOrEqual(5);
    for (const q of s) { expect(q).toContain("BTC"); expect(q).toContain("1h"); expect(q).not.toMatch(/Vàng|Dầu/); }
  });
  it("vàng và dầu: tên tiếng Việt theo mã, kể cả hợp đồng OKX và mô phỏng", () => {
    expect(displayName("XAU-USDT-SWAP")).toBe("Vàng");
    expect(displayName("XAU-USD")).toBe("Vàng");
    expect(displayName("CL-USDT-SWAP")).toBe("Dầu WTI");
    expect(displayName("WTI-USD")).toBe("Dầu WTI");
    expect(displayName("BZ-USDT-SWAP")).toBe("Dầu Brent");
    expect(displayName("NG-USDT-SWAP")).toBe("Khí tự nhiên");
    expect(displayName("DOGE-USDT")).toBe("DOGE");
  });
  it("hợp đồng kỳ hạn ghi thêm kỳ hạn để không lẫn với hợp đồng hiện tại", () => {
    expect(suggestionsFor("XAU-USD-26Z", "4h", "metal")[0]).toContain("Vàng 26Z");
    expect(suggestionsFor("XAU-USD", "4h", "metal")[0]).not.toContain("26Z");
  });
  it("hàng hoá có thêm câu hỏi về độ đủ dữ liệu, crypto thì không", () => {
    expect(suggestionsFor("XAU-USDT-SWAP", "1h", "metal").some((q) => q.includes("đủ để phân tích"))).toBe(true);
    expect(suggestionsFor("BTC-USDT", "1h", "crypto").some((q) => q.includes("đủ để phân tích"))).toBe(false);
  });
  it("không câu nào chứa từ cấm (khuyên mua bán, cam kết) và không nêu trạng thái thị trường", () => {
    for (const [sym, grp] of [["BTC-USDT", "crypto"], ["XAU-USDT-SWAP", "metal"], ["CL-USDT-SWAP", "energy"]] as const)
      for (const q of suggestionsFor(sym, "15m", grp)) { expect(findBanned(q)).toEqual([]); expect(q).toMatch(/\?$/); }
  });
});

describe("SuggestionBar", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  it("đổi câu mỗi ROTATE_MS và không gọi fetch", () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    render(<SuggestionBar symbol="BTC-USDT" timeframe="1h" grp="crypto" onPick={() => {}} />);
    const first = screen.getByTestId("suggestion-text").textContent;
    act(() => { vi.advanceTimersByTime(ROTATE_MS); });
    expect(screen.getByTestId("suggestion-text").textContent).not.toBe(first);
    expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("rê chuột vào thì dừng đổi câu", () => {
    render(<SuggestionBar symbol="BTC-USDT" timeframe="1h" grp="crypto" onPick={() => {}} />);
    const first = screen.getByTestId("suggestion-text").textContent;
    fireEvent.mouseEnter(screen.getByTestId("suggestion-bar"));
    act(() => { vi.advanceTimersByTime(ROTATE_MS * 3); });
    expect(screen.getByTestId("suggestion-text").textContent).toBe(first);
  });
  it("đổi mã sang vàng thì câu đổi sang vàng ngay, không còn BTC", () => {
    const r = render(<SuggestionBar symbol="BTC-USDT" timeframe="1h" grp="crypto" onPick={() => {}} />);
    r.rerender(<SuggestionBar symbol="XAU-USDT-SWAP" timeframe="1h" grp="metal" onPick={() => {}} />);
    const t = screen.getByTestId("suggestion-text").textContent!;
    expect(t).toContain("Vàng"); expect(t).not.toContain("BTC");
  });
  it("bấm trả đúng câu đang hiện", () => {
    const pick = vi.fn();
    render(<SuggestionBar symbol="CL-USDT-SWAP" timeframe="5m" grp="energy" onPick={pick} />);
    const shown = screen.getByTestId("suggestion-text").textContent;
    fireEvent.click(screen.getByRole("button"));
    expect(pick).toHaveBeenCalledWith(shown);
  });
});
