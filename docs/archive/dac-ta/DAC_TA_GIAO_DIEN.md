# Đặc tả giao diện mới (web-v2): xây cụ thể những gì

Cập nhật 21/12/2026. Dựng MỚI trong thư mục web-v2/, không dựa vào web/ cũ (giữ nguyên để so sánh, thay sau khi web-v2 đạt). Bố cục tham khảo: ảnh B2CORE (thanh bên trái, số dư lớn, biểu đồ vòng, thẻ thị trường), trang Thị trường OKX, bảng giá DNSE. Chỉ lấy ý tưởng, không sao chép thương hiệu. Màu: trắng và đỏ đô (contracts/design-tokens.json), thêm chế độ tối.

Bám mô tả công việc (mục Frontend): Next.js/TypeScript, Lightweight Charts, ECharts, chỉ báo kỹ thuật, lịch sử biến động, responsive desktop/tablet/mobile.

## 1. Công nghệ

Next.js 15 (App Router) + TypeScript strict, Tailwind v4, Radix/shadcn, TanStack Query, openapi-typescript + openapi-fetch (kiểu sinh từ contracts/openapi.yaml), Lightweight Charts 5 (biểu đồ giá), ECharts (dashboard: vòng cơ cấu, đường vốn, cột nạp/rút), WebSocket tới gateway Go, vitest, Playwright, Lighthouse. Tiếng Việt, định dạng vi-VN.

## 2. Khung chung

- Thanh bên trái (desktop), thanh dưới (mobile), tên và mục theo vai trò (docs/MA_TRAN_QUYEN.md).
- Header: chọn tài khoản giao dịch, chuyển sáng/tối, thông báo, **chấm trạng thái nguồn giá** (xanh cập nhật, vàng chậm, đỏ mất kết nối) và huy hiệu nguồn giá ("Mô phỏng" hay "OKX") trên mọi giá.
- Mọi màn hình có đủ 4 trạng thái: đang tải, rỗng, lỗi, thiếu quyền (mã forbidden_role, forbidden_scope). Lỗi Problem hiện lời giải thích thân thiện.
- Mobile trước: 360, 390, 768, 1280. Không cuộn ngang, vùng bấm tối thiểu 44 px, bảng thành thẻ trên điện thoại.
- Trợ năng: tương phản AA ở cả sáng và tối, điều hướng bàn phím, nhãn cho biểu đồ.

## 3. Cổng khách hàng

