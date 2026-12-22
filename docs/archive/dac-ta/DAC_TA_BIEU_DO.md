# Đặc tả biểu đồ đầy đủ cho terminal

Cập nhật 21/12/2026. Tham chiếu cấu trúc thanh công cụ biểu đồ của OKX (đoạn HTML người dùng dán). Thiết kế và mã của Finalbottrade tự làm. Mở rộng docs/DAC_TA_TERMINAL_DEMO.md.

## 1. Những gì thấy trong biểu đồ tham chiếu

- Thanh trên: khung 1s 1m 5m 15m 1h 4h 1d; kiểu nến; Chỉ báo; Hiển thị; Nâng cao; công cụ thời gian (đi tới ngày); cài đặt; hoàn tác, làm lại; loại giá (giá gần nhất); chế độ xem Gốc, TradingView, Độ sâu, Vốn hóa; toàn màn hình.
- Thanh vẽ bên trái: con trỏ chữ thập, đường xu hướng, đường giá, kênh song song, Fibonacci hồi quy, mô hình XABCD, dự báo vị thế, đo lường, văn bản, chữ nhật, nam châm bắt điểm, ở lại chế độ vẽ, khóa, ẩn, xóa tất cả.
- Chú giải: ngày giờ, O H L C, thay đổi, biên độ; mỗi chỉ báo một dòng với giá trị tại con trỏ, nút ẩn/hiện, cài đặt, đóng.
- Ngăn: giá, khối lượng (theo hợp đồng và theo USDT), mỗi ngăn có nút lên/xuống, thu gọn, phóng to.
- Trục giá: nút % và L (logarit), tự động co giãn, nút về nến mới nhất.
- Chỉ báo thấy trên màn: EMA(20), EMA(30), "KHÁNG CỰ(10)" (đường hỗ trợ, đường kháng cự), Volume.
- CHƯA KIỂM: danh sách đầy đủ trong menu Chỉ báo của OKX (đoạn dán chỉ có nút bấm, không có nội dung menu). Cần người dùng gửi ảnh menu nếu muốn khớp từng mục.

## 2. Giới hạn kỹ thuật cần biết

- Lightweight Charts 5 không có sẵn công cụ vẽ hay thư viện chỉ báo. TradingView Charting Library có đủ nhưng cần giấy phép riêng. Vậy: chỉ báo tự tính (TypeScript cho hiển thị, Python cho engine), công cụ vẽ tự làm bằng primitive tùy biến của Lightweight Charts.
- Khung 1s cần dữ liệu từng giây. Hợp đồng Timeframe hiện chỉ có 1m đến 1d. Bỏ 1s ở đợt này.
- Tab TradingView và Vốn hóa thị trường: không làm. Tab Độ sâu (depth chart) làm được từ sổ lệnh.

## 3. Danh mục chỉ báo

Mỗi chỉ báo có trạng thái kiểm chứng. Chỉ chỉ báo ĐÃ ĐỐI CHIẾU mới được dùng trong quy tắc kịch bản. Chỉ báo chưa đối chiếu (chưa đủ 2 nguồn độc lập khớp) KHÔNG hiện trong danh sách chỉ báo của khách (`isListed` = có sẵn và đã kiểm chứng).

| Nhóm | Chỉ báo | Đợt |
|---|---|---|
| Phủ lên giá | SMA, EMA (nhiều chu kỳ, mặc định 20 và 50), Bollinger | P1 |
| Phủ lên giá | Hỗ trợ/kháng cự theo pivot (giống "KHÁNG CỰ(10)"; thuật toán của OKX chưa kiểm, dùng pivot có xác nhận của engine) | P1 |
| Ngăn riêng | Volume (theo hợp đồng và theo giá trị), RSI 14, MACD 12-26-9 | P1 |
| Phủ lên giá | VWAP, Parabolic SAR, Supertrend | P2 |
| Ngăn riêng | ATR, Stochastic/KDJ, OBV, CCI | P2 |

Mỗi chỉ báo cần: công thức, giá đầu vào, tham số chỉnh được (có ràng buộc hợp lệ), cách khởi tạo, warm-up, màu, làm tròn hiển thị, test đối chiếu fixture.

## 4. Chức năng biểu đồ

P1 (làm cùng terminal đợt A):
- Khung 1m 5m 15m 1h 4h 1d. Loại giá: giá gần nhất hoặc giá đánh dấu nếu có.
- Bảng chỉ báo: thêm, bớt, đổi tham số, màu, ẩn/hiện. Lưu theo người dùng (localStorage, đánh dấu giới hạn).
- Chú giải O H L C, thay đổi, biên độ, giá trị từng chỉ báo tại con trỏ.
- Ngăn: thu gọn, phóng to, đổi thứ tự.
- Tự động co giãn, về nến mới nhất, kéo lùi tải thêm, cử chỉ chạm.

