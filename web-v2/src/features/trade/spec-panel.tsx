import { SourceBadge } from "@/components/ui/badge";
import { MOCK_ENABLED } from "@/lib/config";
import type { components } from "@/lib/api/schema";
import { fmtDate, fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { daysToExpiry, GROUP_LABEL, tenorTag } from "@/features/market/stats";

type Instrument = components["schemas"]["Instrument"];
const pct = (v: string | undefined) => { const d = dec(v); return d ? `${d.mul(100).toDecimalPlaces(2).toString()}%` : "—"; };
const hoursText = (h: Instrument["trading_hours"]) => { if (!h) return "24/7 (không đóng cửa)"; const s = (h as Record<string, unknown>).sessions, tz = (h as Record<string, unknown>).tz; return s ? `${String(s)}${tz ? ` (${String(tz)})` : ""}` : JSON.stringify(h); };

/** Tab Thông tin: quy cách hợp đồng (docs/DAC_TA_TERMINAL_DEMO.md). Mọi số lấy từ GET /instruments. */
export function SpecPanel({ i }: { i: Instrument }) {
  const d = daysToExpiry(i.expiry_date);
  const rows: [string, React.ReactNode][] = [
    ["Mã hợp đồng", i.symbol], ["Mặt hàng (underlying)", `${i.underlying ?? i.symbol} · ${GROUP_LABEL[i.grp] ?? i.grp}`],
    ["Loại", i.kind === "perpetual" ? "Vĩnh cửu" : `Kỳ hạn ${tenorTag(i)}`],
    ["Ngày đáo hạn", i.expiry_date ? `${fmtDate(i.expiry_date)}${d !== null && d >= 0 ? ` (còn ${d} ngày)` : ""}` : "Không có"],
    ["Quy cách (contract_size)", `${i.contract_size} đơn vị / 1 HĐ`], ["Bước giá (tick_size)", i.tick_size], ["Bước khối lượng (qty_step)", i.qty_step ?? "—"],
    ["Khối lượng tối thiểu / tối đa", `${i.min_qty ?? "—"} / ${i.max_qty ?? "—"} HĐ`],
    ["Ký quỹ ban đầu (margin_rate)", pct(i.margin_rate)], ["Ký quỹ duy trì (maintenance_rate)", pct(i.maintenance_rate)],
    ["Phí mỗi HĐ (mỗi chiều)", i.commission_per_lot ? `${fmtNumber(i.commission_per_lot)} ${i.quote_currency ?? "USD"}` : "—"],
    ["Giờ giao dịch", hoursText(i.trading_hours)], ["Nguồn giá", <SourceBadge key="s" source={i.price_source} simulated={i.is_simulated} always />],
    ["Trạng thái", i.status === "active" ? "Đang giao dịch" : i.status === "halted" ? "Tạm dừng" : "Ngừng niêm yết"],
  ];
  return (
    <div className="h-full overflow-y-auto p-3">
      <h2 className="mb-2 text-sm font-semibold">{i.name}</h2>
      <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        {rows.map(([k, v]) => <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 text-xs"><dt className="text-muted">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>)}
      </dl>
      <p className="mt-3 text-xs text-muted">{MOCK_ENABLED ? "Dữ liệu mẫu: giá giả để thử giao diện, không phải giá thật." : i.is_simulated ? "Giá của hợp đồng này là giả lập, không phải giá CME/ICE/LME hay sàn nào." : "Giá lấy từ dữ liệu công khai của sàn, chỉ để xem. Lệnh vẫn khớp trong mô phỏng của chúng tôi."}</p>
    </div>
  );
}
