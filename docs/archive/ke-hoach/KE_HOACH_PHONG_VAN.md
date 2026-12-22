# VieTrading: kế hoạch chuẩn bị phỏng vấn (Đông Đô Partners, Fullstack)

Lập ngày 22/12/2026. Đối chiếu code tại commit `ae6ec8a` (16:24). Agent vẫn đang sửa code, nên kiểm lại số dòng trước khi làm.

**Mức tin cậy của từng ý**
- **[Chạy]**: đã gọi API thật trên MySQL 8.0 (dự án dùng 8.4), bản sao code chụp trong ngày, trước commit `ae6ec8a`.
- **[Code]**: đọc trong code, chưa chạy.
- **[Ảnh]**: thấy trên màn hình của bạn, hoặc khi tôi bấm thử bản giả lập (mock).

## 0. Kết luận thẳng

Phần lõi tiền (sổ cái kép, chống trùng lệnh, phân quyền) đủ tốt để đem đi phỏng vấn. Thứ dễ làm bạn mất điểm là: giá và biểu đồ sai khi demo, chữ trên giao diện nói khác hành vi thật, và vài quy tắc nghiệp vụ mà người làm môi giới sẽ hỏi ngay.

## 1. Chặn demo: làm xong mới được đi

| # | Việc | Bằng chứng | Đạt khi |
|---|---|---|---|
| 1 | Build lại stack để hết hai nguồn giá đè nhau | [Ảnh] XAU-USD vừa 2.000 vừa 3.604. Compose bật cả `scenario` lẫn `okx_basis`. Đã bỏ `scenario` trong `ae6ec8a`, **chưa chạy kiểm** | Mở XAU-USD 5 phút: giá không nhảy giữa 2 vùng, biểu đồ không có cột dựng đứng, tên hết chữ "mô phỏng" |
| 2 | Đóng lệnh mở từ giá 2.000, đặt lại tài khoản demo | Hệ quả của #1 | Không còn lãi lỗ bất thường |
| 3 | Không demo trên `XAU-USD-26Z` sát ngày 31/12/2026 | [Code] `trading/service.py` `_inactive_reason` chỉ chặn SAU ngày đáo hạn, không tự đóng vị thế | Demo bằng XAU-USD hoặc 27M |
| 4 | Sửa chữ trang đăng ký | [Chạy] tài khoản mới là **Live**; `register/page.tsx:37` vẫn ghi "nhận ngay tài khoản demo" | Chữ khớp hành vi (cả dòng 62 và `auth-shell.tsx:9`) |
| 5 | Ví demo: bỏ form "nạp/rút tiền ảo" | [Chạy] bấm là 403 `account_not_live`; `wallet/page.tsx:53,65` | Tài khoản demo chỉ còn "Nhận tiền ảo" |
| 6 | Quản lý dùng điện thoại mất 4 mục menu | [Ảnh + Code] `app-shell.tsx:69` `slice(0, 5)` | Có nút "Thêm" tới đủ mọi trang |
| 7 | Trang "Rủi ro" và "Kiểm toán" còn trống | [Code] trang giữ chỗ; `audit_log` thì đã ghi | Làm xong, hoặc ẩn khỏi menu |
| 8 | Câu "bốn mắt trên 10.000 USD" | [Chạy] quản lý duyệt một mình 50.000 được. Backend không có bậc ngưỡng nào | Làm thật (mục 2.2) hoặc xoá câu |

## 2. Nghiệp vụ: người phỏng vấn sẽ xoáy

### 2.1 KYC trước khi nạp tiền (làm đầu tiên)
[Chạy] Khách vừa đăng ký, `kyc_status = none`, vẫn tạo yêu cầu nạp 50.000 (201) và được duyệt (200).
**Đạt khi:** chưa duyệt KYC thì nạp (cả VNPay) và rút trả lỗi rõ ràng; nhân viên duyệt/từ chối KYC có lý do; có ghi nhật ký; có test.

### 2.2 Duyệt hai người cho khoản lớn
**Đạt khi:** khoản trên ngưỡng cần 2 người khác nhau, không ai là người tạo; bấm đồng thời chỉ sinh 1 bút toán; có test.

