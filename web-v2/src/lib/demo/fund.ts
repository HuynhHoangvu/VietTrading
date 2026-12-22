import { Decimal, dec } from "@/lib/money";
import { fmtNumber } from "@/lib/format";

/** Hạn mức tiền ảo (người dùng chốt 2026-12-21): tổng tiền NHẬN từ quỹ demo tối đa 10.000 USD mỗi tài khoản demo.
 *  Lãi giao dịch không tính vào hạn mức. Máy chủ mới là nơi cưỡng chế; giao diện chỉ hiển thị và khóa nút. */
export const DEMO_FUND_LIMIT = "10000.00";
/** Mock: mỗi lần bấm cấp tối đa bằng số này (giả định, chưa có quy định; máy chủ thật quyết định). */
export const MOCK_FUND_STEP = "5000.00";
export const MOCK_INITIAL_GRANT = "5000.00";

export interface FundStatus { received_total: string; limit: string; remaining: string }

/** Chấp nhận phản hồi của máy chủ khi đủ ba trường là chuỗi thập phân hợp lệ; ngược lại coi như chưa có thông tin. */
export function parseFundStatus(x: unknown): FundStatus | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const [r, l, m] = [dec(o.received_total as string), dec(o.limit as string), dec(o.remaining as string)];
  return r && l && m ? { received_total: r.toFixed(2), limit: l.toFixed(2), remaining: Decimal.max(m, 0).toFixed(2) } : null;
}

export interface FundView { reached: boolean; label: string; hint: string; pct: number }
export function fundView(s: FundStatus | null | undefined): FundView | null {
  if (!s) return null;
  const rec = dec(s.received_total)!, lim = dec(s.limit)!, rem = dec(s.remaining)!, reached = rem.lte(0);
  const label = `Đã nhận ${fmtNumber(rec.toFixed(2), rec.isInteger() ? 0 : 2)} / ${fmtNumber(lim.toFixed(2), lim.isInteger() ? 0 : 2)} USD`;
  return {
    reached, label, pct: lim.gt(0) ? Math.min(100, rec.div(lim).mul(100).toNumber()) : 0,
    hint: reached ? "Đã chạm hạn mức tiền ảo. Muốn nhận lại từ đầu, hãy bấm Đặt lại tài khoản demo." : `Còn nhận được tối đa ${fmtNumber(rem.toFixed(2), rem.isInteger() ? 0 : 2)} USD. Lãi giao dịch không tính vào hạn mức.`,
  };
}

/** Số tiền một lần nhận: không vượt phần còn lại của hạn mức (mock dùng; máy chủ thật có luật riêng). */
export function grantAmount(received: Decimal.Value, limit: Decimal.Value = DEMO_FUND_LIMIT, step: Decimal.Value = MOCK_FUND_STEP): Decimal {
  const remaining = Decimal.max(new Decimal(limit).minus(received), 0);
  return Decimal.min(remaining, step);
}
