import type { Timeframe } from "@/lib/charts/candles";

/** Câu gợi ý cho thanh phân tích. Là MẪU CÂU theo mã và khung đang xem, KHÔNG nêu trạng thái thị trường
 * (không gọi engine, không chạy nền; trạng thái thật chỉ có sau khi khách bấm và engine trả lời).
 * Mỗi câu hỏi tương ứng đúng một thứ engine có thể trả lời (vùng chờ, mốc vô hiệu, mục tiêu, EMA). */

export type SymbolGroup = "metal" | "energy" | "agri" | "crypto" | "index" | "equity" | "fx";

/** Tên gọi theo mã gốc (phần trước dấu "-"). Mã không có trong bảng dùng luôn mã gốc, không đoán. */
const NAMES: Record<string, string> = {
  XAU: "Vàng", XAG: "Bạc", XPT: "Bạch kim", XPD: "Paladi", XCU: "Đồng", COPPER: "Đồng",
  CL: "Dầu WTI", WTI: "Dầu WTI", BZ: "Dầu Brent", BRENT: "Dầu Brent", NG: "Khí tự nhiên", NATGAS: "Khí tự nhiên",
};

export const baseOf = (symbol: string) => symbol.split("-")[0]!.toUpperCase();
export const displayName = (symbol: string) => NAMES[baseOf(symbol)] ?? baseOf(symbol);

/** Có thể thêm tên hợp đồng kỳ hạn (vd XAU-USD-26Z) để khách phân biệt với hợp đồng hiện tại. */
const termOf = (symbol: string) => { const m = /-(\d{2}[A-Z])$/.exec(symbol); return m ? ` ${m[1]}` : ""; };

export function suggestionsFor(symbol: string, timeframe: Timeframe, grp?: SymbolGroup): string[] {
  const n = `${displayName(symbol)}${termOf(symbol)}`, tf = timeframe;
  const common = [
    `${n} ${tf}: đang có kịch bản nào chờ kích hoạt?`,
    `Vùng giá nào đang được theo dõi ở ${n} ${tf}?`,
    `Mốc nào làm kịch bản ${n} ${tf} mất hiệu lực?`,
    `EMA20 và EMA50 của ${n} ${tf} đang cùng chiều không?`,
    `Mục tiêu gần nhất của kịch bản ${n} ${tf} là đâu?`,
  ];
  if (grp === "metal" || grp === "energy" || grp === "agri") common.push(`Dữ liệu nến ${tf} của ${n} đã đủ để phân tích chưa?`);
  return common;
}