### 2.3 Nhân viên đặt lệnh trên tài khoản khách
[Chạy] admin và manager đặt lệnh trên tài khoản Live của khách: 201. Nhật ký có ghi người làm. Đây là chủ ý trong code (`service.py:136`), nhưng là câu hỏi nhạy cảm nhất với sàn môi giới.
**Đề xuất:** chỉ cho đóng vị thế khi xử lý rủi ro, bắt nhập lý do, khách thấy được. Hoặc bỏ hẳn.

### 2.4 IB đặt mật khẩu cho khách
[Chạy] IB tạo khách với mật khẩu IB chọn, rồi đăng nhập **thành công** bằng tài khoản đó. IB có thể thao tác như chính khách.
**Đạt khi:** IB chỉ gửi lời mời, khách tự đặt mật khẩu; liên kết dùng một lần, có hạn.

### 2.5 Hoa hồng IB
[Code] có ghi `commissions`, không thấy chỗ nào chi trả (không có `UPDATE commissions`).
**Đạt khi:** duyệt hoa hồng sinh bút toán vào ví IB, chạy lại không chi hai lần.

### 2.6 Giờ giao dịch, đáo hạn, ký quỹ
- [Chạy] hợp đồng không có phiên nào vẫn khớp lệnh (201). Chưa có kiểm giờ giao dịch.
- [Code] không chặn mở mới gần đáo hạn, không tự đóng khi đáo hạn.
- [Code] ký quỹ 2 mức: cảnh báo 100%, stop-out 50%. Theo một bài báo (congthuong.vn, đã cũ hơn 3 năm) MXV dùng 100/70/40, có bậc huỷ lệnh chờ. **Kiểm quy định hiện hành trước khi nói con số này.**

## 3. Bảo mật và toàn vẹn tiền

**Điểm mạnh, nên chủ động kể**
- [Chạy] Hai người duyệt cùng một lệnh rút đồng thời: một 200, một 409, đúng 1 bút toán.
- [Chạy] Tổng sổ cái bằng 0.
- [Chạy] IB xem khách ngoài nhánh: 404. Khách xem sổ cái người khác: 403.
- [Chạy] Rút quá số khả dụng: 422.
- [Code] Argon2id; xoay refresh token, phát hiện dùng lại; khoá 15 phút sau 5 lần sai; vai trò đọc từ DB mỗi request; `Idempotency-Key`; VNPay kiểm chữ ký, số tiền, gọi lặp.

**Điểm yếu:** mục 2.1, 2.3, 2.4.

**Lỗi phụ [Chạy]:** database mới chưa seed thì lệnh đầu tiên treo khoảng 50 giây rồi 503. `_platform_accounts` (`service.py:81`) tạo tài khoản sàn bằng kết nối thứ hai, bị chính giao dịch đang đặt lệnh khoá. Sau seed không gặp. Sửa: tạo trong migration.

## 4. Dễ dùng

| Vấn đề | Đạt khi |
|---|---|
| [Ảnh] Khối lượng hiện 8 số lẻ (1,70000000) | Theo `qty_step` của hợp đồng |
| [Ảnh] Điện thoại: nhãn "Stop-out 50%" và "Margin call 100%" đè nhau | Đọc được ở rộng 390px |
| [Ảnh, mock] Màn 1366px: thanh thông tin hợp đồng bị cắt chữ | Không còn dấu "…" ở giá |
| [Ảnh] Màn giao dịch nhiều chữ dưới 12px, nút dưới 32px | Nút chính trên điện thoại từ 40px |
| [Ảnh] Trang Thị trường trên điện thoại dài khoảng 7.300px | Có nhóm thu gọn hoặc tải dần |
| [Ảnh] Trang 404 tiếng Anh mặc định | Tiếng Việt, có nút về trang chính |

Đã ổn: không cuộn ngang; đặt lại demo, duyệt, từ chối đều hỏi xác nhận; khách vào trang nhân viên bị chuyển ra kèm giải thích.

Cách tự thử (15 phút, làm bằng điện thoại thật): đăng ký mới, mở demo, đặt lệnh, đóng lệnh, chuyển Live, nạp, rút, đăng nhập quản lý, duyệt. Chỗ nào bạn phải dừng lại nghĩ là chỗ cần sửa.

## 5. Kiểm thử: nói đúng con số

