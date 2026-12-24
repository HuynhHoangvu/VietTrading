import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnalysisDock, switchLabel, type AnalysisDockProps } from "./analysis-dock";
import type { Scenario } from "./answer";
import { footer } from "./answer";
import { fillNoteText } from "./fill";
import { makeScenario } from "./fixtures";
import type { ScenarioFetcher } from "./fetcher";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const base: AnalysisDockProps = { symbol: "BTC-USDT", timeframe: "5m", tick: "0.1", lastPrice: "117.0" };
const ok = (o: Partial<Scenario> & { status: Scenario["status"] }): ScenarioFetcher => async (symbol, timeframe) => makeScenario({ ...o, symbol, timeframe });
const open = () => fireEvent.click(screen.getByRole("button", { name: "Mở phân tích" }));
const answers = () => screen.queryAllByTestId("answer");

describe("AnalysisDock: gọi API", () => {
  it("panel ĐÓNG: không có lời gọi fetch nào, kể cả khi đổi mã và khung", () => {
    const f = vi.fn(async () => new Response("{}")); vi.stubGlobal("fetch", f);
    const r = render(<AnalysisDock {...base} />);
    r.rerender(<AnalysisDock {...base} symbol="ETH-USDT" />); r.rerender(<AnalysisDock {...base} symbol="ETH-USDT" timeframe="1h" />);
    expect(f).toHaveBeenCalledTimes(0); expect(answers()).toHaveLength(0);
  });
  it("mở lần đầu: đúng một lời gọi fetch tới /v1/analysis/scenario cho đúng mã và khung", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(makeScenario({ status: "waiting" })), { status: 200, headers: { "content-type": "application/json" } })); vi.stubGlobal("fetch", f);
    render(<AnalysisDock {...base} />);
    expect(f).toHaveBeenCalledTimes(0);
    open();
    await screen.findByText("Gợi ý tham khảo");
    expect(f).toHaveBeenCalledTimes(1);
    const url = new URL((f.mock.calls[0] as unknown as [Request])[0].url);
    expect(url.pathname).toBe("/v1/analysis/scenario"); expect(url.searchParams.get("symbol")).toBe("BTC-USDT"); expect(url.searchParams.get("timeframe")).toBe("5m");
    expect(screen.getByText(footer())).toBeTruthy();
  });
  it("đóng rồi mở lại cùng ngữ cảnh: không gọi lại; bấm Phân tích lại: gọi thêm một lần", async () => {
    const f = vi.fn(ok({ status: "waiting" })); render(<AnalysisDock {...base} fetcher={f} />);
    open(); await screen.findByTestId("hint"); expect(f).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Đóng phân tích" })); open(); await screen.findByTestId("hint");
    expect(f).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Phân tích lại/ })); await waitFor(() => expect(answers()).toHaveLength(2));
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("đóng khi đang chờ: huỷ yêu cầu; đổi mã lúc đóng không gọi; mở lại thì gọi cho mã mới", async () => {
    const signals: AbortSignal[] = [];
    const f = vi.fn<ScenarioFetcher>((symbol, tf, signal) => { signals.push(signal); return new Promise(() => {}); });
    const r = render(<AnalysisDock {...base} fetcher={f} />);
    open(); expect(f).toHaveBeenCalledTimes(1); expect(signals[0]!.aborted).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Đóng phân tích" }));
    expect(signals[0]!.aborted).toBe(true);
    r.rerender(<AnalysisDock {...base} fetcher={f} symbol="ETH-USDT" />); expect(f).toHaveBeenCalledTimes(1);
    open(); expect(f).toHaveBeenCalledTimes(2); expect(f.mock.calls[1]![0]).toBe("ETH-USDT");
  });
});

