import type { Scenario } from "./answer";

/** Kịch bản mẫu cho test và trang /dev/analysis (chế độ dữ liệu giả). Các mốc đều là bội của tick 0.1. */
export function makeScenario(o: Partial<Scenario> & { status: Scenario["status"] }): Scenario {
  const base: Scenario = {
    symbol: "BTC-USDT", timeframe: "5m", as_of: 1766304000, status: o.status, bias: "up",
    context: "Kháng cự pivot 117.3 đã xác nhận; EMA20 trên EMA50 (xu hướng tăng).", reason: "Chưa nến nào đóng trên 117.3.",
    evidence: [{ name: "Giá đóng cửa", value: "116.9" }, { name: "EMA20", value: "116.2" }, { name: "EMA50", value: "115.4", note: "50 nến" }],
    levels: { zone_low: "116.8", zone_high: "117.3", trigger: "117.3", invalidation: "116.4", targets: ["118.5", "119.7"] },
    path: [{ time: 1766304000, price: "116.9", label: "Giá đóng cửa" }, { time: 1766305800, price: "117.3", label: "Kích hoạt, thời gian ước lượng" }, { time: 1766307600, price: "118.5", label: "Mục tiêu 1, thời gian ước lượng" }],
    idea: null, engine_version: "analysis-1.0.0", input_hash: "h-" + o.status,
  };
  const s = { ...base, ...o };
  if (o.status === "insufficient_data" || o.status === "stale_feed") return { ...s, as_of: o.status === "stale_feed" ? s.as_of : 0, bias: "range", context: "", evidence: [], levels: {}, path: [], idea: null, reason: o.reason ?? (o.status === "stale_feed" ? "Nến đóng cuối đã cũ hơn 2 khung." : "Chỉ có 12 nến liên tục, cần tối thiểu 63.") };
  if (o.status === "armed" || o.status === "triggered") s.idea = o.idea !== undefined ? o.idea : { side: s.bias === "down" ? "sell" : "buy", entry_low: "116.8", entry_high: "117.3", stop: "116.4", targets: ["118.5", "119.7"], rr: "1.82", fee_assumption: "Đã trừ phí 0.05% mỗi chiều trên giá trị danh nghĩa, chưa tính trượt giá và funding" };
  return s;
}

/** Bản "giảm": đối xứng quanh mức trigger. */
export const downScenario = (status: Scenario["status"]): Scenario => makeScenario({
  status, bias: "down", context: "Hỗ trợ pivot 116.4 đã xác nhận; EMA20 dưới EMA50 (xu hướng giảm).", reason: "Chưa nến nào đóng dưới 116.4.",
  levels: { zone_low: "116.4", zone_high: "116.9", trigger: "116.4", invalidation: "117.3", targets: ["115.2", "114.0"] },
  idea: status === "armed" || status === "triggered" ? { side: "sell", entry_low: "116.4", entry_high: "116.9", stop: "117.3", targets: ["115.2", "114.0"], rr: "1.6", fee_assumption: "Đã trừ phí 0.05% mỗi chiều trên giá trị danh nghĩa, chưa tính trượt giá và funding" } : null,
});
