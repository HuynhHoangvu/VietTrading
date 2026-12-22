import { describe, expect, it } from "vitest";
import { apiBand, apiMark, hasRealVolume, tickerStats, type Instrument } from "./ticker";

const base = { symbol: "SOL-USD-PERP", contract_size: "1" } as Instrument;
describe("tickerStats (đọc từ dữ liệu API)", () => {
  it("không có trường 24h thì null (rơi về nến)", () => expect(tickerStats(base)).toBeNull());
  it("đổi số thành chuỗi Decimal, doanh số = volume x contract_size x giá", () => {
    const s = tickerStats({ ...base, price: "57.59", change_24h: -3.87 as unknown as string, high_24h: "60.1", low_24h: "56.2", volume_24h: "1000", price_stale: false })!;
    expect(s).toMatchObject({ last: "57.59", changePct: "-3.87", high: "60.1", low: "56.2", turnover: "57590.00", stale: false });
  });
  it("cờ stale lấy từ price_stale", () => expect(tickerStats({ ...base, price: "1", price_stale: true })!.stale).toBe(true));
  it("change_24h là chuỗi cũng được", () => expect(tickerStats({ ...base, price: "1", change_24h: "1.5" })!.changePct).toBe("1.50"));
});
describe("dải giá và giá đánh dấu từ API", () => {
  it("dải đủ hai đầu", () => expect(apiBand({ ...base, price_band_min: "100", price_band_max: "110" })).toEqual({ min: "100", max: "110" }));
  it("thiếu hoặc đảo đầu thì null", () => { expect(apiBand({ ...base, price_band_min: "100" })).toBeNull(); expect(apiBand({ ...base, price_band_min: "120", price_band_max: "110" })).toBeNull(); });
  it("mark_price", () => { expect(apiMark({ ...base, mark_price: "45174.5" })!.toString()).toBe("45174.5"); expect(apiMark(base)).toBeNull(); });
});
describe("khối lượng của mã mô phỏng", () => {
  const fx = { ...base, symbol: "EURUSD", grp: "fx", is_simulated: true, price: "1.0695", volume_24h: "9230000000" } as Instrument;
  it("mã mô phỏng không có khối lượng thật: KL và doanh số 24h là null (hiện —)", () => {
    expect(hasRealVolume(fx)).toBe(false);
    expect(tickerStats(fx)).toMatchObject({ last: "1.0695", volume: null, turnover: null });
  });
  it("giá sàn thật vẫn giữ khối lượng", () => {
    expect(hasRealVolume({ ...base, is_simulated: false })).toBe(true);
    expect(tickerStats({ ...base, price: "2", volume_24h: "10", is_simulated: false })!.turnover).toBe("20.00");
  });
});
