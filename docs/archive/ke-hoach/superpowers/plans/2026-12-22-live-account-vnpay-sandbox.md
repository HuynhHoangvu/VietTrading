# Tài khoản live nạp tiền qua cổng thanh toán VNPay (sandbox)

## Context
Hiện nền tảng chỉ có tài khoản DEMO (tiền ảo, nhận tối đa 10.000 USD, `trading_accounts.mode='demo'`). Người dùng muốn thêm loại **tài khoản thật** có luồng nạp tiền qua cổng thanh toán, tách hẳn khỏi demo. Quyết định đã chốt với người dùng: tài khoản live nạp qua **VNPay sandbox** (cổng chạy chế độ thử nghiệm, tiền không thật). Khớp lệnh vẫn là mô phỏng. Đủ cho demo CV và dựng sẵn khung để sau này mới xét tiền thật.

Đã có sẵn (tái dùng, không viết lại):
- `trading_accounts.mode ENUM('demo','live')` (db/migrations/0003_demo_accounts.sql).
- Yêu cầu nạp/rút + máy trạng thái + duyệt: `funding_requests`, `libs/finance/funding.py`, `services/api/crm/ledger.py` (`create_funding`, `decide_funding`, `client_cash_id`, `platform_account_id`), bút toán kép `libs/finance/ledger.py`.
- Mẫu viết tiền có khoá idempotency và tài khoản hệ thống: `services/api/trading/demo.py` (`_tx_key`, `_post_adjustment`).
- Ma trận quyền và ngưỡng bốn mắt (mặc định 10.000 USD, chưa được người dùng xác nhận): `docs/MA_TRAN_QUYEN.md`.

## Quyết định thiết kế (mình chọn, đề xuất điều chỉnh được)
1. **Cộng tiền chỉ từ IPN đã ký đúng** (server tới server), không từ trang trả về của trình duyệt. IPN hợp lệ + số tiền khớp + chưa xử lý thì mới ghi sổ.
2. **Đi qua `funding_requests`**: IPN thành công tạo `deposit` rồi tự duyệt bằng người dùng hệ thống `payment-gateway` (cột `decided_by` bắt buộc khác rỗng). Nhờ đó báo cáo nạp/rút, sao kê, drill-down giữ nguyên. Khoá idempotency `payment:{intent_id}` nên IPN gửi trùng chỉ cộng một lần.
3. **Tiền tệ:** khách trả VND, sổ cái giữ USD. Tỷ giá cố định cấu hình qua biến môi trường (`PAYMENT_VND_PER_USD`, mặc định 25.000), **chụp tỷ giá vào bản ghi thanh toán** để đối soát không lệch khi đổi tỷ giá. Giới hạn mỗi lần theo biến môi trường (mặc định 100.000 đến 100.000.000 VND).
4. **Rút tiền live:** giữ luồng hiện có (khách tạo, quản lý duyệt, kiểm ký quỹ khả dụng, người duyệt khác người tạo). Sandbox không chi tiền thật, giao diện ghi rõ.
5. **Nhãn trung thực:** giao diện gọi là "Tài khoản Live (thanh toán thử nghiệm)", luôn có dòng "Thanh toán chạy sandbox, tiền không thật; khớp lệnh mô phỏng". Không dùng chữ khiến hiểu là sàn thật. Thanh DEMO vàng giữ cho tài khoản demo; tài khoản live có thanh riêng màu khác.
6. **Khoá production:** `VNPAY_ENV=sandbox` mặc định. Đặt `production` mà thiếu `PAYMENTS_ALLOW_PRODUCTION=1` thì API không khởi động mục thanh toán. Ghi trong tài liệu: nhận tiền thật cần pháp nhân, KYC/AML, giấy phép phù hợp; chưa làm trong phạm vi này.
7. **Bí mật chỉ qua biến môi trường:** `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_RETURN_URL`. Người dùng tự đăng ký merchant sandbox VNPay và tự đặt giá trị; mình không đăng ký hộ, không nhập khoá vào đâu, không đọc `.env`.

## Dữ liệu (migration `db/migrations/0004_payments.sql`)
- `payment_intents`: id, user_id, account_id (chỉ `mode='live'`), provider (`vnpay`), amount_vnd BIGINT, fx_vnd_per_usd DECIMAL, amount_usd DECIMAL(20,8), status (`created|paid|failed|expired|cancelled`), `txn_ref` UNIQUE (gửi sang VNPay), provider_txn_no, response_code, funding_request_id NULL, created_at, expires_at (15 phút), paid_at, idempotency_key UNIQUE theo user.
- `payment_events`: nhật ký mỗi lần nhận IPN hoặc trang trả về: intent_id, kind, chữ ký hợp lệ hay không, băm payload, IP, thời điểm. Không lưu thẻ hay thông tin cá nhân.
- Cập nhật `contracts/schema.sql`. Không thêm loại tài khoản sổ cái mới: dùng `platform_clearing` có sẵn làm đối ứng.

