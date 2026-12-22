import type { components } from "./schema";

export type Problem = components["schemas"]["Problem"];

/** Lỗi hợp đồng ném ra từ lớp gọi API (đã chuẩn hoá, kể cả khi máy chủ không trả Problem). */
export class ApiError extends Error {
  constructor(public problem: Problem) { super(problem.detail ?? problem.title); }
  get status() { return this.problem.status; }
  get code() { return this.problem.code; }
}

const MSG: Record<string, string> = {
  invalid_credentials: "Sai email hoặc mật khẩu.",
  account_locked: "Tài khoản đang bị khoá. Liên hệ nhân viên hỗ trợ.",
  rate_limited: "Bạn thử quá nhiều lần, đợi một lúc rồi thử lại.",
  invalid_current_password: "Mật khẩu hiện tại không đúng.",
  invalid_code: "Mã không đúng hoặc đã dùng rồi.",
  mfa_expired: "Phiên xác thực đã hết hạn hoặc sai quá nhiều lần. Đăng nhập lại.",
  invalid_token: "Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.",
  email_taken: "Email này đã được dùng.",
  account_not_empty: "Còn vị thế mở, yêu cầu nạp/rút đang chờ hoặc còn tiền. Hãy xử lý trước khi xoá.",
  two_factor_enabled: "Đã bật xác thực hai bước.",
  token_expired: "Phiên đăng nhập đã hết hạn.",
  not_authenticated: "Bạn cần đăng nhập.",
  forbidden_role: "Vai trò của bạn không được dùng chức năng này.",
  forbidden_scope: "Bạn không có quyền với dữ liệu này (ngoài phạm vi được giao).",
  validation_error: "Dữ liệu chưa hợp lệ, kiểm tra các ô bên dưới.",
  insufficient_margin: "Không đủ ký quỹ khả dụng. Giảm khối lượng hoặc nạp thêm tiền.",
  insufficient_balance: "Số dư không đủ cho yêu cầu này.",
  idempotency_in_progress: "Thao tác trước đang được xử lý, đợi vài giây rồi xem lại danh sách.",
  idempotency_key_reuse: "Nội dung đã thay đổi so với lần gửi trước. Hãy gửi lại.",
  invalid_transition: "Trạng thái hiện tại không cho phép thao tác này.",
  self_approval_forbidden: "Bạn không thể tự duyệt yêu cầu của chính mình.",
  price_unavailable: "Chưa có giá mới từ nguồn giá nên lệnh thị trường bị từ chối để không khớp ở giá cũ. Thử lại khi giá cập nhật hoặc đặt lệnh chờ.",
  account_not_tradable: "Tài khoản đang bị tạm khoá hoặc đã đóng nên không đặt lệnh được.",
  instrument_not_active: "Hợp đồng này đang tạm ngừng giao dịch.",
  instrument_not_found: "Không tìm thấy hợp đồng này.",
  invalid_qty: "Khối lượng không hợp lệ với hợp đồng này (ngoài giới hạn hoặc sai bước).",
  invalid_sl_tp: "Mức cắt lỗ/chốt lời không hợp lệ so với giá vào lệnh.",
  position_closed: "Vị thế này đã được đóng trước đó.",
  invalid_price_tick: "Giá không đúng bước giá của hợp đồng. Chọn giá là bội số của bước giá.",
  invalid_price_band: "Giá nằm ngoài dải cho phép quanh giá đánh dấu. Chọn giá trong khoảng Giá tối thiểu đến Giá tối đa.",
  order_not_found: "Không tìm thấy lệnh này.",
  order_not_cancellable: "Lệnh này đã khớp hoặc đã hủy nên không hủy được nữa.",
  data_insufficient: "Chưa đủ dữ liệu nến để phân tích.",
  scenario_unavailable: "Kịch bản chưa sẵn sàng.",
  idempotency_key_required: "Thiếu mã chống gửi trùng. Tải lại trang rồi thử lại.",
  demo_fund_limit_reached: "Bạn đã nhận đủ hạn mức tiền ảo (10.000 USD). Muốn nhận lại từ đầu, hãy bấm Đặt lại tài khoản demo.",
  forbidden_demo: "Chức năng này chỉ dành cho tài khoản demo.",
  account_not_live: "Chỉ tài khoản Live (thanh toán thử nghiệm) mới nạp tiền qua cổng. Hãy chọn tài khoản Live rồi thử lại.",
  payment_amount_out_of_range: "Số tiền ngoài giới hạn cho phép mỗi lần nạp. Kiểm tra lại số tiền.",
  payment_expired: "Đơn nạp đã hết hạn. Hãy tạo đơn mới.",
  payment_signature_invalid: "Không xác minh được phản hồi từ cổng thanh toán. Số dư chỉ thay đổi khi hệ thống xác nhận.",
  payments_disabled: "Tính năng nạp tiền đang tạm tắt. Thử lại sau.",
  email_exists: "Email này đã có tài khoản. Hãy đăng nhập hoặc dùng email khác.",
  account_exists_password: "Email này đã có tài khoản đăng nhập bằng mật khẩu. Hãy đăng nhập bằng mật khẩu.",
  oauth_failed: "Không đăng nhập được bằng Google. Hãy thử lại.",
  google_cancelled: "Bạn đã huỷ đăng nhập Google.",
  google_disabled: "Đăng nhập Google chưa được bật trên máy chủ này.",
  dependency_unavailable: "Hệ thống đang bận, thử lại sau ít phút.",
  internal_error: "Máy chủ gặp lỗi. Thử lại sau.",
};
/** Mã nghiệp vụ mà `detail` của máy chủ có thông tin hữu ích kèm theo (số tiền cần, giới hạn...). */
const WITH_DETAIL = new Set(["insufficient_margin", "invalid_price_tick", "invalid_price_band", "price_unavailable", "invalid_qty", "invalid_sl_tp", "account_not_tradable", "insufficient_balance"]);

export interface Friendly { message: string; fields: Record<string, string>; status: number; code?: string; notFound: boolean; forbidden: boolean }

/** Mọi lỗi (Problem, ApiError, lỗi mạng) -> câu thân thiện + lỗi theo ô. Không bao giờ ném. */
export function friendly(err: unknown): Friendly {
  const p: Partial<Problem> | null = err instanceof ApiError ? err.problem : err && typeof err === "object" && "status" in err ? (err as Partial<Problem>) : null;
  if (!p) return { message: "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.", fields: {}, status: 0, notFound: false, forbidden: false };
  const fields = Object.fromEntries((p.errors ?? []).filter((e) => e.field && e.message).map((e) => [e.field!, e.message!]));
  let base = (p.code && MSG[p.code]) || p.title || "Có lỗi xảy ra, vui lòng thử lại.";
  if (p.status === 404 && !p.code) base = "Chức năng này chưa có trên máy chủ hiện tại.";
  if (p.code && WITH_DETAIL.has(p.code) && p.detail) base = `${base} (${p.detail})`;
  return { message: base, fields, status: p.status ?? 0, code: p.code, notFound: p.status === 404, forbidden: p.status === 403 };
}
