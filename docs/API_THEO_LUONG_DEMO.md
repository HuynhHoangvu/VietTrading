# API theo luồng demo

Tệp này do `python scripts/gen_api_flow.py` sinh từ `contracts/openapi.yaml`, không sửa tay. Thứ tự các mục theo thứ tự cảnh trong video
([KICH_BAN_VIDEO.md](KICH_BAN_VIDEO.md)). Tiền tệ là chuỗi thập phân, mọi lệnh ghi cần `Idempotency-Key`, lỗi theo dạng Problem (RFC 9457).

Muốn xem dạng Swagger có nút thử: máy chủ cố ý tắt `/docs` (không lộ ra ngoài). Mở hợp đồng bằng Swagger UI cục bộ, ví dụ
`docker run --rm -p 8081:8080 -e SWAGGER_JSON=/s/openapi.yaml -v "%cd%/contracts:/s" swaggerapi/swagger-ui` rồi vào http://localhost:8081.

## 1. Đăng ký và đăng nhập

Khách mới có ngay tài khoản Live (0 USD). Phiên dùng JWT, đăng nhập Google qua OAuth.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `POST` | `/v1/auth/register` | Tạo tài khoản khách (vai trò client, kèm một tài khoản Live số dư 0). Trả luôn cặp token như đăng nhập |
| `GET` | `/v1/auth/providers` | Cách đăng nhập nào đang bật (giao diện dùng để hiện hoặc ẩn nút Google) |
| `POST` | `/v1/auth/login` | Đăng nhập |
| `POST` | `/v1/auth/google/start` | Bắt đầu đăng nhập Google (OAuth 2.0 mã uỷ quyền + PKCE). Trả địa chỉ để chuyển hướng trình duyệt |
| `POST` | `/v1/auth/google/exchange` | Đổi mã Google (từ trang callback) lấy cặp token. Tạo tài khoản khách mới nếu chưa có |
| `POST` | `/v1/auth/refresh` | Đổi refresh token lấy cặp token mới (refresh token dùng một lần, có thể thu hồi) |
| `POST` | `/v1/auth/logout` | Thu hồi phiên hiện tại |
| `GET` | `/v1/me` | Thông tin người dùng hiện tại |

## 2. Tổng quan tài khoản

Số dư, equity, ký quỹ đọc từ sổ cái bút toán kép.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `GET` | `/v1/ledger/balance` | Số dư và ký quỹ của tài khoản giao dịch |
| `GET` | `/v1/ledger/entries` | Sao kê sổ cái |

## 3. Thị trường

Danh sách hợp đồng, chỉ số Sợ hãi/Tham lam, sổ lệnh và lệnh khớp gần nhất.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `GET` | `/v1/instruments` | Danh mục hợp đồng kèm giá hiện tại |
| `GET` | `/v1/market/sentiment` | Chỉ số Sợ hãi và Tham lam của thị trường crypto (alternative.me), một giá trị cho cả thị trường |
| `GET` | `/v1/market/orderbook` | Sổ lệnh (cung cầu) của một hợp đồng. Hợp đồng OKX lấy từ sổ thật, hợp đồng mô phỏng sinh quanh giá kịch bản và có simulated=true |
| `GET` | `/v1/market/trades` | Lịch sử khớp gần nhất của một hợp đồng, mới nhất trước. Hợp đồng mô phỏng có simulated=true |

## 4. Biểu đồ và chỉ báo

Nến theo khung giờ; chỉ báo tính ở trình duyệt (đã đối chiếu độc lập), kịch bản phân tích ở máy chủ.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `GET` | `/v1/candles` | Nến đã đóng |
| `GET` | `/v1/analysis/scenario` | Kịch bản có điều kiện của engine cho một hợp đồng và khung thời gian. Chỉ dùng nến ĐÃ ĐÓNG. Chỉ được gọi khi người dùng mở chat phân tích, không chạy nền. Cùng dữ liệu trả cùng kết quả (input_hash) |
| `GET` | `/v1/signals` | Tín hiệu và kết quả theo dõi |

## 5. Đặt lệnh và vị thế

Lệnh có Idempotency-Key, khớp mô phỏng, ký quỹ và phí ghi sổ cái.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `GET` | `/v1/orders` | Danh sách lệnh |
| `POST` | `/v1/orders` | Đặt lệnh mô phỏng. Từ chối nếu không đủ ký quỹ khả dụng |
| `POST` | `/v1/orders/{id}/cancel` | Hủy lệnh chờ (limit hoặc stop chưa khớp). Lệnh đã khớp hoặc đã hủy trả 409 order_not_cancellable |
| `GET` | `/v1/positions` | Vị thế |
| `POST` | `/v1/positions/{id}/close` | Đóng vị thế thủ công tại giá thị trường |

