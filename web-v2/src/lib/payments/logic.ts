import { Decimal, dec } from "@/lib/money";
import type { components } from "@/lib/api/schema";
import { tr } from "@/i18n/runtime";

export type PaymentStatus = components["schemas"]["PaymentStatus"];
export type PaymentConfig = components["schemas"]["PaymentConfig"];

type StatusView = { label: string; tone: "warn" | "up" | "down" | "neutral" };
const status = (s: PaymentStatus, tone: StatusView["tone"]): StatusView => ({ get label() { return tr(`ui.payments.status.${s}`); }, tone });
/** Nhãn trạng thái đơn nạp (dịch khi đọc) và tông màu huy hiệu. */
export const PAYMENT_STATUS: Record<PaymentStatus, StatusView> = {
  created: status("created", "warn"), paid: status("paid", "up"), failed: status("failed", "down"), expired: status("expired", "neutral"), cancelled: status("cancelled", "neutral"),
};
export const isTerminal = (s: PaymentStatus | undefined): boolean => !!s && s !== "created";

/** Nhóm nghìn kiểu Việt ("1.234.567") cho chuỗi chữ số, không qua số thực. */
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** Ô nhập VND: giữ chữ số, bỏ số 0 đầu, nhóm nghìn. "" khi không có chữ số. */
export function formatVndInput(raw: string): string {
  const d = raw.replace(/\D/g, "").replace(/^0+/, "");
  return group(d);
}
/** Ô nhập đã nhóm nghìn -> số nguyên VND (Decimal); rỗng hoặc 0 -> null. */
export function parseVnd(raw: string): Decimal | null {
  const d = raw.replace(/\D/g, "");
  const v = d ? new Decimal(d) : null;
  return v && v.gt(0) ? v : null;
}
/** Số tiền hợp đồng (chuỗi thập phân) -> "1.500.000" (làm tròn về đồng). */
export function fmtVnd(v: string | null | undefined): string {
  const d = dec(v);
  if (!d) return "—";
  const s = d.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0);
  return (s.startsWith("-") ? "-" : "") + group(s.replace("-", ""));
}
/** USD: ít nhất 2, nhiều nhất 8 chữ số thập phân (bỏ số 0 thừa phía sau), dấu phẩy thập phân kiểu Việt. */
export function fmtUsd(v: string | Decimal | null | undefined): string {
  const d = v instanceof Decimal ? v : dec(v);
  if (!d) return "—";
  const [i = "0", f = ""] = d.toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN).toFixed(8).replace(/0+$/, "").split(".");
  const neg = i.startsWith("-");
  return `${neg ? "-" : ""}${group(i.replace("-", ""))},${f.padEnd(2, "0")}`;
}

/** Ước tính USD = VND / tỷ giá (Decimal, 8 chữ số thập phân). null khi thiếu số liệu hoặc tỷ giá <= 0. */
export function estimateUsd(vnd: Decimal | null, vndPerUsd: string | null | undefined): Decimal | null {
  const rate = dec(vndPerUsd);
  if (!vnd || !rate || rate.lte(0)) return null;
  return vnd.div(rate).toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN);
}

/** Kiểm số tiền theo giới hạn của cấu hình. Trả câu lỗi tiếng Việt hoặc null nếu hợp lệ. */
export function checkAmount(vnd: Decimal | null, cfg: Pick<PaymentConfig, "min_vnd" | "max_vnd"> | undefined): string | null {
  if (!vnd) return tr("ui.payments.logic.nhapSoTienCan");
  const min = dec(cfg?.min_vnd), max = dec(cfg?.max_vnd);
  if (min && vnd.lt(min)) return tr("ui.payments.logic.soTienToiThieu", { p1: fmtVnd(min.toString()) });
  if (max && vnd.gt(max)) return tr("ui.payments.logic.soTienToiDa", { p1: fmtVnd(max.toString()) });
  return null;
}

export const POLL_EVERY_MS = 2000;
export const POLL_MAX_MS = 30_000;
/** Độ trễ tới lần hỏi tiếp: false khi đơn đã ở trạng thái cuối hoặc đã quá hạn hỏi (30 giây). */
export function pollDelay(status: PaymentStatus | undefined, elapsedMs: number): number | false {
  if (isTerminal(status) || elapsedMs >= POLL_MAX_MS) return false;
  return POLL_EVERY_MS;
}

/** Chỉ cho chuyển sang đường dẫn http(s) hoặc đường dẫn nội bộ ("/..." nhưng không "//..."): chặn javascript: và tương tự. */
export function safeRedirectUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  if (u.startsWith("/") && !u.startsWith("//") && !u.startsWith("/\\")) return u;
  try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : null; } catch { return null; }
}

/** Lấy các tham số vnp_* và id từ chuỗi truy vấn của trang kết quả (chỉ để TRA CỨU, không dùng để kết luận). */
export function readResultParams(search: URLSearchParams): { txnRef: string | null; id: number | null; vnp: Record<string, string> } {
  const vnp: Record<string, string> = {};
  search.forEach((v, k) => { if (k.startsWith("vnp_")) vnp[k] = v; });
  const id = Number(search.get("id"));
  return { txnRef: vnp.vnp_TxnRef ?? null, id: Number.isInteger(id) && id > 0 ? id : null, vnp };
}