P2 (sau khi A được nghiệm thu):
- Kiểu nến: nến đặc, nến rỗng, thanh OHLC, đường, vùng.
- Trục: % và logarit. Toàn màn hình. Đi tới ngày.
- Công cụ vẽ: con trỏ, đường xu hướng, đường ngang, chữ nhật, Fibonacci hồi quy, đo lường, văn bản, nam châm, khóa, ẩn, xóa tất cả; hoàn tác/làm lại. Lưu theo mã và khung.
- Chế độ xem Độ sâu.

P3: kênh song song, XABCD, dự báo vị thế, và các chỉ báo còn lại.

## 4b. Công cụ vẽ: kiến trúc và vị thế (gói T9)

- Mã ở `web-v2/src/features/trade/chart/drawings/`. Mỗi công cụ là MỘT file `tools/<id>.ts` (module `DrawingToolModule`: nhãn, nhóm, số neo, `draw`, `hit`, tuỳ chọn `constrain`, `valid`, `toOrder`) cộng một dòng trong `tools/index.ts`. Lớp vẽ (`layer.ts`), thanh công cụ, hộp thuộc tính và test đều lặp qua registry, không có nhánh `if` theo từng công cụ.
- Neo luôn là (thời gian, giá), không theo pixel. Ngoài dãy nến thì ngoại suy theo độ dài nến để đặt được vào vùng tương lai. Hình lưu qua `DrawingRepository` (hiện là localStorage, khoá `chart-drawings:v1:...` theo người dùng, mã và khung); hình hỏng bị bỏ riêng từng hình khi nạp.
- Thao tác: chọn, kéo neo, kéo thân, hộp thuộc tính (6 màu là token, độ dày, kiểu nét, nhãn, khoá, ẩn, nhân bản, xoá), phím Delete, Ctrl+Z, Ctrl+Shift+Z (hoặc Ctrl+Y), Esc (huỷ đang vẽ, thả hình đang kéo, bỏ chọn). Hình khoá không kéo, không xoá được. Một lần kéo là một bước hoàn tác.
- Vị thế Mua và Vị thế Bán: một cú bấm đặt giá vào; hộp xanh từ giá vào tới chốt lời, hộp đỏ từ giá vào tới cắt lỗ, nhãn khoảng cách giá, phần trăm so với giá vào và R:R hình học (lời chia lỗ). Ba mức làm tròn theo `tick_size`; không kéo được vào phía sai (cắt lỗ của lệnh mua luôn dưới giá vào, chốt lời luôn trên; lệnh bán ngược lại), cách giá vào ít nhất một tick. Chỉ hiển thị và điền phiếu lệnh, không gửi lệnh.
- Nút "Đặt theo hình" (hộp thuộc tính của hình vị thế) điền phiếu lệnh: loại giới hạn, giá, SL, TP. Không điền khối lượng, không gửi. Nút bị khoá kèm lý do khi giá vào ngoài dải giá của hợp đồng (`invalid_price_band`), hoặc mua giới hạn không thấp hơn giá bán hiện tại, bán giới hạn không cao hơn giá mua hiện tại (`invalid_price_side`), cùng quy tắc với máy chủ.
- Đường lệnh nháp: phiếu lệnh phát `{loại, giá, SL, TP, phía}` lên terminal; biểu đồ vẽ 3 đường "Nháp · Vào/SL/TP". Kéo đường thì ô tương ứng trong phiếu đổi theo (làm tròn tick, kẹp theo phía lệnh và dải giá); gõ vào phiếu thì đường đổi theo. Phía lệnh suy từ vị trí SL/TP so với giá vào.

## 5. Nối với kịch bản

Lớp "Kịch bản có điều kiện" là một lớp riêng trên biểu đồ (nét đứt, có nhãn, bật/tắt), lấy đúng các mốc của engine. Lớp này tách khỏi công cụ vẽ của người dùng (người dùng không sửa được mốc engine).

## 6. Kiểm chứng

- Mỗi chỉ báo: fixture OHLCV, giá trị kỳ vọng tính độc lập, sai số ghi rõ, đối chiếu cả Python và TypeScript.
- Chú giải và bảng chỉ báo: test đơn vị; chụp ảnh 4 kích thước.
- Công cụ vẽ: test hình học (tọa độ giá/thời gian giữ đúng khi cuộn, đổi khung, đổi kích thước).
