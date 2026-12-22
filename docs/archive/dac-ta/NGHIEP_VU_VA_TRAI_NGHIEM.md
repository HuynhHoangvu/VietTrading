# Nghiệp vụ, đồng bộ và trải nghiệm (nguyên tắc dẫn đường)

Tài liệu này đứng trên danh sách tính năng. Mọi gói việc phải đối chiếu với nó. Cập nhật 21/12/2026.

## 1. Nguyên tắc

1. **Một sự thật duy nhất.** Số dư, ký quỹ, vị thế, hoa hồng chỉ có một nguồn (sổ kép và bảng lệnh/vị thế trong MySQL). Mọi màn hình chỉ đọc, không tự tính lại khác nơi khác.
2. **Mọi hành động có hệ quả nhìn thấy ở vai trò khác.** Khách nạp tiền thì nhân viên thấy yêu cầu; nhân viên duyệt thì khách thấy số dư và trạng thái; rủi ro thấy tài khoản đổi mức ký quỹ.
3. **Trạng thái rõ ràng, chuyển trạng thái có luật.** Không có trạng thái "lơ lửng". Mỗi chuyển trạng thái ghi người làm, lúc nào, vì sao (nhật ký kiểm toán).
4. **Quản lý là một phần của sản phẩm, không phải thêm vào sau.** Phân quyền, duyệt, đối soát, nhật ký, báo cáo cùng cấp độ với đặt lệnh.
5. **Mỗi màn hình trả lời ba câu:** đang ở đâu, việc gì cần làm tiếp, vì sao ra kết quả này (kể cả khi bị từ chối hay dữ liệu cũ).
6. **Trung thực về dữ liệu.** Giá từ OKX/MEXC hoặc giả lập, ghi rõ trên giao diện. Mọi thứ là mô phỏng.

## 2. Vai trò và việc chính

| Vai trò | Việc hằng ngày | Cần thấy ngay khi mở |
|---|---|---|
| Khách | Xem giá, đặt lệnh, theo dõi vị thế, nạp/rút | Equity, ký quỹ khả dụng, mức ký quỹ, vị thế mở, yêu cầu đang chờ |
| Nhân viên / IB | Chăm sóc khách được giao, xử lý yêu cầu | Hàng đợi việc hôm nay, khách cần chú ý, phạm vi dữ liệu của mình |
| Rủi ro / vận hành | Duyệt nạp/rút, theo dõi ký quỹ, nguồn giá, đối soát | Tài khoản gần ngưỡng, yêu cầu chờ duyệt, trạng thái nguồn giá |
| Quản lý / admin | Phân quyền, cây IB, báo cáo, kiểm toán | Khối lượng công việc tồn, hoa hồng, nhật ký thay đổi |

## 3. Máy trạng thái (nguồn: libs/finance, schema)

- **Yêu cầu nạp/rút:** pending → approved | rejected | cancelled; approved → completed | cancelled. Người duyệt khác người tạo. Duyệt ghi bút toán trong cùng giao dịch DB.
- **Tài khoản giao dịch:** active → margin_call (mức ký quỹ < 100%) → stop_out (< 50%) → đóng vị thế theo thứ tự lỗ lớn nhất. suspended / closed do quản trị.
- **Lệnh:** pending → filled | rejected | cancelled. Từ chối ghi lý do (insufficient_margin, invalid_qty, price_unavailable...).
- **Vị thế:** open → closed (thủ công, SL, TP, stop_out). Đóng ghi trade, kết toán sổ cái, hoa hồng IB.

## 4. Luồng xuyên vai trò (kịch bản nghiệm thu)

1. Khách tạo yêu cầu nạp. Nhân viên/rủi ro thấy trong hàng đợi.
2. Người duyệt (khác khách) duyệt. Hệ thống ghi sổ kép. Khách thấy số dư mới và trạng thái.
3. Khách đặt lệnh. Ký quỹ khả dụng giảm. Rủi ro thấy tài khoản và vị thế.
4. Giá chạy ngược (kịch bản cố định). Thanh mức ký quỹ đổi màu, margin_call, rồi stop_out. Cả ba bên thấy cùng một trạng thái.
5. Hoa hồng IB được ghi khi đóng vị thế. IB và quản lý thấy.
6. Quản lý mở nhật ký kiểm toán và truy được toàn bộ chuỗi trên.

Mỗi bước kiểm bằng cả giao diện và truy vấn DB. Sổ cái luôn cân.

## 5. Chuẩn trải nghiệm

- Có thể truy vết: số dư → sao kê → lệnh → giá khớp.
- Trạng thái nguồn giá hiện rõ (cập nhật / chậm / mất kết nối). Giá cũ thì không cho đặt lệnh thị trường và nói lý do.
- Thao tác nguy hiểm (duyệt, đóng vị thế, từ chối) có xác nhận, tránh bấm đúp, báo lỗi bằng lời dễ hiểu.
- Hàng đợi việc cho nhân viên: cái gì cần xử lý trước, vì sao.
- Mobile trước: 360/390/768/1280, vùng bấm tối thiểu 44 px.
- Bảng giá chuyên nghiệp, dễ quét (xem docs/KE_HOACH_TRIEN_KHAI.md mục 8).

## 6. Quản lý và kiểm soát

- Phân quyền theo vai trò và theo cây IB (API là lớp thật, giao diện chỉ ẩn cho gọn).
- Nhật ký kiểm toán chỉ thêm, không sửa, có người xem được.
- Bốn mắt cho khoản lớn (đề nghị, ngưỡng cấu hình).
- Đối soát: kiểm sổ cái cân, số dư khớp tổng bút toán, báo lệch.
- Báo cáo: khối lượng, hoa hồng, yêu cầu tồn, tài khoản rủi ro.

## 7. Cách dùng tài liệu này

Mỗi gói việc nêu: vai trò nào hưởng lợi, hệ quả ở vai trò khác là gì, trạng thái nào thêm hoặc đổi, kiểm bằng kịch bản nào ở mục 4. Gói nào không trả lời được thì chưa phải làm.