| # | Màn | Nội dung cụ thể | Dữ liệu (API) |
|---|---|---|---|
| 1 | Tổng quan | Số dư lớn kèm nút Nạp, Rút, Đặt lệnh. Biểu đồ vòng cơ cấu (ký quỹ đã dùng, ký quỹ khả dụng, lãi lỗ chưa chốt). Biểu đồ đường vốn theo thời gian (từ dòng sao kê, số dư luỹ kế). **Thanh mức ký quỹ** xanh, vàng, đỏ theo margin_call_level và stop_out_level. Hàng thẻ thị trường có đường mini. Vị thế mở rút gọn. Yêu cầu đang chờ | /ledger/balance, /ledger/entries, /positions, /funding-requests, /candles |
| 2 | Thị trường | Tab: Yêu thích, Tất cả, Kim loại, Năng lượng, Nông sản, Crypto. Chip lọc: Top tăng, Top giảm. Bảng: sao yêu thích, tên và mã, giá, thay đổi %, đường mini 24h, thanh phạm vi 24h, huy hiệu nguồn giá, nút Chi tiết và Giao dịch. Cập nhật qua WebSocket, báo dữ liệu cũ | /instruments, /candles, WebSocket |
| 3 | Chi tiết hợp đồng | Biểu đồ nến nhiều ngăn (Lightweight Charts): giá cùng EMA 20 và 50 và Bollinger, Volume, **RSI 14**, **MACD 12-26-9**; 6 khung 1m đến 1d; bật/tắt chỉ báo; kéo lùi tải thêm nến; đường entry, SL, TP của vị thế mở. Tab Thông số: bước giá, hệ số hợp đồng, ký quỹ, phí, giờ giao dịch, ngày đáo hạn, nguồn giá. Panel đặt lệnh: mua/bán, loại lệnh, khối lượng theo qty_step, SL/TP, xem trước ký quỹ và giá cháy ước tính, cảnh báo giá cũ. Điện thoại: panel đặt lệnh là ngăn kéo | /instruments, /candles, /orders, WebSocket |
| 4 | Giao dịch | Vị thế mở (mark price, P&L trực tiếp, đóng, sửa SL/TP), lệnh chờ, lịch sử lệnh, vị thế đã đóng kèm lý do (manual, sl, tp, stop_out) | /positions, /orders |
| 5 | Ví | Số dư, sao kê phân trang, mỗi dòng bấm truy vết tới yêu cầu hoặc lệnh, form nạp/rút | /ledger/*, /funding-requests |
| 6 | Yêu cầu | Danh sách yêu cầu nạp/rút, trạng thái, lý do từ chối, người xử lý, thời gian, liên kết bút toán, dòng thời gian trạng thái | /funding-requests |
| 7 | Tín hiệu | Danh sách tín hiệu của bot, trạng thái (open, tp, sl, expired), kết quả. Nút "Đặt lệnh mô phỏng từ tín hiệu" điền sẵn entry, sl, tp (không tự đặt). Thống kê có nhãn "giả thuyết đang theo dõi, không phải khuyến nghị" | /signals, /orders |
| 8 | Tài khoản | Hồ sơ, bảo mật (đổi mật khẩu), giao diện sáng/tối, đăng xuất | /me |

## 4. Khu nhân viên (đợt sau)

| # | Màn | Nội dung cụ thể |
|---|---|---|
| 9 | Tổng quan nhân viên | Thẻ chỉ số (khách, yêu cầu chờ). Biểu đồ ECharts nạp/rút 30 ngày |
| 10 | Hàng đợi vận hành | Bảng yêu cầu nạp/rút, lọc trạng thái và loại, ngăn chi tiết (khách, số dư, mở hồ sơ), duyệt hoặc từ chối có lý do và xác nhận, không tự duyệt, dòng thời gian xử lý |
| 11 | Khách hàng và hồ sơ | Danh sách, tìm kiếm, lọc KYC và IB. Hồ sơ: thông tin, IB phụ trách, tài khoản, yêu cầu, tóm tắt nạp/rút. Tạo khách |
| 12 | Cây IB và báo cáo | Cây tương tác, chọn nhánh thì hiện khách theo nhánh và hoa hồng. Báo cáo nạp/rút theo kỳ (ECharts cột), bấm cột để drill-down ra danh sách yêu cầu, xuất CSV |
| 13 | Lệnh và vị thế | Chỉ phần API cho phép trong phạm vi quyền |

## 5. Biểu đồ và chỉ báo

- Hàm chỉ báo viết bằng TypeScript thuần (EMA, Bollinger, RSI theo Wilder, MACD, Volume), có test đối chiếu giá trị tính tay. Không lấy từ thư viện ngoài để còn kiểm chứng được.
- Lightweight Charts: các ngăn (pane) dùng chung trục thời gian, con trỏ đồng bộ, tuỳ chỉnh màu theo tokens, hỗ trợ cử chỉ chạm.
- ECharts: nạp theo yêu cầu (dynamic import, tree-shaking) để không kéo điểm hiệu năng xuống; màu lấy từ tokens; có chế độ tối.
- Nguồn dữ liệu: nến từ /candles, tick trực tiếp từ gateway. Nhãn nguồn rõ: giá giả lập hay OKX.

## 6. Kiểm chứng

- Test đơn vị: chỉ báo, định dạng số, xem trước ký quỹ, gộp nến trực tiếp, bản đồ quyền.
- Playwright theo 4 mốc (360, 390, 768, 1280), sáng và tối: không cuộn ngang, vùng bấm 44 px, ảnh chụp từng màn.
- Một luồng thật qua backend (không mock): khách đặt lệnh từ trang chi tiết, thấy vị thế và P&L; nhân viên duyệt yêu cầu, khách thấy số dư đổi.
- Lighthouse mobile cho /login, /dashboard, /markets, chi tiết hợp đồng (mục tiêu hiệu năng 85, trợ năng 90, báo cả khi không đạt).

## 7. Các đợt làm

1. Đợt 1: nền (khung, hệ thống thiết kế sáng/tối, xác thực, bản đồ quyền, client API, dữ liệu giả), thư viện biểu đồ và chỉ báo, màn 1 đến 3.
2. Đợt 2: màn 4 đến 8.
3. Đợt 3: màn 9 đến 13 (khu nhân viên) kèm ECharts báo cáo.
4. Đợt 4: Playwright đủ vai trò, Lighthouse, thay web/ cũ bằng web-v2/.