## 6. Tài khoản demo (tiền ảo)

Mở demo sau khi có Live, nhận tiền ảo từ quỹ demo (tối đa 10.000 USD), đặt lại.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `POST` | `/v1/demo/open-account` | Mở tài khoản demo (tiền ảo) cho khách hàng đang có tài khoản Live. Mỗi khách một tài khoản demo USD, gọi lặp trả lại tài khoản đó. Nhân viên trả 403 forbidden_role |
| `POST` | `/v1/demo/fund-account` | Nhận tiền ảo từ quỹ demo. Tổng nhận tối đa 10.000 USD mỗi tài khoản, vượt trả 422 demo_fund_limit_reached |
| `GET` | `/v1/demo/fund-status` | Số tiền ảo đã nhận và phần còn lại |
| `POST` | `/v1/demo/reset-account` | Đặt lại tài khoản demo, xóa lệnh và vị thế, cho nhận lại tiền ảo từ đầu |

## 7. Nạp tiền Live (VNPay sandbox)

Tiền chỉ cộng khi IPN đã ký đúng; trang trả về không cộng tiền. Sandbox, không phải tiền thật.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `GET` | `/v1/payments/config` | Cấu hình nạp tiền qua cổng (tỷ giá, giới hạn, chế độ). Để giao diện hiện ước tính USD và nhãn sandbox |
| `POST` | `/v1/payments/vnpay/create` | Tạo đơn nạp tiền VNPay cho tài khoản LIVE của chính khách, trả đường dẫn thanh toán đã ký. Tài khoản demo trả 403 account_not_live; số tiền ngoài giới hạn trả 422 payment_amount_out_of_range |
| `GET` | `/v1/payments/vnpay/ipn` | IPN (server tới server) do VNPay gọi. Xác thực chữ ký HMAC-SHA512, kiểm số tiền, ghi sổ đúng một lần (idempotent). KHÔNG dùng bearer. Luôn trả HTTP 200 với RspCode/Message theo quy ước VNPay |
| `GET` | `/v1/payments/vnpay/return` | Trang trả về của trình duyệt sau khi thanh toán. Chỉ xác thực chữ ký và trả trạng thái đơn để hiển thị. KHÔNG BAO GIỜ cộng tiền |
| `GET` | `/v1/payments` | Lịch sử đơn nạp. Khách chỉ thấy của mình; nhân viên theo phạm vi quyền |
| `GET` | `/v1/payments/{id}` | Một đơn nạp (để trang kết quả hỏi lại tới khi IPN xử lý xong). Chỉ chủ đơn hoặc nhân viên có quyền |
| `GET` | `/v1/funding-requests` | Danh sách yêu cầu nạp/rút |
| `POST` | `/v1/funding-requests` | Tạo yêu cầu nạp hoặc rút |

## 8. Khu nhân viên

Duyệt nạp/rút (người duyệt khác người tạo), khách hàng, cây IB và hoa hồng, báo cáo.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `POST` | `/v1/funding-requests/{id}/decision` | Duyệt hoặc từ chối (manager, admin). Duyệt ghi bút toán kép trong cùng giao dịch |
| `GET` | `/v1/customers` | Danh sách khách hàng trong phạm vi quyền |
| `POST` | `/v1/customers` | Tạo khách hàng (admin, manager, ib) |
| `GET` | `/v1/customers/{id}` | Hồ sơ khách hàng: thông tin, IB phụ trách, tài khoản giao dịch, tóm tắt yêu cầu nạp/rút. Khách ngoài phạm vi quyền trả 404 (không lộ sự tồn tại) hoặc 403 forbidden_scope |
| `GET` | `/v1/ib/tree` | Cây IB của người gọi (chính mình và toàn bộ cấp dưới) |
| `GET` | `/v1/ib/commissions` | Hoa hồng của người gọi, lọc theo kỳ |
| `GET` | `/v1/reports/funding-summary` | Báo cáo nạp/rút theo kỳ, chỉ tính yêu cầu đã ghi sổ (status completed hoặc approved có ledger_transaction_id). Mỗi dòng truy được về GET /funding-requests với cùng bộ lọc (drill-down) |

## 9. Hệ thống

Kiểm tra sống.

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| `GET` | `/v1/health` | Kiểm tra sống |
