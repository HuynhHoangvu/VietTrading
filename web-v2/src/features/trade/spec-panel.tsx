import { SourceBadge } from "@/components/ui/badge";
import { MOCK_ENABLED } from "@/lib/config";
import type { components } from "@/lib/api/schema";
import { fmtDate, fmtNumber } from "@/lib/format";
import { dec } from "@/lib/money";
import { daysToExpiry, GROUP_LABEL, tenorTag } from "@/features/market/stats";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];
const pct = (v: string | undefined) => { const d = dec(v); return d ? `${d.mul(100).toDecimalPlaces(2).toString()}%` : "—"; };
const hoursText = (h: Instrument["trading_hours"]) => { if (!h) return tr("ui.trade.specPanel.247KhongDong"); const s = (h as Record<string, unknown>).sessions, tz = (h as Record<string, unknown>).tz; return s ? `${String(s)}${tz ? ` (${String(tz)})` : ""}` : JSON.stringify(h); };

/** Tab Thông tin: quy cách hợp đồng (docs/DAC_TA_TERMINAL_DEMO.md). Mọi số lấy từ GET /instruments. */
export function SpecPanel({ i }: { i: Instrument }) {
  const d = daysToExpiry(i.expiry_date);
  const rows: [string, React.ReactNode][] = [
    [tr("ui.trade.specPanel.maHopDong"), i.symbol], [tr("ui.trade.specPanel.matHangUnderlying"), `${i.underlying ?? i.symbol} · ${GROUP_LABEL[i.grp] ?? i.grp}`],
    [tr("ui.trade.specPanel.loai"), i.kind === "perpetual" ? tr("ui.trade.specPanel.vinhCuu") : tr("ui.trade.specPanel.kyHan", { p1: tenorTag(i) })],
    [tr("ui.trade.specPanel.ngayDaoHan"), i.expiry_date ? `${fmtDate(i.expiry_date)}${d !== null && d >= 0 ? tr("ui.trade.specPanel.conNgay", { d }) : ""}` : tr("ui.trade.specPanel.khongCo")],
    [tr("ui.trade.specPanel.quyCachContractSize"), tr("ui.trade.specPanel.donVi1Hd", { contract_size: i.contract_size })], [tr("ui.trade.specPanel.buocGiaTickSize"), i.tick_size], [tr("ui.trade.specPanel.buocKhoiLuongQty"), i.qty_step ?? "—"],
    [tr("ui.trade.specPanel.khoiLuongToiThieu"), tr("ui.trade.specPanel.hd", { p1: i.min_qty ?? "—", p2: i.max_qty ?? "—" })],
    [tr("ui.trade.specPanel.kyQuyBanDau"), pct(i.margin_rate)], [tr("ui.trade.specPanel.kyQuyDuyTri"), pct(i.maintenance_rate)],
    [tr("ui.trade.specPanel.phiMoiHdMoi"), i.commission_per_lot ? `${fmtNumber(i.commission_per_lot)} ${i.quote_currency ?? "USD"}` : "—"],
    [tr("ui.trade.specPanel.gioGiaoDich"), hoursText(i.trading_hours)], [tr("ui.trade.specPanel.nguonGia"), <SourceBadge key="s" source={i.price_source} simulated={i.is_simulated} always />],
    [tr("ui.trade.specPanel.trangThai"), i.status === "active" ? tr("ui.trade.specPanel.dangGiaoDich") : i.status === "halted" ? tr("ui.trade.specPanel.tamDung") : tr("ui.trade.specPanel.ngungNiemYet")],
  ];
  return (
    <div className="h-full overflow-y-auto p-3">
      <h2 className="mb-2 text-sm font-semibold">{i.name}</h2>
      <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        {rows.map(([k, v]) => <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 text-xs"><dt className="text-muted">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>)}
      </dl>
      <p className="mt-3 text-xs text-muted">{MOCK_ENABLED ? tr("ui.trade.specPanel.duLieuMauGia") : i.is_simulated ? tr("ui.trade.specPanel.giaCuaHopDong") : tr("ui.trade.specPanel.giaLayTuDu")}</p>
    </div>
  );
}
