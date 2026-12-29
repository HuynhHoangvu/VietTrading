# Tổng quan VietTrading (đọc file này đầu tiên)

Cập nhật 22/12/2026. Mục nào chưa kiểm ghi rõ "chưa kiểm".

## 1. Là gì
Nền tảng môi giới phái sinh MÔ PHỎNG (hồ sơ xin việc Fullstack). Toàn bộ là tiền ảo: không giấy phép, không khớp lệnh ra thị trường. Giá lấy từ OKX và Yahoo Finance. Không có nguồn LME/TOCOM.

## 2. Kiến trúc
| Phần | Công nghệ | Thư mục |
|---|---|---|
| Web khách + nhân viên (một đăng nhập, nhân viên ở `/staff`) | Next.js 15, TypeScript, Tailwind v4, TanStack Query | `web-v2/` |
| API nghiệp vụ | FastAPI, SQLAlchemy | `services/api/` |
| Gateway giá thời gian thực | Go, WebSocket, nguồn OKX + Yahoo | `services/gateway/` |
| Thu thập nến | Python | `services/collector/`, `scripts/candle_sync.py` |
| Lõi tài chính (sổ cái, hoa hồng, ký quỹ) | Python | `libs/finance/` |
| CSDL, migration | MySQL 8.4 (`db/migrations/`), Redis | `db/`, `contracts/schema.sql` |
| Hợp đồng API | OpenAPI (chỉ người nghiệm thu sửa) | `contracts/openapi.yaml` |

## 3. Đang chạy ở đâu
- API, gateway, worker, MySQL, Redis: máy chủ Hetzner, compose project `vietrading`, thư mục `/opt/vietrading`. Cách kết nối: `CLI_CONNECTION_GUIDE.md` (không commit).
- Tên sản phẩm là VietTrading. Compose project, thư mục server và tên miền Vercel vẫn viết `vietrading` (một chữ t) vì dữ liệu, sao lưu và đăng nhập Google đang gắn với chúng.
- Web: Vercel, https://vietrading.vercel.app, gọi API qua proxy.

## 4. Tính năng đã có
| Nhóm | Nội dung | Mức kiểm |
|---|---|---|
| Giao dịch | Lệnh thị trường/chờ, TP/SL, ký quỹ, FX quy đổi USD, trạng thái giá (đóng cửa, mất kết nối) | Đã kiểm (test + server) |
| Phân quyền | 16 vai trò, một người giữ nhiều vai trò (vai trò chính + `user_roles`), 64 mã quyền, phạm vi own/assigned/team/department/branch/network/all. Xem `MA_TRAN_QUYEN.md` | Web: đã kiểm (vitest). API: test DB xem mục 5 |
| Workspace | 3 khu (khách, Back Office, quản trị hệ thống), 10 workspace, bộ chọn khi giữ nhiều vai trò | Web: đã kiểm (vitest), chưa xem trên trình duyệt |
| Tổ chức | Chi nhánh > phòng > nhóm > nhân viên, điều chuyển có lịch sử, màn `/staff/org` | Xem mục 5 |
| CRM | Pipeline Kanban kéo thả (8 stage), nhiệm vụ, hoạt động, lịch sử phân công | Xem mục 5; kéo thả chưa thử trên trình duyệt |
| Đối tác | Đăng ký IB, vòng đời IB, đổi cây IB có duyệt và ngày hiệu lực, trang Partner | Xem mục 5 |
| Plan hoa hồng | Plan có phiên bản, kích hoạt cần người thứ hai, dòng hoa hồng có trạng thái, đảo dòng | Phần thuần: 18 test qua. API: xem mục 5 |
| Sản phẩm và rủi ro | Đổi thông số có duyệt, giới hạn lot mở, chặn lệnh vượt giới hạn | Xem mục 5 |
| Tài chính | Sổ cái, số dư theo loại tài khoản, đối soát, điều chỉnh qua bút toán có duyệt | Xem mục 5 |
| Sự kiện nền | Outbox, worker, thử lại, dead-letter, correlation ID, màn giám sát | Xem mục 5 |
| Tuân thủ và hỗ trợ | Xác minh danh tính, vụ việc, phiếu hỗ trợ có SLA, bài hướng dẫn song ngữ, màn khách `/support` | Xem mục 5 |
| Song ngữ | Việt và Anh, đổi ngôn ngữ ở thanh trên, mọi màn mới đủ hai bản | Test khoá dịch qua |
| Nhân viên | Quản lý user, giao khách cho support, nhật ký kiểm toán, màn rủi ro, duyệt nạp/rút bốn mắt | Đã kiểm |
| IB | Cây IB, mã giới thiệu, trang đăng ký có `?ref=`, ví hoa hồng | Đã kiểm |
| Hoa hồng | Trần rebate 6 USD/lot (sửa được), hoa hồng không vượt phí thu, tài khoản demo không sinh hoa hồng, kỳ chi trả: quản lý tạo, người khác duyệt, ghi sổ vào ví IB | Test API đã qua; giao diện chưa chạy e2e |
| Phí và quy định | Admin sửa phí theo mã/nhóm, ngưỡng bốn mắt (mặc định 10.000 USD, là số tạm), có lịch sử và lý do | Test API đã qua; giao diện chưa chạy e2e |
| Bảo mật | Header bảo mật web, giới hạn tốc độ nginx, chứng chỉ HTTPS tự gia hạn | Đã kiểm |
| Đăng nhập Google | Đã cấu hình khoá trên server, bước chuyển hướng Google chạy. Đăng nhập trọn vòng chưa thử | Chưa kiểm trọn vòng |

Tiền 10.000 USD chỉ là khoản cấp cho tài khoản demo. Mức thưởng IB/khách là quy định riêng, hiển thị ở `/staff/policy`.

## 5. Trạng thái kiểm của 9 pha mới
Migration mới: 0017 đến 0025 (vai trò, tổ chức, CRM, đối tác, hoa hồng, sản phẩm, tài chính, outbox, tuân thủ và hỗ trợ). Mỗi pha có test API riêng trong `tests/` (`test_api_access`, `org`, `pipeline`, `partner`, `commissions`, `products`, `finance`, `outbox`, `support_compliance`). Quy tắc nghiệp vụ: `BUSINESS_RULES.md`. Hợp đồng đề xuất: `DE_XUAT_HOP_DONG_PHA1.md`.
Kết quả chạy test DB gần nhất ghi ở báo cáo cuối của đợt làm này; chưa chạy Playwright e2e sau khi đổi giao diện, chưa kiểm bằng mắt trên trình duyệt 4 cỡ màn hình, chưa triển khai lên server.

## 5b. Chưa làm (theo kế hoạch)
Tin tức vĩ mô, báo cáo tự động, 2FA và quên mật khẩu qua email, chỉ mục MySQL có số đo, CI/CD đầy đủ, sửa vitest, cột bảng vị thế tuỳ chỉnh. Nạp thật qua VNPay: chưa kiểm sandbox thật.

## 6. Việc người dùng phải làm
Điền `VNPAY_*`, `SMTP_*` vào `.env` server (hướng dẫn `HUONG_DAN_ENV.md`). Đừng dán khoá vào chat.
