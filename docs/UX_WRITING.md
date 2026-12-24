# Quy chuẩn chữ trên giao diện

## Nguyên tắc
- Ngắn, nêu việc cần làm hoặc kết quả. Bỏ câu quảng cáo, khẩu hiệu, giải thích dài trên màn nghiệp vụ.
- Nút bắt đầu bằng động từ: "Duyệt", "Từ chối", "Tạo kỳ chi trả". Không "Nhấn vào đây".
- Lỗi nói rõ chuyện gì và làm gì tiếp: "Mật khẩu tối thiểu 8 ký tự", không "Dữ liệu không hợp lệ".
- Dùng thuật ngữ đúng `docs/GLOSSARY.md`. Một khái niệm một từ, cả hai ngôn ngữ.
- Số tiền, ngày, số lượng định dạng theo ngôn ngữ (vi: 1.234,50; en: 1,234.50) qua `src/lib/format.ts`.
- Dữ liệu mô phỏng luôn ghi rõ là mô phỏng (thanh DEMO, "tiền ảo"). Không dùng chữ làm người dùng tưởng là tiền thật.

## Kỹ thuật
- Không viết chữ cứng trong component. Dùng `useTranslations("<vùng>")`; khoá dạng `vùng.màn.mục` (vd `auth.login.submit`).
- Khoá thêm vào cả `vi.json` và `en.json`. Test `src/i18n/messages.test.ts` bắt thiếu khoá, chuỗi rỗng, tham số `{x}` lệch.
- API trả mã (`code`, `status`), web dịch theo mã. Không dịch ở backend.
- Trạng thái, vai trò, loại hoa hồng: dịch qua khoá dùng chung `domain.*`, không viết lại ở từng màn.
- Độ dài: bản Anh thường dài hơn bản Việt 20-30%. Kiểm cả hai ở cỡ điện thoại 390px.
- Hai cách dịch cùng tồn tại: `useTranslations` (khoá `vùng.màn.mục`, dùng trong khung giao diện) và `tr("ui.<vùng>.<khoá>", {tham số})` từ `src/i18n/runtime.ts` (các màn nghiệp vụ). Không gọi `tr()` ở mức module (ngôn ngữ chưa biết); dùng bảng khoá viết nguyên văn như `const KEY = { open: "ui.x.open" }` rồi `tr(KEY[k])`. Khoá ghép chuỗi động làm test báo khoá mồ côi. Một khoá không được vừa là chuỗi vừa là nhóm (`ui.x.change` và `ui.x.change.pending`).