describe("AnalysisDock: đổi mã hoặc khung khi đang mở", () => {
  it("huỷ yêu cầu cũ đang bay, câu trả lời muộn của mã cũ không gắn vào mã mới", async () => {
    const pending: { sym: string; signal: AbortSignal; done: (s: Scenario) => void }[] = [];
    const f: ScenarioFetcher = (sym, tf, signal) => new Promise((res) => pending.push({ sym, signal, done: (s) => res(s) }));
    const r = render(<AnalysisDock {...base} fetcher={f} />);
    open(); r.rerender(<AnalysisDock {...base} fetcher={f} symbol="ETH-USDT" />);
    expect(pending.map((p) => p.sym)).toEqual(["BTC-USDT", "ETH-USDT"]); expect(pending[0]!.signal.aborted).toBe(true);
    await act(async () => { pending[0]!.done(makeScenario({ status: "waiting", symbol: "BTC-USDT" })); pending[1]!.done(makeScenario({ status: "waiting", symbol: "ETH-USDT" })); });
    expect(answers().map((a) => a.dataset.symbol)).toEqual(["ETH-USDT"]);
  });
  it("câu đã có của mã cũ được giữ, ghi rõ mã/khung và nhãn câu cũ; câu mới ghi mã mới", async () => {
    const f = vi.fn(ok({ status: "waiting" })), r = render(<AnalysisDock {...base} fetcher={f} />);
    open(); await screen.findByTestId("hint");
    r.rerender(<AnalysisDock {...base} fetcher={f} timeframe="1h" />);
    await waitFor(() => expect(answers()).toHaveLength(2));
    const [oldA, newA] = answers();
    expect([oldA!.dataset.symbol, oldA!.dataset.tf]).toEqual(["BTC-USDT", "5m"]); expect([newA!.dataset.symbol, newA!.dataset.tf]).toEqual(["BTC-USDT", "1h"]);
    expect(within(oldA!).getByText(/Câu cũ, không còn là ngữ cảnh hiện tại/)).toBeTruthy(); expect(within(newA!).queryByText(/Câu cũ/)).toBeNull();
    expect(screen.getByTestId("ctx-chip").textContent).toBe("BTC-USDT · 1h");
  });
  it("máy chủ trả kịch bản của mã khác thì báo lỗi, không hiển thị như câu trả lời", async () => {
    render(<AnalysisDock {...base} fetcher={async () => makeScenario({ status: "armed", symbol: "ETH-USDT" })} />);
    open(); const a = await screen.findByRole("alert"); expect(a.textContent).toContain("không khớp BTC-USDT 5m");
    expect(screen.queryByTestId("hint")).toBeNull();
  });
  it("lỗi API: hiện lỗi, không có gợi ý", async () => {
    render(<AnalysisDock {...base} fetcher={async () => { throw new TypeError("mạng"); }} />);
    open(); expect((await screen.findByRole("alert")).textContent).toContain("Không phân tích được"); expect(screen.queryByTestId("hint")).toBeNull();
  });
});

describe("AnalysisDock: đường kịch bản", () => {
  it("công tắc bật mới phát lớp; tắt, đổi mã, hoặc trạng thái không có mốc thì xoá sạch", async () => {
    const onOverlay = vi.fn(), f = vi.fn(ok({ status: "armed" }));
    const r = render(<AnalysisDock {...base} fetcher={f} onOverlay={onOverlay} />);
    open(); await screen.findByTestId("hint");
    expect(onOverlay.mock.lastCall![0]).toBeNull();
    const sw = screen.getByRole("switch", { name: switchLabel() }); fireEvent.click(sw);
    expect(onOverlay.mock.lastCall![0]).toMatchObject({ symbol: "BTC-USDT", timeframe: "5m" }); expect(onOverlay.mock.lastCall![0].lines.length).toBeGreaterThan(0);
    fireEvent.click(sw); expect(onOverlay.mock.lastCall![0]).toBeNull();
    fireEvent.click(sw); expect(onOverlay.mock.lastCall![0]).not.toBeNull();
    r.rerender(<AnalysisDock {...base} fetcher={f} onOverlay={onOverlay} symbol="ETH-USDT" />);
    expect(onOverlay.mock.lastCall![0]).toBeNull(); // mã mới: lớp của mã cũ không còn
  });
  it("insufficient_data: công tắc bị khoá, không có đường kẻ", async () => {
    const onOverlay = vi.fn(); render(<AnalysisDock {...base} fetcher={ok({ status: "insufficient_data" })} onOverlay={onOverlay} />);
    open(); await screen.findByTestId("hint");
    expect((screen.getByRole("switch", { name: switchLabel() }) as HTMLButtonElement).disabled).toBe(true);
    expect(onOverlay.mock.calls.every((c) => c[0] === null)).toBe(true);
  });
});