- Trên bản sao trước `ae6ec8a` (bỏ 2 file test database): 433 đạt, 1 hỏng, 1 bỏ qua, 25 lỗi. Ít nhất một phần là do bản chụp giữa lúc đang đổi nguồn vàng (test chờ 2 hợp đồng, seed trả 3; test hiện tại đã chờ 3), phần khác do máy tôi không có Docker.
- **Chưa chạy lại trên code hiện tại.** Chạy trọn bộ trước khi phỏng vấn và chỉ nói con số bạn thấy.
- Trước đó ghi nhận 13 test Playwright hỏng sẵn. Sửa hoặc giải thích được.
- Chưa có đo tải. Đừng nói "chịu được N người dùng".

## 6. Câu hỏi dễ gặp và cách trả lời

| Câu hỏi | Ý trả lời (chỉ nói khi bạn tự giải thích được) |
|---|---|
| Sàn này khớp lệnh thật không? | Không. Mô phỏng, không nối MXV hay sàn nước ngoài. |
| Giá lấy đâu? | Crypto từ OKX. Vàng kỳ hạn = giá OKX XAU-USDT-SWAP × (1 + 4%/năm × số ngày còn lại/365), là giá **tính**, không phải giá CME. FX là mô phỏng. |
| Sao dùng sổ cái kép? | Số dư là tổng bút toán, không sửa trực tiếp, truy vết được, tổng luôn bằng 0. |
| Bấm nạp hai lần thì sao? | `Idempotency-Key` và khoá duy nhất trên bút toán. |
| Hai người cùng duyệt? | Một được 200, một 409, sổ cái chỉ có một bút toán. |
| Vì sao Go cho gateway? | Nhiều kết nối đồng thời, tách khỏi API nghiệp vụ, nối qua Redis. |
| Mất nguồn giá thì sao? | Đọc lại cơ chế "stale" trước. API có đường lấy giá đóng nến gần nhất: **phải kiểm xem có khớp lệnh theo giá cũ không**. |
| Cây IB nhiều cấp lưu thế nào? | Closure table: truy cả nhánh bằng một phép nối; đổi lại chuyển nhánh tốn hơn. |
| Phần khó nhất? | Kể chính sự cố hai nguồn giá: triệu chứng, nguyên nhân, cách sửa, và bài học (cần test chặn hai nguồn phát cùng một mã). |
| Bạn tự viết hay dùng AI? | Nói thật: có dùng AI agent để viết nhiều phần; bạn quyết định, kiểm tra, sửa. Sau đó chứng minh bằng việc giải thích được code. |
| Còn thiếu gì? | KYC, giờ giao dịch, chi hoa hồng (nếu lúc đó chưa làm). Nói trước khi họ tìm ra. |

**Rủi ro lớn nhất không nằm ở code:** không giải thích được code của chính mình. Tự vẽ ra giấy 4 luồng và chỉ được file tương ứng: đăng nhập và refresh; đặt lệnh đến bút toán; nạp VNPay; giá từ OKX đến màn hình.

## 7. Kịch bản demo 7 phút

1. Khách đăng ký, mở demo, nhận tiền ảo (1 phút).
2. Đặt lệnh vàng có cắt lỗ, xem lãi lỗ chạy, đóng lệnh (2 phút).
3. Nạp Live qua VNPay sandbox (1 phút).
4. Quản lý duyệt một lệnh rút, thử tự duyệt để thấy bị chặn (1 phút).
5. IB xem cây và khách trong nhánh (1 phút).
6. Nói phần còn thiếu và kế hoạch (1 phút).

Tập trọn 2 lần trên máy sẽ dùng. Quay sẵn video dự phòng. Kịch bản ép giá để diễn margin call đã mất khi bỏ `scenario`: hoặc bỏ cảnh đó, hoặc làm nút ép giá riêng cho một mã demo mà nguồn giá thật không phát.

## 8. Thứ tự làm

1. Mục 1 (khoảng 1 buổi).
2. KYC (2.1), mật khẩu IB (2.4).
3. Duyệt hai người (2.2), quyền đặt lệnh của nhân viên (2.3).
4. Mục 4, ba dòng đầu.
5. Hoa hồng, giờ giao dịch và đáo hạn.
6. Chạy trọn test, tập demo.

Nếu thiếu thời gian: làm 1, 2 rồi tập trả lời. Đừng thêm tính năng mới sát ngày đi.

## Chưa kiểm
Giao diện thật sau khi build lại; trang tài khoản mới agent đang làm; VNPay và Google đăng nhập chạy thật; đo tải; triển khai lên máy chủ; quy trình nội bộ của Đông Đô (không tìm thấy thông tin).
