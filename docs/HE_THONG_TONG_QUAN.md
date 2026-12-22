# Tổng quan VieTrading (đọc file này đầu tiên)

Cập nhật 22/12/2026. Mục nào chưa kiểm ghi rõ "chưa kiểm".

## 1. Là gì
Nền tảng môi giới phái sinh MÔ PHỎNG (hồ sơ xin việc Fullstack). Toàn bộ là tiền ảo: không giấy phép, không khớp lệnh ra thị trường. Giá lấy từ OKX (thời gian thực) và Yahoo Finance (trễ khoảng 15 phút, không phải CME/ICE trực tiếp). Không có nguồn LME/TOCOM.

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
- Web: Vercel, https://vietrading.vercel.app, gọi API qua proxy.

## 4. Tính năng đã có
| Nhóm | Nội dung | Mức kiểm |
|---|---|---|
| Giao dịch | Lệnh thị trường/chờ, TP/SL, ký quỹ, FX quy đổi USD, trạng thái giá (trễ, đóng cửa, mất kết nối) | Đã kiểm (test + server) |
| Phân quyền | 6 vai trò: admin, manager, ib, client, support, risk. Xem `MA_TRAN_QUYEN.md` | Đã kiểm |
| Nhân viên | Quản lý user, giao khách cho support, nhật ký kiểm toán, màn rủi ro, duyệt nạp/rút bốn mắt | Đã kiểm |
| IB | Cây IB, mã giới thiệu, trang đăng ký có `?ref=`, ví hoa hồng | Đã kiểm |
| Hoa hồng | Trần rebate 6 USD/lot (sửa được), hoa hồng không vượt phí thu, tài khoản demo không sinh hoa hồng, kỳ chi trả: quản lý tạo, người khác duyệt, ghi sổ vào ví IB | Test API đã qua; giao diện chưa chạy e2e |
| Phí và quy định | Admin sửa phí theo mã/nhóm, ngưỡng bốn mắt (mặc định 10.000 USD, là số tạm), có lịch sử và lý do | Test API đã qua; giao diện chưa chạy e2e |
| Bảo mật | Header bảo mật web, giới hạn tốc độ nginx, chứng chỉ HTTPS tự gia hạn | Đã kiểm |
| Đăng nhập Google | Đã cấu hình khoá trên server, bước chuyển hướng Google chạy. Đăng nhập trọn vòng chưa thử | Chưa kiểm trọn vòng |

Tiền 10.000 USD chỉ là khoản cấp cho tài khoản demo. Mức thưởng IB/khách là quy định riêng, hiển thị ở `/staff/policy`.

## 5. Chưa làm (theo kế hoạch)
Tin tức vĩ mô, báo cáo tự động, 2FA và quên mật khẩu qua email, chỉ mục MySQL có số đo, CI/CD đầy đủ, sửa vitest, cột bảng vị thế tuỳ chỉnh. Nạp thật qua VNPay: chưa kiểm sandbox thật.

## 6. Việc người dùng phải làm
Điền `VNPAY_*`, `SMTP_*` vào `.env` server (hướng dẫn `HUONG_DAN_ENV.md`). Đừng dán khoá vào chat.
