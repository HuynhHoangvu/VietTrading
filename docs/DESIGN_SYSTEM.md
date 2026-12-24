# Design system (tóm tắt, theo code hiện có)

- Công nghệ: Next.js 15, Tailwind v4, Radix UI, lucide-react. Component dùng chung ở `web-v2/src/components/ui/` (button, input/Field, dialog, tabs, toast, badge, theme-toggle, language-toggle).
- Màu: token trong `src/styles/` (`tokens.light.css`, `tokens.dark.css`), dùng qua lớp như `bg-bg`, `text-muted`, `border-line`, `text-brand-text`, `text-up`/`text-down`. Cấm mã hex/rgb và lớp màu cố định của Tailwind trong mã nguồn; test `src/styles/tokens.test.ts` kiểm cả độ tương phản.
- Bộ màu tăng/giảm đổi được (`normal`/`reverse`) qua `src/lib/prefs.ts`. Sáng/tối qua `src/lib/theme.ts` (mặc định tối).
- Chữ: ngắn, chuẩn trong `UX_WRITING.md` và `GLOSSARY.md`.
- Bố cục: ba khu giao diện chung layout và xác thực: Client Portal (Trading, Partner), Back Office (CRM, Management, Operations, Finance, Risk, Compliance & Audit, Support), System Administration (Super Admin). Menu theo workspace, không một sidebar dài ẩn hiện.
- Trạng thái dữ liệu: luôn có đủ trạng thái tải, rỗng, lỗi. Số tiền căn phải, chữ số đồng độ rộng.
- Truy cập: nhãn cho mọi ô nhập, `aria-label` cho nút chỉ có biểu tượng, vùng chạm 44px, tương phản đạt ngưỡng trong test token.
- Responsive: xem `RESPONSIVE_GUIDELINES.md`. Ngôn ngữ: xem `UX_WRITING.md`.
