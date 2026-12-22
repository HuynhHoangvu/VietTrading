# VieTrading: kế hoạch giao diện điện thoại

Lập ngày 22/12/2026, đối chiếu code tại `ad3c1ea`. Mẫu tham chiếu: 11 ảnh app OKX.

## 1. Vấn đề hiện tại

Trang giao dịch trên điện thoại là giao diện máy tính xếp thành một cột dài: thông tin, biểu đồ (60% màn hình), phiếu lệnh, sổ lệnh (420px), lệnh và vị thế (420px), mã yêu thích (`features/trade/terminal.tsx`). Người dùng phải cuộn và bấm thanh "Chuyển nhanh". OKX tách việc **xem** và việc **đặt lệnh** thành hai màn, mỗi màn vừa một tầm mắt.

## 2. Học gì, bỏ gì

**Học**
- Thanh đáy 5 mục, "Giao dịch" nằm giữa và nổi lên. Khách của bạn đã có đúng 5 mục theo thứ tự này.
- Hai chế độ Đặt lệnh và Biểu đồ, chuyển bằng cặp nút ở góc phải.
- Đặt lệnh hai cột: phiếu bên trái, sổ lệnh bên phải.
- Chọn hợp đồng, loại lệnh, khung giờ bằng bảng trượt từ dưới lên.
- Trang chủ: số dư lớn, lãi lỗ hôm nay, nút thao tác tròn, danh sách giá.
- Dòng giá: tên + nhãn, khối lượng, giá, ô phần trăm xanh/đỏ.

**Bỏ:** Earn, DEX, Web3, Orbit, bot sao chép, cổ phiếu token. Không phải việc của sàn hàng hoá phái sinh.

**Không chép:** logo, màu, biểu tượng OKX. Giữ đỏ đô và trắng; xanh/đỏ chỉ dùng cho mua/bán và tăng/giảm.

**Khác OKX:** ảnh mẫu là Spot, sàn bạn là hợp đồng có đòn bẩy. Cạnh nút đặt lệnh bắt buộc thấy: ký quỹ cần, ký quỹ khả dụng, mức ký quỹ, ngày đáo hạn. Tài khoản Live phải có bước xác nhận. Giá cũ thì khoá nút và nói lý do.

## 3. Thiết kế từng màn

Mốc: dưới 1024px (`lg`). **Máy tính giữ nguyên.** Kiểm ở 360, 390, 430px.

### 3.1 Giao dịch: chế độ Đặt lệnh (mặc định)
- Đầu trang: tên hợp đồng ▾ (mở bảng chọn có tìm kiếm), % thay đổi, sao yêu thích, nút đổi chế độ.
- Cột trái khoảng 58%: Long/Short, loại lệnh ▾, giá, khối lượng + đơn vị, thanh trượt %, khả dụng, tối đa, ô chọn SL/TP (bấm mới mở ô nhập), ký quỹ cần, nút đặt lệnh.
- Cột phải 42%: 5 giá bán, giá gần nhất, 5 giá mua, thanh tỷ lệ mua/bán. Bấm giá thì điền vào phiếu.
- Dưới: thẻ "Vị thế (n)" và "Lệnh chờ (n)". Mỗi vị thế là một thẻ có lãi lỗ và nút Đóng, không dùng bảng ngang.
- Đáy: "Biểu đồ XAU-USD ˄", kéo lên xem biểu đồ nhỏ.

### 3.2 Giao dịch: chế độ Biểu đồ
- Giá lớn bên trái; cao, thấp, khối lượng 24h bên phải.
- Khung giờ: 15m, 1h, 4h, 1D, Thêm ▾.
- Biểu đồ khoảng 55% màn hình; chỉ báo, công cụ vẽ, phân tích nằm sau nút và mở bằng bảng trượt. Thanh vẽ dọc chỉ hiện khi toàn màn hình.
- Nút "Giao dịch" dính đáy.

