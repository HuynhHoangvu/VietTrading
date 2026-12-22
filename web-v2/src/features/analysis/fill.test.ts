import { describe, expect, it } from "vitest";
import { checkFill, type FillContext } from "./fill";
import { downScenario, makeScenario } from "./fixtures";

const ctx: FillContext = { symbol: "BTC-USDT", timeframe: "5m", lastPrice: "117.0", tick: "0.1" };
const why = (r: ReturnType<typeof checkFill>) => (r.ok ? "" : r.reason);

describe("checkFill", () => {
  it("armed mua: điền giới hạn ở mép trên vùng, SL, TP đầu; đúng tick", () => {
    expect(checkFill(makeScenario({ status: "armed" }), ctx)).toEqual({ ok: true, fill: { side: "buy", type: "limit", price: "117.3", sl: "116.4", tp: "118.5" } });
  });
  it("triggered bán: vùng vào ở mép dưới", () => {
    expect(checkFill(downScenario("triggered"), { ...ctx, lastPrice: "116.6" })).toEqual({ ok: true, fill: { side: "sell", type: "limit", price: "116.4", sl: "117.3", tp: "115.2" } });
  });
  it("làm tròn theo tick: SL xuống, TP vào trong, vùng vào theo mép", () => {
    const s = makeScenario({ status: "armed", idea: { side: "buy", entry_low: "116.83", entry_high: "117.27", stop: "116.43", targets: ["118.57"], rr: "1.5", fee_assumption: "x" } });
    expect(checkFill(s, ctx)).toEqual({ ok: true, fill: { side: "buy", type: "limit", price: "117.2", sl: "116.4", tp: "118.5" } });
  });
  it("từ chối khi kịch bản của mã hoặc khung khác", () => {
    expect(why(checkFill(makeScenario({ status: "armed", symbol: "ETH-USDT" }), ctx))).toContain("ETH-USDT 5m");
    expect(why(checkFill(makeScenario({ status: "armed", timeframe: "1h" }), ctx))).toContain("1h");
  });
  it("từ chối khi trạng thái đã đổi (waiting, invalidated, expired, thiếu dữ liệu, dữ liệu cũ)", () => {
    for (const st of ["waiting", "invalidated", "expired", "insufficient_data", "stale_feed"] as const) expect(why(checkFill(makeScenario({ status: st }), ctx))).toContain(`"${st}"`);
  });
  it("từ chối khi không có idea", () => expect(why(checkFill(makeScenario({ status: "armed", idea: null }), ctx))).toContain("không có vùng tham khảo"));
  it("từ chối khi thiếu giá hoặc giá cũ", () => {
    expect(why(checkFill(makeScenario({ status: "armed" }), { ...ctx, lastPrice: undefined }))).toContain("Chưa có giá");
    expect(why(checkFill(makeScenario({ status: "armed" }), { ...ctx, priceStale: true }))).toContain("đã cũ");
  });
  it("từ chối khi giá đã chạm mức dừng hoặc mục tiêu đầu", () => {
    expect(why(checkFill(makeScenario({ status: "armed" }), { ...ctx, lastPrice: "116.4" }))).toContain("mức dừng");
    expect(why(checkFill(makeScenario({ status: "armed" }), { ...ctx, lastPrice: "118.6" }))).toContain("mục tiêu đầu");
    expect(why(checkFill(downScenario("armed"), { ...ctx, lastPrice: "117.4" }))).toContain("mức dừng");
  });
  it("từ chối khi giá lệch vùng vào quá dải, chấp nhận khi trong dải", () => {
    const s = makeScenario({ status: "armed" });
    expect(why(checkFill(s, { ...ctx, lastPrice: "118.2", maxDeviationPct: 0.5 }))).toContain("quá 0.5%"); // cách mép trên 0.9 = 0.76% giá
    expect(checkFill(s, { ...ctx, lastPrice: "118.2", maxDeviationPct: 1 }).ok).toBe(true);
    expect(checkFill(s, { ...ctx, lastPrice: "117.0", maxDeviationPct: 0 }).ok).toBe(true); // nằm trong vùng thì lệch 0
  });
  it("tick sai, hoặc ngoài dải giá phiếu lệnh", () => {
    expect(why(checkFill(makeScenario({ status: "armed" }), { ...ctx, tick: "0" }))).toContain("bước giá");
    expect(why(checkFill(makeScenario({ status: "armed" }), { ...ctx, band: { min: "100.0", max: "117.0" } }))).toContain("ngoài dải");
  });
});
