# Bàn giao giao diện điện thoại (22/12/2026) — cho agent trong VS Code

## Việc cần làm (theo thứ tự)
1. Bật stack thật và mở web. Máy yếu: đóng bớt ứng dụng nặng trước khi build.

   ```powershell
   cd D:\victor\Finalbottrade; $env:MYSQL_PORT=3317; $env:REDIS_PORT=6390; $env:API_PORT=8100; $env:GATEWAY_PORT=8180; $env:WEB_PORT=3100; $env:NEXT_PUBLIC_WS_URL="ws://localhost:8180/stream/ws"; docker compose -p webv2plat -f docker-compose.platform.yml --env-file .env up -d --build mysql redis migrate seed api worker candles gateway web
   ```

   Nếu `localhost:3100` không mở: xem `docker compose -p webv2plat -f docker-compose.platform.yml ps` và `logs web api`.
2. Kiểm tra ở khổ 360 và 390px (DevTools), đăng nhập `client1@demo.test` / `12345678`:
   đặt lệnh thị trường, lệnh giới hạn, bật TP/SL, đóng vị thế, huỷ lệnh chờ, đổi mã, chế độ Biểu đồ, nút Vẽ, Phân tích.
   Đăng nhập manager: thanh đáy có nút "Thêm".
3. Kiểm tra biểu đồ vàng không còn chớp (đã bỏ nguồn `scenario` trong compose, chưa ai chạy thử). Vị thế cũ mở quanh giá 2000 nên đóng hoặc reset demo.
4. Sửa các e2e còn lỗi (mục dưới).

## Đã làm
- `components/layout/app-shell.tsx`: thanh đáy có nút Giao dịch nổi ở giữa; nhân viên có 4 mục + "Thêm" (ngăn trượt).
- `features/trade/mobile/` (mới): `mobile-terminal.tsx` (2 chế độ Đặt lệnh / Biểu đồ), `symbol-sheet.tsx`, `positions.tsx` (thẻ vị thế, xác nhận khi đóng).
- `lib/use-is-mobile.ts` (mới): dưới 1024px dùng màn điện thoại.
- `ticket.tsx`, `orderbook.tsx`: thêm prop `compact`, dùng chung logic với máy tính. `terminal.tsx` rẽ nhánh.
- `chart-panel.tsx`, `price-chart.tsx`: prop `hideTools`; khung hẹp hiện 60 nến mới nhất.
- `components/ui/toast.tsx`: trên điện thoại thông báo chuyển lên đầu để không che nút.
- `e2e/mobile.spec.ts` (mới).

Chưa commit. Không hoàn tác các thay đổi này và không đè các file đang sửa dở khác.

## Đã kiểm (chỉ với dữ liệu giả, trên máy đám mây)
- typecheck và lint sạch.
- vitest: 687 đạt, 2 lỗi và 1 file không nạp được, giống hệt trước khi sửa (bản sao thiếu file ngoài `web-v2`).
- Playwright toàn bộ: 60 đạt, 15 lỗi. `mobile.spec.ts` đạt (360, 390px, menu nhân viên).
- CHƯA kiểm với backend thật.

## 15 e2e lỗi
| Nhóm | Số lỗi | Nhận định |
|---|---|---|
| `deposit.spec.ts` | 7 | Ít nhất 3 bài lỗi cả khi KHÔNG có code điện thoại (đã chạy đối chứng); 4 bài ảnh chụp chưa đối chứng xong |
| `draft-lines.spec.ts:26` | 1 | Lỗi cả khi không có code điện thoại |
| `analysis-terminal` 390, `draft-lines` ảnh 390, `drawings` ảnh 390, `terminal-geometry` 390 | 6 | Do đổi bố cục: test còn chờ bố cục cũ (xếp dọc, thanh "Chuyển nhanh", thanh vẽ luôn hiện). Cần sửa test: bấm chế độ Biểu đồ, rồi nút "Vẽ" |
| `chart-workspace.spec.ts:4` | 1 | Không tìm thấy nút "Chỉ báo" ở khổ máy tính. CHƯA rõ do code mới hay chập chờn, cần chạy lại riêng |

Lưu ý: ở chế độ Đặt lệnh, `data-testid="last-price"` không có (chỉ có ở chế độ Biểu đồ).
