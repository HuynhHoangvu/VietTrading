import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { MOCK_ENABLED } from "@/lib/config";
import { sourceInfo } from "@/lib/source";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n/runtime";

const badge = cva("inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-[11px] font-semibold leading-4", {
  variants: { tone: { neutral: "bg-bg-alt text-muted ring-1 ring-line", brand: "bg-brand-soft text-brand-text", up: "bg-bg-alt text-up ring-1 ring-up", down: "bg-bg-alt text-down ring-1 ring-down", warn: "bg-bg-alt text-ref ring-1 ring-ref" } },
  defaultVariants: { tone: "neutral" },
});
export const Badge = ({ className, tone, ...p }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) => <span className={cn(badge({ tone }), className)} {...p} />;

/** Huy hiệu nguồn giá: nhãn lấy từ price_source/is_simulated của API; chế độ dữ liệu giả luôn ghi "Dữ liệu mẫu". */
/** Chỉ hiện khi dữ liệu KHÔNG phải giá sàn thật ("Mô phỏng", "Dữ liệu mẫu"). Giá thật là điều hiển nhiên nên không gắn nhãn tên sàn, trừ khi `always` (bảng thông số hợp đồng). */
export function SourceBadge({ source, simulated, always }: { source?: string | null; simulated?: boolean | null; always?: boolean }) {
  const s = sourceInfo({ source, simulated, mock: MOCK_ENABLED });
  if (s.tone === "brand" && !always) return null; // okx_basis: không hiện nhãn trên màn hình, giải thích nằm ở tooltip/tài liệu
  return <span className="inline-flex items-center gap-1"><Badge tone={s.tone} title={s.title}>{s.label}</Badge></span>;
}

/** Trạng thái giá cần cảnh báo: thị trường đóng cửa, mất kết nối nguồn, giá chưa cập nhật. LIVE/DELAYED không hiện. */
export function PriceStatusBadge({ status, stale }: { status?: string | null; stale?: boolean }) {
  const s = status === "MARKET_CLOSED" ? { t: tr("ui.ui.badge.thiTruongDongCua"), tone: "warn" as const } : status === "DISCONNECTED" ? { t: tr("ui.ui.badge.matKetNoiGia"), tone: "down" as const } : stale ? { t: tr("ui.ui.badge.giaChuaCapNhat"), tone: "warn" as const } : null;
  return s ? <Badge tone={s.tone} data-testid="price-status" title={tr("ui.ui.badge.lenhMoPhongKhong")}>{s.t}</Badge> : null;
}
