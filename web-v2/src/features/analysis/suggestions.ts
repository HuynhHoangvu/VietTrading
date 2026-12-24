import type { Timeframe } from "@/lib/charts/candles";
import { tr } from "@/i18n/runtime";

/** Câu gợi ý cho thanh phân tích. Là MẪU CÂU theo mã và khung đang xem, KHÔNG nêu trạng thái thị trường
 * (không gọi engine, không chạy nền; trạng thái thật chỉ có sau khi khách bấm và engine trả lời).
 * Mỗi câu hỏi tương ứng đúng một thứ engine có thể trả lời (vùng chờ, mốc vô hiệu, mục tiêu, EMA). */

export type SymbolGroup = "metal" | "energy" | "agri" | "crypto" | "index" | "equity" | "fx";

/** Tên gọi theo mã gốc (phần trước dấu "-"). Mã không có trong bảng dùng luôn mã gốc, không đoán. */
const NAMES = new Set(["XAU", "XAG", "XPT", "XPD", "XCU", "COPPER", "CL", "WTI", "BZ", "BRENT", "NG", "NATGAS"]);

export const baseOf = (symbol: string) => symbol.split("-")[0]!.toUpperCase();
export const displayName = (symbol: string) => (NAMES.has(baseOf(symbol)) ? tr(`ui.analysis.suggestions.name.${baseOf(symbol)}`) : baseOf(symbol));

/** Có thể thêm tên hợp đồng kỳ hạn (vd XAU-USD-26Z) để khách phân biệt với hợp đồng hiện tại. */
const termOf = (symbol: string) => { const m = /-(\d{2}[A-Z])$/.exec(symbol); return m ? ` ${m[1]}` : ""; };

export function suggestionsFor(symbol: string, timeframe: Timeframe, grp?: SymbolGroup): string[] {
  const n = `${displayName(symbol)}${termOf(symbol)}`, tf = timeframe;
  const common = [
    tr("ui.analysis.suggestions.dangCoKichBan", { n, tf }),
    tr("ui.analysis.suggestions.vungGiaNaoDang", { n, tf }),
    tr("ui.analysis.suggestions.mocNaoLamKich", { n, tf }),
    tr("ui.analysis.suggestions.ema20VaEma50Cua", { n, tf }),
    tr("ui.analysis.suggestions.mucTieuGanNhat", { n, tf }),
  ];
  if (grp === "metal" || grp === "energy" || grp === "agri") common.push(tr("ui.analysis.suggestions.duLieuNenCua", { tf, n }));
  return common;
}
