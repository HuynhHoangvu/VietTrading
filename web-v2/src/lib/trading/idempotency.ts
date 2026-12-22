import { ApiError } from "@/lib/api/problem";

export const newKey = (): string => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Một thao tác (đặt lệnh, hủy, đóng...) dùng MỘT Idempotency-Key: bấm lặp hoặc gửi lại sau lỗi mạng dùng lại đúng khoá đó
 *  (máy chủ trả kết quả cũ, không đặt thêm). Đổi nội dung thì sinh khoá mới (tránh 422 idempotency_key_reuse).
 *  Máy chủ đã trả lời nghiệp vụ (4xx) thì khoá đã gắn với kết quả đó: lần sau phải là khoá mới. */
export class IdempotentOp {
  private key: string | null = null;
  private sig: string | null = null;
  keyFor(payload: unknown): string {
    const s = JSON.stringify(payload ?? null);
    if (!this.key || this.sig !== s) { this.key = newKey(); this.sig = s; }
    return this.key;
  }
  /** Báo kết quả: thành công hoặc bị từ chối nghiệp vụ thì xoá khoá; lỗi mạng/5xx/đang xử lý thì giữ để gửi lại cùng khoá. */
  settle(err?: unknown): void {
    if (err === undefined) return this.reset();
    if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.code !== "idempotency_in_progress") this.reset();
  }
  reset() { this.key = null; this.sig = null; }
}
