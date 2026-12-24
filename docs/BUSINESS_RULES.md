# Quy tắc nghiệp vụ

Mục "Đã áp dụng" có trong code và test. Mục "Chưa làm" là quy tắc đã chốt hướng nhưng chưa có code, hoặc đã có một phần.
Dữ liệu và tiền trong hệ thống là mô phỏng.

## Đã áp dụng
- Số dư là SUM(bút toán sổ cái), không sửa trực tiếp. Sổ cái và audit chỉ thêm, trigger chặn sửa/xoá. Không có số dư thứ hai (hoa hồng tham chiếu bút toán, không giữ số dư riêng).
- Tiền DECIMAL, không dùng số thực.
- Quyền kiểm ở backend theo vai trò và phạm vi dữ liệu; giao diện chỉ ẩn/hiện theo `MA_TRAN_QUYEN.md`.
- Tách trách nhiệm theo NGƯỜI, không theo vai trò (kể cả Super Admin và người giữ nhiều vai trò): người tạo yêu cầu không tự duyệt. Áp dụng cho nạp/rút từ ngưỡng bốn mắt (mặc định 10.000 USD, số tạm), kỳ chi trả, kích hoạt plan hoa hồng, đổi thông số sản phẩm, đổi cây IB, điều chỉnh số dư. API trả 403 `self_approval_forbidden`.

### Hoa hồng (Pha 5)
- Hoa hồng IB theo plan có phiên bản. Plan đã kích hoạt không sửa (409 `plan_locked`), muốn đổi thì tạo phiên bản mới; kích hoạt cần người khác người tạo và tổng các cấp không vượt ngân sách mỗi lot. Ví dụ 5 USD/lot = 3,00 (cấp 1) + 1,50 (cấp 2), dư 0,50 về nền tảng.
- Dòng hoa hồng ghi plan, phiên bản, cấp giới thiệu, tài khoản. Trạng thái: pending, under_review, approved, accrued (hiển thị là "Available"), paid, rejected, reversed. Chỉ đảo (reverse) được dòng chưa vào kỳ chi trả.
- Hoa hồng không vượt phí thu; tài khoản demo không sinh hoa hồng; tính theo khối lượng, không theo lãi lỗ của khách.
- Khi IB chưa có plan thì dùng mô hình chênh lệch cũ (trần rebate mặc định 6 USD/lot, sửa được, có lịch sử).
- Kỳ chi trả: một người chốt, người khác duyệt mới ghi sổ vào ví IB.

### Đối tác và cây IB (Pha 4)
- Trader Referral (mã giới thiệu của khách, không quyền IB) khác IB (đối tác được duyệt, có plan).
- Trạng thái IB: pending, active, suspended, rejected, terminated. Suspended hoặc terminated: giữ khách đã giới thiệu, giữ nguyên hoa hồng đã phát sinh, ngừng phát sinh mới.
- Đổi cây IB đi qua yêu cầu, người khác duyệt, có ngày hiệu lực. Chặn vòng lặp, rebate con không vượt rebate cha. Có lịch sử quan hệ theo thời gian.

### CRM (Pha 3)
- Stage: new_lead, contacted, interested, registered, verified, funded, active, inactive. Tự tiến theo sự kiện thật (KYC, nạp đầu, lệnh live đầu), không tự kéo lùi. Nhân viên kéo thả đổi tay theo mọi hướng, việc đó được ghi và không bị tự đồng bộ ghi đè (`auto_stage`).
- Đổi người phụ trách khách ghi lịch sử phân công (assigned, transferred, unassigned).

### Sản phẩm và rủi ro (Pha 6)
- Thông số sửa được: margin_rate, maintenance_rate, min_qty, max_qty, qty_step, status (active hoặc halted). Không sửa contract_size, tick_size, không đặt delisted. Mỗi thay đổi có lý do, giá trị cũ và mới, người duyệt khác người tạo.
- Vị thế đang mở giữ ký quỹ đã cố định lúc mở; thông số mới chỉ áp cho lệnh sau.
- Giới hạn tổng lot đang mở theo phạm vi global, nhóm hàng, mã. Lệnh mới vượt giới hạn bị từ chối `risk_limit_exceeded`. Lệnh chờ khi khớp chưa kiểm lại.

### Tài chính (Pha 7)
- Điều chỉnh số dư chỉ qua bút toán `adjustment` cân bằng với tài khoản nền tảng, sau khi người thứ hai duyệt. Không làm số dư ví khách hoặc ví IB âm.
- Đối soát (chỉ đọc): bút toán lệch, nạp rút hoàn tất thiếu bút toán hoặc lệch số tiền, kỳ chi trả thiếu bút toán hoặc lệch, số dư âm, cộng đối soát đơn thanh toán cũ.

### Sự kiện nền (Pha 8)
- Việc nền đi qua outbox: sự kiện ghi cùng giao dịch DB với thay đổi nghiệp vụ. Worker xử lý idempotent (mỗi consumer chạy tối đa một lần thành công trên một sự kiện), lỗi thì thử lại sau 30 giây, gấp đôi mỗi lần, tối đa 1 giờ; hết 5 lượt thì `dead` để người có quyền xem và chạy lại.
- Mã tương quan (correlation ID) đi từ yêu cầu API vào sự kiện rồi vào `audit_log`.
- Hoa hồng mặc định tính ngay trong giao dịch đóng vị thế (`COMMISSION_MODE=inline`). Đặt `worker` để consumer `commission.accrue` tính; hai đường dùng cùng một hàm và cùng khoá UNIQUE nên không trả hai lần.

### Tuân thủ và hỗ trợ (Pha 9)
- Xác minh danh tính: khách gửi loại giấy tờ và tên tệp (không nhận tệp thật). Nhân viên duyệt, từ chối hoặc xin bổ sung; từ chối và xin bổ sung phải ghi lý do. Kết quả cập nhật trạng thái KYC của khách và đẩy stage CRM.
- Vụ việc tuân thủ: open, in_review, escalated, closed; đóng phải có kết luận. Kiểm toán viên chỉ đọc.
- Phiếu hỗ trợ: hạn trả lời đầu tiên theo mức ưu tiên (khẩn 1 giờ, cao 4 giờ, thường 24 giờ, thấp 72 giờ), báo "sắp trễ" khi còn dưới 25% thời gian. Ghi chú nội bộ khách không thấy và không tính là trả lời. Khách trả lời thì phiếu mở lại; phiếu đã đóng không trả lời được. Nhân viên chỉ thấy phiếu của khách trong phạm vi hoặc phiếu giao cho mình.

## Chưa làm
- Giới hạn độ sâu tối đa của cây IB.
- Điều kiện đủ để hưởng hoa hồng (khách mới đăng ký, ngưỡng tối thiểu theo chính sách), tiêu chí Under Review tự động.
- Ký quỹ, phí, P&L riêng cho từng nhóm hàng (vàng, dầu, cà phê, crypto): đang dùng công thức chung theo contract_size và tick_size, chưa đối chiếu từng nhóm.
- Consumer outbox cho KPI, thông báo, báo cáo (mới có hoa hồng và đồng bộ CRM). Đồng bộ CRM đang chạy cả bảng, chưa theo từng khách.
- Tải tệp giấy tờ thật và lưu trữ tệp.
- Chỉnh bài hướng dẫn trên giao diện (API có `PUT /v1/support/kb/{slug}`).