## API (T1 làm, hợp đồng do người nghiệm thu viết trước)
- `POST /v1/payments/vnpay/create` (Idempotency-Key): kiểm tài khoản live thuộc khách, giới hạn số tiền, tạo intent, trả `payment_url` đã ký HMAC-SHA512 (tham số sắp xếp, mã hoá đúng quy tắc VNPay).
- `GET /v1/payments/vnpay/ipn`: xác thực chữ ký bằng so sánh thời gian cố định, tìm intent theo `txn_ref`, kiểm số tiền khớp, kiểm trạng thái chưa xử lý, khoá dòng intent (`FOR UPDATE`), ghi sổ một lần; trả mã JSON VNPay yêu cầu (đã xử lý, sai chữ ký, không thấy đơn, sai số tiền...). Luôn idempotent.
- `GET /v1/payments/vnpay/return`: chỉ xác thực chữ ký và trả trạng thái để hiển thị; **không bao giờ cộng tiền**.
- `GET /v1/payments`: lịch sử của chính khách; nhân viên theo phạm vi quyền.
- Lỗi mới trong contract: `payment_amount_out_of_range`, `account_not_live`, `payment_expired`, `payment_signature_invalid`. Chống lạm dụng: giới hạn tần suất tạo intent theo user, tối đa N intent đang chờ.

## Giao diện (T3 làm)
- Trang Ví: chuyển Demo | Live. Tab Live có nút "Nạp tiền", hộp thoại nhập VND, hiện ước tính USD kèm tỷ giá, bấm tiếp tục thì chuyển sang trang VNPay sandbox.
- Trang kết quả `/wallet/payment-result` đọc trạng thái từ API (poll ngắn đến khi IPN xử lý), không tin tham số URL.
- Lịch sử thanh toán, màn hình staff thấy yêu cầu và intent lỗi/treo.
- Terminal: phiếu lệnh theo tài khoản đang chọn, thanh DEMO chỉ hiện với tài khoản demo.

## Giai đoạn
| # | Việc | Người làm | Cổng nghiệm thu |
|---|---|---|---|
| 0 | Viết contract (endpoint, schema, lỗi), migration, README thanh toán, mẫu `.env.example` chỉ có tên biến | Người nghiệm thu | Contract test đạt |
| 1 | Module `services/api/payments/` (ký, IPN, idempotent), cổng VNPay giả để test | T1 | Test dưới đây đạt |
| 2 | Web: ví live, hộp nạp tiền, trang kết quả, lịch sử | T3 | Playwright với cổng giả, ảnh 1920 và 390 |
| 3 | Đối soát: job so intent với sổ cái (và API tra cứu giao dịch của VNPay sandbox khi có khoá), báo cáo lệch | T1 | Test lệch nhân tạo bị phát hiện |
| 4 | Thử thật với sandbox VNPay bằng khoá của người dùng | Người dùng đặt khoá, mình chạy | Một giao dịch thử khớp sổ |
| 5 | Rà soát bảo mật độc lập (khoá, replay, race, log) | Agent khác | Báo cáo không còn lỗi nặng |

## Kiểm thử bắt buộc (giai đoạn 1)
- Chữ ký: vector cố định tự dựng, đối chiếu thêm bằng một cài đặt độc lập (thư viện npm `vnpay` hoặc Python `hmac` viết riêng) trên cùng chuỗi tham số, giống cách T6 kiểm chỉ báo.
- IPN: đúng chữ ký thì cộng đúng một lần; gửi trùng 2 lần và 2 yêu cầu song song vẫn một bút toán; sai chữ ký, sai số tiền, `txn_ref` lạ, intent hết hạn hoặc đã huỷ: không cộng và trả mã đúng.
- Sổ cái: mọi giao dịch cân bằng (`v_unbalanced_transactions` rỗng), số dư khách tăng đúng `amount_usd` đã chụp tỷ giá, tài khoản demo bị từ chối (`account_not_live`).
- Quyền: khách không xem/đụng intent người khác; nhân viên theo ma trận quyền.
- Cố ý phá: sửa tay chữ ký, đổi số tiền sau khi ký, replay IPN cũ.

## Xác minh đầu cuối
1. `pytest` các test mới và toàn bộ test hiện có (contract, funding, demo_fund) vẫn đạt.
2. Dựng stack Docker, đăng nhập client, tạo tài khoản live, tạo intent, dùng script cổng giả gửi IPN ký đúng, kiểm số dư và sổ cái tính tay.
3. Playwright: luồng ví live đến khi thấy số dư mới; ảnh chụp.
4. Giai đoạn 4: một giao dịch sandbox thật (người dùng cung cấp khoá qua biến môi trường).

## Chưa kiểm / rủi ro
- Chưa đọc tài liệu chính thức của VNPay (tìm web chỉ ra thư viện và hướng dẫn cộng đồng): quy tắc ký, tên tham số, mã phản hồi IPN, thông số sandbox phải đối chiếu với `sandbox.vnpayment.vn/apis` khi viết giai đoạn 1.
- IPN cần URL công khai: máy cục bộ nhận được qua tunnel (ví dụ cloudflared) hoặc phải dùng cổng giả khi thử. Khi dùng tunnel, URL đó là dữ liệu của người dùng, cần họ đồng ý.
- Tiền thật: nằm ngoài phạm vi, cần pháp lý riêng.
- Ngưỡng bốn mắt 10.000 USD và việc "support chỉ thấy khách được phân công" vẫn chờ người dùng xác nhận.
- Tỷ giá cố định chỉ phù hợp demo.
