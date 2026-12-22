# Nạp tiền tài khoản live qua cổng thanh toán (VNPay, SANDBOX)

Đặc tả và ghi chú cài đặt (T7 đã cài đặt backend, xem `docs/reports/t7.md`). Hợp đồng nằm ở `contracts/openapi.yaml` (tag `payments`), bảng ở `db/migrations/0004_payments.sql` và `contracts/schema.sql`. Kế hoạch gốc: `docs/superpowers/plans/2026-12-22-live-account-vnpay-sandbox.md`.

**Phạm vi:** cổng chạy chế độ thử nghiệm, tiền không thật, khớp lệnh vẫn mô phỏng. Nhận tiền thật nằm ngoài phạm vi (cần pháp nhân, KYC/AML, giấy phép).

## Quy tắc không được phá
1. **Chỉ IPN đã ký đúng mới cộng tiền.** Trang trả về của trình duyệt (`/payments/vnpay/return`) KHÔNG BAO GIỜ ghi sổ.
2. Ghi sổ đi qua `funding_requests`: tạo `deposit`, rồi duyệt bằng người dùng hệ thống `payment-gateway@system.local` (migration 0004 tạo; `status='locked'` nên không đăng nhập được). Khoá idempotency sổ cái `payment:{intent_id}` nên IPN trùng hoặc song song chỉ cộng một lần. Dùng lại `services/api/crm/ledger.py` (`create_funding`, `decide_funding`, `platform_account_id`, `client_cash_id`), không viết bút toán mới.
3. **Chữ ký:** HMAC-SHA512 trên chuỗi tham số `vnp_*` (bỏ `vnp_SecureHash`, `vnp_SecureHashType`), sắp xếp theo khoá, mã hoá URL theo đúng quy tắc của VNPay. So sánh bằng `hmac.compare_digest`. Đã đối chiếu với tài liệu chính thức (xem mục "Đối chiếu tài liệu VNPay" cuối file); phần còn chưa kiểm được nêu ở đó.
4. **Kiểm số tiền:** `vnp_Amount` = `amount_vnd` × 100 của chính đơn; lệch thì không cộng, trả `04`.
5. **Khoá dòng:** đọc intent bằng `SELECT ... FOR UPDATE`, chỉ chuyển `created -> paid` một lần. Đơn quá `expires_at` hoặc đã `cancelled/failed` thì không cộng.
6. **Tỷ giá chụp lúc tạo đơn** (`PAYMENT_VND_PER_USD`), `amount_usd` tính một lần bằng Decimal, không tính lại khi IPN về. Không dùng số thực.
7. **Tài khoản:** chỉ `trading_accounts.mode='live'` và thuộc đúng khách; demo trả 403 `account_not_live`.
8. **Chống lạm dụng:** giới hạn tần suất tạo đơn theo user, tối đa 5 đơn `created` còn hạn mỗi user.
9. **Khoá production:** `VNPAY_ENV` mặc định `sandbox`. `production` mà thiếu `PAYMENTS_ALLOW_PRODUCTION=1`, hoặc thiếu `VNPAY_TMN_CODE`/`VNPAY_HASH_SECRET`, thì mọi endpoint thanh toán trả 503 `payments_disabled`.
10. **Bí mật:** chỉ từ biến môi trường, không ghi log, không đưa vào `payment_url` (URL chỉ chứa tham số công khai và chữ ký). Nhật ký `payment_events` chỉ lưu băm payload, không lưu thông tin thẻ hay cá nhân.

## Quy ước IPN (đã đối chiếu tài liệu chính thức)
Trả HTTP 200 với JSON (trừ khi bộ giới hạn tần suất công khai từ chối trước khi vào xử lý, hoặc thiếu cấu hình: 429 và 503) `{"RspCode": "...", "Message": "..."}`: `00` thành công, `01` không thấy đơn, `02` đã xác nhận trước đó, `04` sai số tiền, `97` sai chữ ký, `99` lỗi khác. VNPay kết thúc luồng với `00` và `02`; với `01`, `04`, `97`, `99` hoặc quá thời gian chờ thì gọi lại tối đa 10 lần, cách 5 phút. Thứ tự kiểm: chữ ký, tìm đơn, số tiền, trạng thái, rồi mới ghi sổ.

Cài đặt chọn thêm (tài liệu không nói rõ): đơn đã `cancelled/failed/expired` nhận IPN thì trả `02` (không cộng); IPN thành công đến muộn sau khi đơn đóng để lại `payment_events.outcome = rejected_*` cho đối soát; `payment_intents.response_code` chỉ được ghi khi đơn còn `created` (kể cả đã quá hạn). Nếu sổ cái đã cộng nhưng tiến trình dừng trước khi đơn thành `paid` (hai lần commit riêng), IPN gọi lại đóng đơn thành `paid` (outcome `healed`) và không cộng lần hai, kể cả khi đơn đã quá hạn. Trang `return` công khai chỉ trả mã đơn và trạng thái khi chữ ký VNPay hợp lệ (người có đường dẫn ký đúng), không cộng tiền. Giao dịch thành công chỉ khi CẢ `vnp_ResponseCode` và `vnp_TransactionStatus` đều `00`. `vnp_ResponseCode`: `24` khách huỷ thành `cancelled`, `11` hết hạn thành `expired`, còn lại `failed`. Thiếu cấu hình thanh toán thì IPN trả HTTP 503 `payments_disabled` (không có khoá để xác thực, VNPay sẽ gọi lại).

