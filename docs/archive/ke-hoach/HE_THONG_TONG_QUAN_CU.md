# Tổng quan hệ thống Finalbottrade (đọc file này đầu tiên)

> Ghi chú 22/12/2026: bot `okx_scalper` được nhắc trong tài liệu này đã bị gỡ khỏi repo và máy chủ. Phần nói về bot chỉ còn là lịch sử.

Cập nhật 21/12/2026. Viết cho người chủ dự án, ngôn ngữ đời thường. Mục nào chưa kiểm sẽ ghi "chưa kiểm".

## 1. Dự án này là gì, để làm gì

Hai mục tiêu đã chốt (hướng A cộng B):

- **A. Hồ sơ xin việc (CV).** Một nền tảng môi giới giao dịch hàng hoá phái sinh MÔ PHỎNG, khớp mô tả Fullstack của Đông Đô Partners. Mục tiêu: người tuyển dụng mở lên, bấm thử, thấy hệ thống chạy đúng nghiệp vụ.
- **B. Công cụ cá nhân dùng thật mỗi ngày.** Bot tín hiệu altcoin (đang chạy) nối vào nền tảng để làm sổ giao dịch giấy: tín hiệu, lệnh mô phỏng, kết quả, nhật ký, máy tính rủi ro.

Sự thật cần nhớ: **đây không phải môi giới thật.** Không giấy phép, không tiền thật, không khớp lệnh ra thị trường, giá không phải CME, ICE hay LME. Phải ghi rõ trong CV và trên giao diện.

## 2. Có hai hệ thống, đừng nhầm

| | Nền tảng môi giới mô phỏng | Bot scalper |
|---|---|---|
| Là gì | Web cho khách và nhân viên, có tiền ảo, lệnh, ký quỹ, duyệt nạp/rút, cây IB | Chương trình quét 23 altcoin, báo tín hiệu qua Telegram |
| Chạy ở đâu | Máy của bạn (Docker Compose). Chưa đưa lên máy chủ | Máy chủ Hetzner (container `okx-scalper`) |
| Thư mục | `web-v2/`, `services/api`, `services/gateway`, `services/collector`, `libs/finance`, `db/`, `contracts/` | `services/engine/okx_scalper/` |
| Giao diện | Web Next.js | Trang web riêng đơn giản (cổng 8090) |
| Liên kết hiện nay | Chưa nối với bot. Trang Tín hiệu đang báo lỗi vì API chưa có đường tín hiệu | Chưa ghi gì vào nền tảng |

Mục B chính là việc nối hai hệ thống này.

## 3. Nền tảng gồm những thành phần nào

```
Người dùng -> WEB (Next.js, cổng 3000)
               |  gọi API                  |  nhận giá trực tiếp
               v                           v
         API nghiệp vụ (FastAPI, 8000)   Gateway giá (Go, 8080, WebSocket)
            |            |                   ^
            v            v                   | tick giá
         MySQL (3307)  Redis (6380) <--------+   Nguồn giá: kịch bản cố định / OKX / giả
            ^
            |
   Worker rủi ro (Python)        Collector (Python)
   theo dõi ký quỹ, tự đóng      nạp nến lịch sử vào MySQL
```

| Thành phần | Việc của nó | Ví dụ đời thường |
|---|---|---|
| Web (`web-v2/`) | Một ứng dụng, hai nhóm màn hình theo vai trò: khách hàng và khu nhân viên (`/staff`) | Mặt tiền cửa hàng |
| API (`services/api`) | Kiểm quyền, kiểm ký quỹ, ghi sổ, tính hoa hồng, duyệt nạp/rút | Quầy nhân viên kiểm giấy tờ |
| MySQL | Sổ cái, lệnh, vị thế, khách, nhật ký | Cuốn sổ kế toán, không sửa tay |
| Redis | Phiên đăng nhập, giá mới nhất, khoá chống gửi lặp | Bảng ghi chú tạm |
| Gateway (`services/gateway`, Go) | Đẩy giá trực tiếp tới nhiều người qua WebSocket | Loa phát giá |
| Worker rủi ro (`services/api/trading/worker.py`) | Chạy nền: SL/TP, margin call, stop-out | Nhân viên canh bảng |
| Collector (`services/collector`) | Nạp dữ liệu nến vào MySQL, kiểm chất lượng | Người nhập số liệu |
| Thư viện nghiệp vụ tiền (`libs/finance`) | Sổ kép, ký quỹ, lãi lỗ, hoa hồng IB, máy trạng thái nạp/rút | Bộ quy tắc kế toán |
| Hợp đồng (`contracts/`) | OpenAPI, schema MySQL, sự kiện giá, màu thiết kế | Bản hợp đồng giữa các bộ phận |

## 4. Các vai trò và việc của từng người

| Vai trò | Làm gì | Ghi chú |
|---|---|---|
| Khách (client) | Xem giá, đặt lệnh mô phỏng, theo dõi vị thế và P&L, nạp/rút | Chỉ thấy chính mình |
| Môi giới (ib) | Quản lý khách và cấp dưới, nhận hoa hồng | Thấy nhánh của mình |
| Quản lý (manager) | Duyệt nạp/rút, xem toàn bộ | |
| Quản trị (admin) | Toàn quyền cấu hình | |
| Nhân viên CRM (support), Rủi ro (risk) | Chưa có trong hợp đồng, đề xuất thêm | Xem docs/MA_TRAN_QUYEN.md |

## 5. Các màn hình đang có (web, 13 trang)