describe("AnalysisDock: điền phiếu lệnh", () => {
  const withFill = (o: Partial<AnalysisDockProps> = {}, fetcher: ScenarioFetcher = ok({ status: "armed" })) => {
    const onFill = vi.fn(); render(<AnalysisDock {...base} fetcher={fetcher} onFill={onFill} {...o} />); return onFill;
  };
  const fill = async () => { open(); await screen.findByTestId("hint"); fireEvent.click(screen.getByRole("button", { name: "Điền phiếu lệnh" })); };
  it("ghi chú trên nút", async () => { withFill(); open(); await screen.findByTestId("hint"); expect(screen.getByText(new RegExp(fillNoteText()))).toBeTruthy(); });
  it("kịch bản còn nguyên: chỉ gọi onFill với side, giá vùng vào, SL, TP", async () => {
    const onFill = withFill(); await fill();
    await waitFor(() => expect(onFill).toHaveBeenCalledTimes(1));
    expect(onFill).toHaveBeenCalledWith({ side: "buy", type: "limit", price: "117.3", sl: "116.4", tp: "118.5" });
    expect((await screen.findByTestId("fill-note")).textContent).toContain("Bạn kiểm tra rồi tự bấm gửi");
  });
  it("kiểm lại kịch bản lúc bấm: engine đổi (hash khác) thì từ chối và thêm câu mới", async () => {
    let n = 0; const f: ScenarioFetcher = async (symbol, timeframe) => makeScenario({ status: "armed", symbol, timeframe, input_hash: n++ === 0 ? "A" : "B" });
    const onFill = withFill({}, f); await fill();
    await waitFor(() => expect(screen.getByTestId("fill-note").textContent).toContain("vừa thay đổi"));
    expect(onFill).not.toHaveBeenCalled(); expect(answers()).toHaveLength(2);
  });
  it("kịch bản đã chuyển sang invalidated lúc bấm: từ chối", async () => {
    let n = 0; const f: ScenarioFetcher = async (symbol, timeframe) => makeScenario({ status: n++ === 0 ? "armed" : "invalidated", symbol, timeframe, input_hash: "same" });
    const onFill = withFill({}, f); await fill();
    await waitFor(() => expect(screen.getByTestId("fill-note").textContent).toContain('"invalidated"')); expect(onFill).not.toHaveBeenCalled();
  });
  it("giá lệch quá dải, giá cũ, hoặc không có giá: từ chối", async () => {
    for (const [o, msg] of [[{ lastPrice: "116.0" }, "mức dừng"], [{ lastPrice: "117.0", priceStale: true }, "đã cũ"], [{ lastPrice: null }, "Chưa có giá"]] as [Partial<AnalysisDockProps>, string][]) {
      cleanup(); const onFill = withFill(o); await fill();
      await waitFor(() => expect(screen.getByTestId("fill-note").textContent).toContain(msg)); expect(onFill).not.toHaveBeenCalled();
    }
  });
  it("waiting hoặc không có idea: nút bị khoá", async () => {
    withFill({}, ok({ status: "waiting" })); open(); await screen.findByTestId("hint");
    expect((screen.getByRole("button", { name: "Điền phiếu lệnh" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