## Chạy và thử
Biến môi trường: `VNPAY_ENV` (`sandbox` mặc định), `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_RETURN_URL` (sandbox mặc định `http://localhost:3000/wallet/payment-result`), `VNPAY_PAY_URL` (sandbox mặc định `https://sandbox.vnpayment.vn/paymentv2/vpcpay.html`, production bắt buộc đặt), `PAYMENT_VND_PER_USD` (25000), `PAYMENT_MIN_VND`, `PAYMENT_MAX_VND`, `PAYMENTS_ALLOW_PRODUCTION`. docker-compose.platform.yml chuyển các biến này vào api.
- Test: `python -m pytest tests/test_api_payments_vnpay.py tests/test_api_payments.py tests/test_api_payments_reconcile.py` (hai file sau cần Docker, tự dựng MySQL và Redis).
- Thử tay với cổng giả (secret THỬ NGHIỆM, trùng với secret API đang chạy): `VNPAY_HASH_SECRET=... API_BASE=http://127.0.0.1:8000 python scripts/fake_vnpay.py pay --url "<payment_url>" --return`. `--code 24` giả lập khách huỷ, `--tamper-amount N` đổi số tiền sau khi ký.
- Đối soát: `DATABASE_URL=... python scripts/reconcile_payments.py [--expire]`, thoát mã 1 nếu có lệch. Mã lệch: `paid_without_funding`, `funding_count`, `funding_mismatch`, `funding_not_completed`, `amount_usd_mismatch`, `ledger_mismatch`, `funding_without_paid_intent`, `stale_created`, `late_success_not_credited`, `ledger_unbalanced`.
- Hết hạn: không có tiến trình riêng. `created` quá `expires_at` được chuyển `expired` khi có người tạo đơn, xem danh sách/chi tiết đơn, mở trang trả về, hoặc chạy đối soát với `--expire`. IPN tự kiểm hạn nên không phụ thuộc việc chuyển này.
- Khoá sổ cái: `funding_requests.idempotency_key = payment:{intent_id}` (khoá của yêu cầu nạp); bút toán sổ cái giữ khoá `funding:{funding_request_id}` của `decide_funding`. Cả hai cùng chặn cộng đôi, thêm khoá hàng `payment_intents FOR UPDATE`.

## Đối chiếu tài liệu VNPay
Nguồn đọc ngày 22/12/2026: https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html (và phần IPN trong cùng trang). Khớp: cổng sandbox `https://sandbox.vnpayment.vn/paymentv2/vpcpay.html` (GET); `vnp_Version=2.1.0`, `vnp_Command=pay`; `vnp_Amount` = số tiền x 100; `vnp_CreateDate`/`vnp_ExpireDate` dạng `yyyyMMddHHmmss` giờ GMT+7; `vnp_CurrCode=VND`; `vnp_IpAddr`, `vnp_Locale`, `vnp_OrderInfo` (không dấu), `vnp_OrderType`, `vnp_ReturnUrl`, `vnp_TxnRef`; chữ ký HMAC-SHA512 trên tham số `vnp_*` sắp xếp tăng dần, bỏ `vnp_SecureHash`/`vnp_SecureHashType`; trang return chỉ kiểm chữ ký và hiển thị; IPN là GET server tới server, trả JSON `RspCode`/`Message`.
Chưa kiểm được (tài liệu không nói rõ hoặc cần khoá thật): (1) mã hoá URL: mẫu PHP/Python dùng `urlencode` (khoảng trắng thành `+`) nhưng mẫu NodeJS ký chuỗi KHÔNG mã hoá; mã này theo kiểu PHP. Với giá trị chỉ gồm chữ số, chữ cái, `-_.` hai cách giống nhau; `vnp_ReturnUrl` có `:/?&=` nên khác nhau, phải thử với sandbox thật. (2) giá trị rỗng: PHP giữ, Java bỏ; `verify()` chấp nhận cả hai. (3) `vnp_TxnRef` phải duy nhất trong ngày: dùng chuỗi hex ngẫu nhiên 32 ký tự. (4) địa chỉ production, API tra cứu/hoàn tiền (`merchant_webapi/api/transaction`) chưa dùng. (5) bộ thẻ test và OTP của sandbox không có trong trang này. (6) Chưa chạy thử với sandbox VNPay thật (cần khoá của chủ dự án, giai đoạn 4).

## Kiểm thử bắt buộc
- Chữ ký: vector cố định, đối chiếu thêm bằng một cài đặt độc lập (`hmac` viết riêng trong test, hoặc thư viện npm `vnpay`) trên cùng chuỗi tham số.
- IPN: đúng thì cộng một lần; gửi trùng và 2 yêu cầu song song vẫn một bút toán; sai chữ ký, sai số tiền, `txn_ref` lạ, đơn hết hạn hoặc đã huỷ thì không cộng và trả mã đúng.
- Sổ cái: `v_unbalanced_transactions` rỗng, số dư khách tăng đúng `amount_usd`.
- Quyền: khách không thấy hay đụng đơn của người khác; nhân viên theo `docs/MA_TRAN_QUYEN.md`.
- Phá cố ý: sửa chữ ký, đổi số tiền sau khi ký, phát lại IPN cũ.
- Cổng giả `scripts/fake_vnpay.py` (do T1 viết): dùng `VNPAY_HASH_SECRET` thử nghiệm để ký IPN gửi vào API, dùng cho test và Playwright. Không gọi mạng ngoài.