Khách: `/dashboard`, `/markets`, `/markets/[symbol]`, `/orders`, `/wallet`, `/signals`, `/account`. Nhân viên: `/admin`, `/admin/customers`, `/admin/funding`, `/admin/ib`, `/admin/orders`. Chung: `/login`, `/design`.

## 6. Luồng chính đã chạy thông (agent báo, tôi đã chạy lại phần test API)

Khách nạp 9.000, quản lý duyệt, khách thấy số dư 10.000, mua 0.5 lot vàng tại 2000,50 (ký quỹ 5.001,25), giá lên 2010 lãi chưa chốt +475, giá xuống 1900 vào cảnh báo ký quỹ, giá xuống 1850 bị tự đóng (stop-out) còn số dư 2.472. Ghi chú: 7 test trình duyệt (Playwright) và test Go: do agent báo, tôi chưa chạy lại. 93 test API: tôi đã chạy lại, đều pass.

## 7. Nghiệp vụ tiền (cốt lõi của tính "đúng")

- **Sổ kép:** mỗi giao dịch có các dòng cộng lại bằng 0. Số dư luôn tính từ sổ, không lưu tay.
- **Tiền:** dùng số thập phân chính xác, cấm số thực (float). Làm tròn một lần ở cuối.
- **Ký quỹ:** ký quỹ ban đầu = số lượng x kích thước hợp đồng x giá x tỷ lệ. Mức ký quỹ dưới 100% là margin call, dưới 50% là stop-out (đóng vị thế lỗ lớn nhất trước).
- **Hoa hồng IB:** theo chênh lệch giữa các tầng, tổng không vượt trần.
- **Nạp/rút:** pending, rồi approved hoặc rejected hoặc cancelled, rồi completed. Người duyệt khác người tạo. Duyệt ghi sổ trong cùng giao dịch DB, có khoá chống ghi hai lần.

## 8. Bảo mật hiện có (chi tiết: docs/KE_HOACH_BAO_MAT.md)

Đã có: mật khẩu Argon2id, JWT ngắn hạn, refresh xoay vòng, thu hồi token, phân quyền theo cây IB, khoá chống gửi lặp, nhật ký kiểm toán chỉ thêm. Còn thiếu: xác thực hai bước, thu hồi token ở gateway, tiêu đề bảo mật và TLS, quét bí mật và phụ thuộc, test tấn công phân quyền.

## 9. Cách chạy trên máy (theo báo cáo agent, chưa thử từ bản clone sạch)

```
cp .env.example .env      # điền giá trị, đặt SEED_PASSWORD
docker compose -p platform -f docker-compose.platform.yml --env-file .env up -d --build
```
Web: http://localhost:3000, API: :8000, gateway: :8080. Tài khoản demo do seed tạo: admin, manager, ib, client1, client2.

## 10. Trạng thái trung thực

| Phần | Trạng thái |
|---|---|
| Nghiệp vụ tiền, API nền, dữ liệu nến | Đã kiểm, test pass |
| CRM, nạp/rút, giao dịch, worker rủi ro | Test API pass (93), luồng đầu-cuối do agent báo |
| Web chạy backend thật | Do agent báo, 7 test trình duyệt |
| Gateway Go | Test pass, tải 1000 kết nối là số của agent |
| Nguồn giá OKX thật qua mạng | Chưa kiểm |
| Trang Tín hiệu, nối bot với nền tảng | Chưa làm |
| Tài khoản demo, khoá API, tin tức, báo cáo | Chưa làm (đã vào kế hoạch) |
| Nginx, SSL, CI chạy trên GitHub | Chưa làm |
| Lighthouse, đo độ trễ, đo truy vấn | Chưa đo |

## 11. Bản đồ tài liệu

| File | Nội dung |
|---|---|
| docs/HE_THONG_TONG_QUAN.md | File này |
| docs/PLAN_NEN_TANG.md | Kế hoạch tổng, nghiệp vụ, các mốc |
| docs/KE_HOACH_TRIEN_KHAI.md | Gói việc, nghiệm thu, hướng giao diện (mục 8) |
| docs/NGHIEP_VU_VA_TRAI_NGHIEM.md | Nguyên tắc nghiệp vụ, đồng bộ, trải nghiệm |
| docs/MA_TRAN_QUYEN.md | Vai trò và quyền từng chức năng |
| docs/KE_HOACH_BAO_MAT.md | Kế hoạch bảo mật B0 đến B6 |
| services/engine/okx_scalper/README.md | Toàn bộ về bot: logic, kiểm chứng, giới hạn |
| services/api/README.md, crm/README.md, trading/README.md, services/gateway/README.md, services/collector/README.md | Từng thành phần |

## 12. Hướng đi A cộng B: các bước kế tiếp

1. Nối bot vào nền tảng: tín hiệu và kết quả theo dõi ghi vào MySQL, trang Tín hiệu đọc thật (mục B).
2. Hoàn thiện 5 màn theo thứ tự: Thị trường và chi tiết hợp đồng; Tài khoản và yêu cầu; hàng đợi vận hành; CRM và hồ sơ khách; cây IB và báo cáo (mục A).
3. Ma trận quyền đầy đủ, tài khoản demo, test tấn công phân quyền.
4. Đưa lên một địa chỉ công khai có tài khoản demo cho người xem bấm thử, Nginx, SSL, CI.
5. Đo số thật (độ trễ, truy vấn, kiểm tải) và theo dõi kết quả bot vài tháng để đưa vào CV.
