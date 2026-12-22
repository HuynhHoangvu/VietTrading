# Nghiệp vụ hậu trường như sàn thật (22/12/2026, HEAD ad3c1ea)

Mục tiêu: logic quản lý đúng và kiểm chứng được. Chưa deploy. Không cần khớp lệnh (order matching): giá lấy từ OKX, hệ thống đóng vai nhà môi giới.

Làm lần lượt từng mục. Mỗi mục: viết test lỗi trước, sửa, test đạt, ghi kết quả vào file này. Trạng thái "đã thấy" nghĩa là tìm trong code hôm nay; "chạy thử trước đây" là kết quả trên bản code cũ hơn, phải tái hiện lại.

## P0 — tiền và quyền
| # | Việc | Hiện trạng | Đạt khi |
|---|---|---|---|
| 1 | KYC chặn nạp/rút/đặt lệnh tài khoản live; có luồng nộp, duyệt, từ chối, ghi audit | Đã thấy: `kyc_status` chỉ được đọc để hiển thị. Chạy thử trước đây: khách chưa KYC vẫn nạp được | Khách chưa duyệt bị 403 ở cả 3 thao tác |
| 2 | Hai người duyệt (maker-checker) cho yêu cầu trên ngưỡng; người tạo không được tự duyệt | Đính chính (eb126e4): đã có ngưỡng `FOUR_EYES_USD`, khoản lớn chỉ manager/admin duyệt, nhưng vẫn chỉ MỘT người duyệt | Cần hai người khác nhau; chỉ ghi sổ sau người thứ hai |
| 3 | Nhân viên đặt lệnh thay khách: mặc định tắt, hoặc cần quyền riêng + lý do + khách nhìn thấy | Đã thấy: `trading/service.py authorize` cho admin/manager ghi lệnh trên mọi tài khoản | Không có quyền thì 403; có quyền thì audit đủ lý do |
| 4 | Đáo hạn hợp đồng: ngừng mở lệnh, tất toán vị thế, ghi sổ | Chưa kiểm. XAU-USD-26Z đáo hạn 31/12/2026 | Test với ngày giả: vị thế được đóng đúng giá tất toán, không mở mới được |

## P1 — kiểm soát rủi ro và vận hành
| # | Việc | Hiện trạng | Đạt khi |
|---|---|---|---|
| 5 | Chặn trước lệnh: giờ giao dịch, giá cũ, giới hạn khối lượng/vị thế mỗi khách | Chạy thử trước đây: mã không có phiên vẫn đặt được | Mỗi điều kiện có mã lỗi và test |
| 6 | Margin call / stop-out chạy liên tục, có thông báo | Đã thấy có hàm trong `trading/service.py`; chưa kiểm ai gọi và gọi bao lâu một lần | Giá giả giảm thì tự đóng, không đóng hai lần |
| 7 | Đối soát hằng ngày: tổng sổ cái = 0, số dư khớp sổ, thanh toán khớp yêu cầu nạp | Chưa thấy | Có báo cáo, lệch thì cảnh báo |
| 8 | Hoa hồng IB: chốt kỳ, duyệt, chi trả vào sổ cái | Đã thấy: có ghi nhận hoa hồng khi khớp; chưa thấy chi trả | Chi một lần duy nhất mỗi kỳ, sổ cân |
| 9 | Trang Rủi ro và Kiểm toán cho nhân viên dùng dữ liệu thật | Trước đây là trang giữ chỗ, kiểm lại | Lọc được, xem được theo quyền |
| 10 | DB mới: tài khoản sàn (`_platform_accounts`) phải được tạo sẵn | Chạy thử trước đây: lệnh đầu tiên tự khoá ~50 giây rồi 503 | DB trống, lệnh đầu chạy ngay |

Chi tiết hơn: `docs/KE_HOACH_PHONG_VAN.md`.
