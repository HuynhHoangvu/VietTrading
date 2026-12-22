/** Nhãn nguồn giá lấy từ DỮ LIỆU API (price_source, is_simulated), không tự suy ra ở giao diện.
 *  Chế độ dữ liệu giả (NEXT_PUBLIC_API_MOCK=1) luôn ghi "Dữ liệu mẫu", kể cả khi bản ghi mẫu mang price_source=okx. */
export interface SourceInfo { label: string; tone: "warn" | "brand" | "neutral"; title: string }
export function sourceInfo(o: { source?: string | null; simulated?: boolean | null; mock?: boolean }): SourceInfo {
  if (o.mock) return { label: "Dữ liệu mẫu", tone: "neutral", title: "Dữ liệu giả để thử giao diện, không phải giá thật" };
  if (o.source === "yahoo") return { label: "Trễ ~15 phút", tone: "warn", title: "Giá hợp đồng tương lai/ngoại hối lấy từ Yahoo Finance (công khai, không chính thức), trễ khoảng 15 phút, không có bid/ask. Lệnh vẫn khớp trong mô phỏng." };
  if (o.source === "okx_basis") return { label: "Giá OKX + chênh lệch kỳ hạn", tone: "brand", title: "Giá vàng OKX (XAU-USDT-SWAP) cộng chênh lệch kỳ hạn tính theo công thức (4%/năm x số ngày còn lại / 365). Không phải giá niêm yết CME. Lệnh vẫn khớp trong mô phỏng." };
  const sim = o.simulated ?? o.source === "sim";
  if (sim || !o.source) return { label: "Mô phỏng", tone: "warn", title: "Giá giả lập của hệ thống, không phải giá sàn thật" };
  const label = o.source.toUpperCase();
  return { label, tone: "brand", title: `Giá đọc từ ${label} (chỉ để xem). Lệnh vẫn khớp trong mô phỏng của chúng tôi.` };
}
