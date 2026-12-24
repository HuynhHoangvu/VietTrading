import type { components } from "@/lib/api/schema";
import { Decimal, dec } from "@/lib/money";
import { tr } from "@/i18n/runtime";

type Instrument = components["schemas"]["Instrument"];
/** ct: số hợp đồng (HĐ, lot). base: số đơn vị tài sản gốc (BTC, cổ phiếu...). usd: giá trị danh nghĩa bằng USD. */
export type QtyUnit = "ct" | "base" | "usd";
export interface UnitOpt { id: QtyUnit; label: string }

const baseOf = (i: Pick<Instrument, "symbol" | "underlying">) => (i.underlying ?? i.symbol).split("-")[0]!.toUpperCase();
/** Nhóm mua theo lot (HĐ). "fx" (ngoại hối) chưa có trong schema API nên so sánh theo chuỗi. */
const isLotGroup = (grp: string) => grp === "metal" || grp === "energy" || grp === "agri" || grp === "fx";

/** Crypto, cổ phiếu, chỉ số mua theo giá trị USD (hoặc số coin); kim loại, năng lượng, nông sản mua theo lot (HĐ). Backend luôn nhận số HĐ. */
export const defaultUnit = (i: Pick<Instrument, "grp">): QtyUnit => (isLotGroup(i.grp) ? "ct" : "usd");

export function unitOptions(i: Pick<Instrument, "grp" | "symbol" | "underlying">): UnitOpt[] {
  if ((i.grp as string) === "fx") return [{ id: "ct", label: "lot" }]; // ngoại hối: chỉ lot; USD không quy đổi được thẳng khi tiền định giá khác USD
  if (isLotGroup(i.grp)) return [{ id: "ct", label: tr("ui.trading.units.hd") }, { id: "usd", label: "USD" }];
  return [{ id: "usd", label: "USD" }, { id: "base", label: baseOf(i) }, { id: "ct", label: tr("ui.trading.units.hd") }];
}

/** Bước nhập của từng đơn vị. */
export function unitStep(unit: QtyUnit, i: Pick<Instrument, "contract_size" | "qty_step">): string {
  if (unit === "usd") return "1";
  if (unit === "base") { const s = dec(i.qty_step), c = dec(i.contract_size); return s && c ? s.mul(c).toString() : "0.01"; }
  return i.qty_step ?? "0.01";
}

/** Đổi số nhập (theo đơn vị đang chọn) ra số HĐ, làm tròn XUỐNG theo qty_step (không vượt số tiền khách nhập). "" nếu thiếu giá hoặc dữ liệu. */
export function toContracts(unit: QtyUnit, amount: string, i: Pick<Instrument, "contract_size" | "qty_step">, price: Decimal | null): string {
  const a = dec(amount), cs = dec(i.contract_size), step = dec(i.qty_step);
  if (!a || a.lte(0) || !cs || cs.lte(0) || !step || step.lte(0)) return "";
  let q: Decimal;
  if (unit === "ct") q = a;
  else if (unit === "base") q = a.div(cs);
  else { if (!price || price.lte(0)) return ""; q = a.div(price.mul(cs)); }
  if (unit === "ct") return amount;  // giữ nguyên chuỗi khách gõ để các kiểm tra bước/tối thiểu báo đúng lỗi
  return q.div(step).floor().mul(step).toFixed(step.decimalPlaces());
}

/** Số HĐ -> số hiển thị theo đơn vị (để giữ nguyên khối lượng khi đổi đơn vị hoặc kéo thanh trượt). "" nếu không đổi được. */
export function fromContracts(unit: QtyUnit, qtyCt: string, i: Pick<Instrument, "contract_size">, price: Decimal | null): string {
  const q = dec(qtyCt), cs = dec(i.contract_size);
  if (!q || q.lte(0) || !cs) return "";
  if (unit === "ct") return qtyCt;
  if (unit === "base") return q.mul(cs).toFixed(); // chính xác, không làm tròn: làm tròn xuống sẽ khiến toContracts rớt một bước
  // làm tròn LÊN xu: nếu làm tròn xuống thì toContracts (floor) có thể ra thấp hơn đúng một bước so với số HĐ gốc
  return price && price.gt(0) ? q.mul(cs).mul(price).toDecimalPlaces(2, Decimal.ROUND_UP).toFixed() : "";
}

/** Giá trị danh nghĩa (USD) của số HĐ ở giá đã cho. Ngoại hối: USD là đồng cơ sở thì = qty x cỡ lot; USD là đồng định giá thì như thường; cặp chéo (EUR-JPY...) cần giá khác nên trả null. */
export const notionalUsd = (qtyCt: string, i: Pick<Instrument, "contract_size"> & Partial<Pick<Instrument, "grp" | "symbol" | "underlying">>, price: Decimal | null): string | null => {
  const q = dec(qtyCt), cs = dec(i.contract_size);
  if (!q || !cs) return null;
  if ((i.grp as string | undefined) === "fx") {
    const [b, quote] = (i.underlying ?? i.symbol ?? "").toUpperCase().split("-");
    if (b === "USD") return q.mul(cs).toDecimalPlaces(2).toFixed(2);
    if (quote !== "USD") return null;
  }
  return price && price.gt(0) ? q.mul(cs).mul(price).toDecimalPlaces(2).toFixed(2) : null;
};
