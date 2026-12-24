import { tr } from "@/i18n/runtime";
/** Nhãn nguồn giá lấy từ DỮ LIỆU API (price_source, is_simulated), không tự suy ra ở giao diện.
 *  Chế độ dữ liệu giả (NEXT_PUBLIC_API_MOCK=1) luôn ghi "Dữ liệu mẫu", kể cả khi bản ghi mẫu mang price_source=okx. */
export interface SourceInfo { label: string; tone: "warn" | "brand" | "neutral"; title: string }
export function sourceInfo(o: { source?: string | null; simulated?: boolean | null; mock?: boolean }): SourceInfo {
  if (o.mock) return { label: tr("ui.source.duLieuMau"), tone: "neutral", title: tr("ui.source.duLieuGiaDe") };
  if (o.source === "okx_basis") return { label: tr("ui.source.giaOkxChenhLech"), tone: "brand", title: tr("ui.source.giaVangOkxXau") };
  const sim = o.simulated ?? o.source === "sim";
  if (sim || !o.source) return { label: tr("ui.source.moPhong"), tone: "warn", title: tr("ui.source.giaGiaLapCua") };
  const label = o.source.toUpperCase();
  return { label, tone: "brand", title: tr("ui.source.giaDocTuChi", { label }) };
}
