import { tr } from "@/i18n/runtime";
import type { components } from "./schema";

export type Problem = components["schemas"]["Problem"];

/** Lỗi hợp đồng ném ra từ lớp gọi API (đã chuẩn hoá, kể cả khi máy chủ không trả Problem). */
export class ApiError extends Error {
  constructor(public problem: Problem) { super(problem.detail ?? problem.title); }
  get status() { return this.problem.status; }
  get code() { return this.problem.code; }
}

/** Câu thân thiện theo mã lỗi, nằm ở messages/*.json (khoá error.<mã>). */
const known = (c: string | undefined): string | null => { if (!c) return null; const k = `error.${c}`, v = tr(k); return v === k ? null : v; };
/** Mã nghiệp vụ mà `detail` của máy chủ có thông tin hữu ích kèm theo (số tiền cần, giới hạn...). */
const WITH_DETAIL = new Set(["insufficient_margin", "invalid_price_tick", "invalid_price_band", "price_unavailable", "invalid_qty", "invalid_sl_tp", "account_not_tradable", "insufficient_balance"]);

export interface Friendly { message: string; fields: Record<string, string>; status: number; code?: string; notFound: boolean; forbidden: boolean }

/** Mọi lỗi (Problem, ApiError, lỗi mạng) -> câu thân thiện + lỗi theo ô. Không bao giờ ném. */
export function friendly(err: unknown): Friendly {
  const p: Partial<Problem> | null = err instanceof ApiError ? err.problem : err && typeof err === "object" && "status" in err ? (err as Partial<Problem>) : null;
  if (!p) return { message: tr("error.network"), fields: {}, status: 0, notFound: false, forbidden: false };
  const fields = Object.fromEntries((p.errors ?? []).filter((e) => e.field && e.message).map((e) => [e.field!, e.message!]));
  let base = known(p.code) || p.title || tr("error.generic");
  if (p.status === 404 && !p.code) base = tr("error.notImplemented");
  if (p.code && WITH_DETAIL.has(p.code) && p.detail) base = `${base} (${p.detail})`;
  return { message: base, fields, status: p.status ?? 0, code: p.code, notFound: p.status === 404, forbidden: p.status === 403 };
}
