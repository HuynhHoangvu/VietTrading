# Quy tắc responsive

## Cỡ kiểm bắt buộc
| Tên | Cỡ | Project Playwright |
|---|---|---|
| Điện thoại | 390x844 | `phone` |
| Tablet dọc | 820x1180 | `tablet-portrait` |
| Tablet ngang | 1180x820 | `tablet-landscape` |
| Desktop | 1440x900 | `desktop`, `desktop-responsive` |

Mốc Tailwind đang dùng: `md` 768px, `lg` 1024px. Hook `useIsMobile` (`src/lib/use-is-mobile.ts`) là true khi dưới 1024px, tức điện thoại và tablet dọc.

## Quy tắc
- Không tràn ngang ở mọi cỡ: `scrollWidth - innerWidth <= 0`.
- Vùng chạm tối thiểu 44px trên màn cảm ứng (`min-h-11`, `size-11`). Dưới `md` dùng 44px, từ `md` có thể thu nhỏ.
- Bảng dữ liệu: dưới `lg` chuyển thành thẻ xếp dọc hoặc cuộn ngang có cột nhận dạng cố định. Không ép thu chữ nhỏ hơn 12px.
- Sidebar workspace: dưới `lg` thành ngăn kéo (drawer) hoặc thanh dưới; có nút mở rõ ràng.
- Biểu mẫu: một cột trên điện thoại; nhãn trên ô nhập; bàn phím phù hợp (`inputMode`, `autoComplete`).
- Terminal giao dịch và biểu đồ có bố cục riêng (đã có `terminal-geometry`, `chart-resize`); không áp quy tắc bảng.
- Màu và khoảng cách qua token (`src/styles`), không mã màu cứng (test `tokens.test.ts` chặn).

## Cách thêm test
Mỗi workspace mới có `e2e/<tên>.responsive.spec.ts` (tên có chữ `responsive` để chạy ở cả 4 cỡ): không tràn ngang, hành động chính bấm được, đổi vi/en không vỡ bố cục. Mẫu: `e2e/responsive.spec.ts`.
Chạy: `pnpm exec playwright test responsive`.