### 3.3 Trang chủ
Công tắc Live/Demo, số dư ròng có nút ẩn, lãi lỗ hôm nay, mức ký quỹ. Bốn nút: Nạp, Rút, Lịch sử, Đặt lệnh (tài khoản demo: "Nhận tiền ảo" thay Nạp/Rút). Dưới là danh sách yêu thích.

### 3.4 Thị trường
Ô tìm kiếm, thẻ Yêu thích / Vàng và hàng hoá / Crypto / Ngoại hối. Hiện 20 mã đầu, cuộn thì tải thêm. Đã có sẵn dạng thẻ cho màn hẹp (`features/market/markets.tsx:117`), chỉ cần làm lại dòng.

### 3.5 Ví và Tài khoản
Ví: thẻ số dư, hai nút lớn, lịch sử dạng danh sách. Tài khoản: danh sách mục, mỗi mục một màn.

### 3.6 Nhân viên
Thanh đáy: 4 mục chính + "Thêm" (hiện `app-shell.tsx` cắt còn 5 mục, mất Báo cáo, Kiểm toán, Thị trường, Tài khoản). Hàng đợi là thẻ, duyệt/từ chối trong bảng trượt có xác nhận.

## 4. Quy tắc chung
- Vùng bấm từ 44px; chữ từ 12px; số dùng chữ số đều cột, đúng số lẻ của hợp đồng.
- Ô số mở bàn phím số; bàn phím không che nút đặt lệnh.
- Chừa vùng an toàn đáy; không cuộn ngang toàn trang.
- Đủ trạng thái: đang tải, rỗng, lỗi, mất kết nối, giá cũ.
- Sáng và tối đều đọc được.

## 5. Thứ tự làm

| Đợt | Việc | File chính | Đạt khi |
|---|---|---|---|
| 1 | Bảng trượt, thanh đáy mới, mục "Thêm" | `components/ui/sheet.tsx` (mới), `layout/app-shell.tsx` | Mọi trang tới được bằng điện thoại ở mọi vai trò |
| 2 | Giao dịch hai chế độ | `trade/terminal.tsx` + thư mục `trade/mobile/` mới | Ở 390×844, chọn Long, nhập khối lượng, đặt lệnh không cần cuộn |
| 3 | Sổ lệnh gọn, thẻ vị thế | `orderbook.tsx`, `tables.tsx`, `ticket.tsx` | Đóng vị thế bằng 2 lần chạm (Đóng, Xác nhận) |
| 4 | Trang chủ, Thị trường | `dashboard/page.tsx`, `markets.tsx` | Thấy số dư và 4 nút ngay màn đầu |
| 5 | Ví, Tài khoản, nhân viên | `wallet`, `account`, `staff` | Duyệt một yêu cầu trọn vẹn trên điện thoại |

Tách `trade/mobile/` để không làm vỡ bố cục máy tính, nhưng **dùng lại logic** của phiếu lệnh (tính ký quỹ, `Idempotency-Key`, kiểm tra), không viết bản thứ hai. Chỉ gắn một bố cục mỗi lúc để khỏi mở hai kết nối giá.

## 6. Kiểm
- Playwright mới `e2e/mobile.spec.ts` ở 360 và 390px: đặt lệnh, đóng lệnh, đổi chế độ, duyệt yêu cầu, không cuộn ngang.
- `terminal-geometry.spec.ts` (máy tính) vẫn đạt.
- Thử trên điện thoại thật, gồm lúc bàn phím mở.

## 7. Ưu tiên so với phỏng vấn
Làm xong các việc chặn demo trong `KE_HOACH_PHONG_VAN.md` trước (build lại nguồn giá, KYC, chữ sai). Nếu thời gian gấp, chỉ làm đợt 1 và 2.

## 8. Prompt cho agent
```
Đọc docs/KE_HOACH_MOBILE.md. Làm ĐỢT 1 rồi dừng để tôi xem.
Không đổi giao diện từ 1024px trở lên. Không sửa backend. Không chép logo hay màu OKX.
Dùng lại logic phiếu lệnh hiện có. Xong thì chụp màn 360px và 390px, chạy lint, typecheck, test và báo kết quả thật.
```
