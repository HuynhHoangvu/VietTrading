import { trMap } from "@/i18n/runtime";
import { dec } from "@/lib/money";

export type MarginZone = "none" | "ok" | "call" | "stopout";
/** Vùng của mức ký quỹ (phần trăm): trên ngưỡng margin call = ok (xanh), từ stop-out đến margin call = call (vàng), từ stop-out trở xuống = stopout (đỏ).
 *  Khớp máy chủ: so sánh dùng <= (equity <= ngưỡng * margin_used). Chưa có vị thế (level null) = none. */
export function marginZone(level: string | null | undefined, callLevel = "100", stopOut = "50"): MarginZone {
  const l = dec(level), c = dec(callLevel) ?? dec("100")!, s = dec(stopOut) ?? dec("50")!;
  if (!l) return "none";
  if (l.lte(s)) return "stopout";
  if (l.lte(c)) return "call";
  return "ok";
}
export const ZONE_LABEL: Record<MarginZone, string> = trMap({ none: "ui.trading.margin.zone.none", ok: "ui.trading.margin.zone.ok", call: "ui.trading.margin.zone.call", stopout: "ui.trading.margin.zone.stopout" });
