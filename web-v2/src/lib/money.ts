import Decimal from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });
export { Decimal };

/** Chuỗi thập phân hợp đồng -> Decimal; rỗng hoặc sai dạng -> null (không ném lỗi trong giao diện). */
export function dec(v: string | number | null | undefined): Decimal | null {
  if (v === null || v === undefined || v === "") return null;
  try { const d = new Decimal(v); return d.isFinite() ? d : null; } catch { return null; }
}

/** Bước lưới: giá/khối lượng có là bội của step không (kể cả step thập phân như 0.01). */
export function isMultipleOf(value: Decimal, step: Decimal): boolean {
  return step.gt(0) && value.mod(step).isZero();
}

/** Làm tròn theo bước, trả về chuỗi có đúng số chữ số thập phân của step. */
export function roundToStep(value: Decimal, step: Decimal): string {
  if (step.lte(0)) return value.toString();
  return value.div(step).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).mul(step).toFixed(Math.max(0, step.decimalPlaces()));
}
