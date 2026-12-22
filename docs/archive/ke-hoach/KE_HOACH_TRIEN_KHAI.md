# Kế hoạch triển khai hàng loạt và quy trình nghiệm thu

Bổ sung cho `PLAN_NEN_TANG.md`. Phần đó nói làm cái gì, phần này nói chia việc thế nào để chạy song song, ai nghiệm thu, và giao diện trông ra sao.

## 1. Nguyên tắc chia việc song song

1. **Hợp đồng trước, code sau.** Đợt 0 chốt các hợp đồng dùng chung (`contracts/`): đặc tả OpenAPI, lược đồ sự kiện Redis, lược đồ bảng MySQL, bộ biến thiết kế giao diện. Các gói việc sau chỉ phụ thuộc hợp đồng, không phụ thuộc code của nhau, nên chạy song song được.
2. **Mỗi gói sở hữu một thư mục.** Không gói nào sửa thư mục của gói khác. Cần đổi hợp đồng thì phải qua người nghiệm thu.
3. **Mỗi gói làm trên nhánh riêng**, nghiệm thu xong mới gộp vào nhánh chính.
4. **Không có "xong" nếu thiếu bằng chứng:** lệnh đã chạy và kết quả thật. Báo cáo bằng lời không được tính. (Trước đây một agent báo "xong 100%" nhưng sai nhiều chỗ, nên quy tắc này là bắt buộc.)

## 2. Các gói việc

| Mã | Gói việc | Sở hữu thư mục | Phụ thuộc |
|---|---|---|---|
| W0 | Khung dự án, hợp đồng, bộ biến thiết kế, khung CI, dọn thư mục, đưa bot vào `services/engine` | `contracts/`, gốc repo | không |
| A | Tầng dữ liệu: MySQL, Alembic, collector, nhập 38 file nến, kiểm tra chất lượng | `services/collector/`, `db/` | W0 |
| B | API nền: FastAPI, đăng nhập, phân quyền, nhật ký kiểm toán, Redis session, giới hạn tốc độ | `services/api/core/` | W0 |
| C | Thư viện nghiệp vụ tiền: sổ cái bút toán kép, ký quỹ, lãi lỗ, hoa hồng IB (Python thuần, không biết web) | `libs/finance/` | W0 |
| D | Hệ thống thiết kế và khung web: Next.js, bộ biến, thành phần chung, điều hướng mobile, dữ liệu giả | `web/` | W0 |
| E | Gateway Go: WebSocket, SSE, nguồn giá OKX/MEXC, nguồn giá giả để test | `services/gateway/` | W0 |
| F | CRM, cây IB, nạp/rút có duyệt | `services/api/crm/` | B, C |
| G | Giao dịch mô phỏng: danh mục hàng hoá, đặt lệnh, vị thế, margin call, stop-out | `services/api/trading/` | B, C, A |
| H | Màn hình khách hàng: tổng quan, bảng giá, biểu đồ, đặt lệnh, vị thế, sổ cái | `web/app/(portal)/` | D, và hợp đồng F, G |
| I | Màn hình quản trị: khách hàng, cây IB, duyệt nạp/rút, nhật ký | `web/app/(admin)/` | D, và hợp đồng F |
| J | Module Tín hiệu (bot): engine đọc `MarketData`, worker, trang tín hiệu | `services/engine/`, `services/worker/` | A, G |
| K | Hạ tầng: Docker Compose, Nginx, TLS, GitHub Actions, deploy có rollback | `deploy/`, `.github/` | các gói trên |
| L | Kiểm thử tổng: Playwright 4 mốc kích thước, tải 1000 kết nối, rà bảo mật | `tests/e2e/`, `tests/load/` | các gói trên |
| M | Tài liệu cho CV: README, sơ đồ, ADR, ảnh, GIF, dữ liệu mẫu | `docs/`, `README.md` | tất cả |

## 3. Các đợt chạy

```
Đợt 0 (tuần tự, ít việc)   W0
Đợt 1 (song song 5 gói)    A   B   C   D   E
Đợt 2 (song song 4 gói)    F   G   H   I          (J bắt đầu khi A và G xong)
Đợt 3 (song song)          J   K   L
Đợt 4                      M, rà soát cuối, sửa lỗi nghiệm thu
```

Cổng giữa các đợt: chỉ sang đợt sau khi mọi gói của đợt trước đã qua nghiệm thu. Gói F, G, H, I làm trên hợp đồng đã chốt ở W0, nên H và I dựng được giao diện bằng dữ liệu giả trong lúc F và G đang làm, rồi nối API thật ở cuối đợt 2.

## 4. Quy trình nghiệm thu (tôi là người kiểm)

Với mỗi gói, tôi tự chạy lại, không dựa vào báo cáo của người làm:

| Lớp kiểm | Nội dung |
|---|---|
| Chạy thật | Cài mới từ đầu, chạy toàn bộ test, đọc kết quả. Test không pass thì trả lại |
| Tĩnh | Python: ruff, mypy. TypeScript: tsc, eslint. Go: go vet, golangci-lint |
| Nghiệp vụ tiền | Tôi tự tính tay bằng cách khác (không dùng lại công thức của gói đó) cho ít nhất 10 kịch bản: sổ cái, ký quỹ, stop-out, hoa hồng nhiều tầng, trường hợp biên. Khác nhau dù 1 đơn vị nhỏ nhất thì trả lại |
| Tính chất | Test dựa trên thuộc tính: tổng bút toán luôn bằng 0, số dư không âm, chạy lại cùng yêu cầu (idempotency) không trừ hai lần, hoa hồng các tầng không vượt tỷ lệ gốc |
| Phạm vi dữ liệu | Thử tấn công phân quyền: IB đọc dữ liệu IB khác, khách hàng đọc khách hàng khác, token đã thu hồi. Phải bị chặn |
| Bảo mật | Không có bí mật trong git, SQL tham số hoá, giới hạn tốc độ hoạt động, đối chiếu từng mục OWASP Top 10 |
| Dữ liệu | Số dòng và mã kiểm tra khớp file cũ, kiểm tra chất lượng bắt được lỗi cố tình chèn |
| Giao diện | Chụp ảnh bằng Chrome ở 360, 390, 768, 1280 cho mọi màn hình, tôi xem từng ảnh. Kiểm tra: không cuộn ngang, chữ không tràn, vùng bấm từ 44 px, tỷ lệ tương phản (script), Lighthouse mobile từ 85 hiệu năng và 90 trợ năng |
| Thời gian thực | Đo độ trễ từ nguồn tới trình duyệt (p50, p95), thử ngắt mạng rồi nối lại, thử 1000 kết nối |
| Tích hợp | `docker compose up` từ máy sạch, chạy luồng chính từ đầu tới cuối |

Quy tắc trả lại: mỗi lỗi ghi rõ gói, tệp, cách tái hiện. Gói chỉ được gộp khi mọi mục trên đạt hoặc có ghi chú giới hạn được tôi chấp nhận bằng văn bản.

Những thứ tôi **không** kiểm được và sẽ nói thẳng: máy thật (điện thoại, máy tính bảng), tải thật trên Internet, đối soát với sàn thật (đây là mô phỏng).

## 5. Giao diện: đỏ đô đất và trắng

Phong cách: gọn, nhiều khoảng trắng, màu thương hiệu chỉ dùng cho điểm nhấn và hành động chính. Lấy cảm hứng từ cách trình bày của các công ty chứng khoán Việt Nam (không sao chép nhận diện, logo hay tên của bất kỳ công ty nào, và tôi chưa đối chiếu chi tiết với giao diện DNSE).

**Bảng màu (giá trị khởi tạo, chốt ở W0 và kiểm tương phản bằng script)**

| Vai trò | Màu | Ghi chú |
|---|---|---|
| Thương hiệu chính (đỏ đô đất) | `#7B2D26` | Nút chính, liên kết, tab đang chọn |
| Thương hiệu đậm | `#5A1F1A` | Trạng thái nhấn, tiêu đề phụ |
| Thương hiệu nhạt | `#F6ECEA` | Nền hàng được chọn, thẻ nổi bật |
| Nền | `#FFFFFF` | Nền chủ đạo |
| Nền phụ | `#FAF7F5` | Thanh bên, vùng nhóm |
| Viền | `#E8E1DD` | Đường kẻ mảnh |
| Chữ | `#1F1A19` | Chữ chính |
| Chữ phụ | `#6B625F` | Nhãn, chú thích |
| Giá tăng | xanh lá đậm | Kèm mũi tên lên và dấu + |
| Giá giảm | đỏ tươi, khác hẳn đỏ đô | Kèm mũi tên xuống và dấu trừ |
| Giá tham chiếu | vàng cam | |

**Điểm dễ sai cần xử lý ngay từ đầu:** màu thương hiệu là đỏ, nhưng màu "giá giảm" cũng thường là đỏ, dễ gây hiểu nhầm một nút bấm thành tín hiệu giảm. Quy tắc: đỏ đô chỉ xuất hiện ở nút, liên kết, điểm nhấn; số liệu thị trường dùng bộ màu riêng (đỏ tươi, xanh lá), luôn kèm mũi tên và dấu, không chỉ dựa vào màu (cũng để người mù màu đọc được).

**Quy tắc khác**
- Phông chữ không chân (Inter hoặc tương đương, có tiếng Việt đầy đủ). Số dùng chữ số cùng bề rộng để cột số thẳng hàng.
- Bo góc nhỏ, bóng đổ rất nhẹ, không gradient.
- Chỉ một chế độ sáng ở bản đầu. Chế độ tối là việc tuỳ chọn sau cùng, không bắt buộc.
- Mọi cặp màu chữ/nền phải đạt tương phản AA (4.5:1), kiểm bằng script trong CI.

## 6. Rủi ro của cách làm song song

| Rủi ro | Cách giảm |
|---|---|
| Các gói làm lệch hợp đồng, ghép không khớp | Hợp đồng chốt ở W0, test hợp đồng tự động ở hai phía |
| Chi phí và giới hạn tốc độ khi chạy nhiều agent cùng lúc (trước đây từng bị chặn ở mốc 5 giờ) | Đợt 1 chạy tối đa 5 gói, theo dõi mức dùng, giảm số gói song song nếu sát giới hạn |
| Agent báo xong sai | Chỉ nhận bằng chứng chạy thật, tôi tự chạy lại |
| Nghiệp vụ tiền sai nhưng test cũng sai theo (cùng một lỗi hiểu) | Tôi tự tính tay độc lập, không dùng lại công thức |
| Thời gian | Nhiều gói nhưng nghiệm thu là nút cổ chai; nếu thiếu thời gian cắt J, I, và rút gọn E trước, không cắt C, F, G |

## 7. Tiến độ

**Đợt 0 (W0) xong 21/12/2026.** Đã có: dời bot vào `services/engine` (28 test cũ và dấu vân tay tín hiệu không đổi), bộ màu `contracts/design-tokens.json` với 20 test tương phản, lược đồ MySQL `contracts/schema.sql` (8 test chạy trên MySQL 8.4 thật, đã kiểm bằng cách cố tình làm hỏng lược đồ thì test đỏ), đặc tả `contracts/openapi.yaml` và `contracts/events.schema.json` (16 test), khung CI `.github/workflows/ci.yml`. Tổng 72 test pass. CI chưa chạy trên GitHub, chỉ kiểm cú pháp. Đợt 1 (gói A, B, C, D, E) sẵn sàng giao.

## 8. Hướng giao diện bảng giá (chốt 21/12/2026, theo yêu cầu: chuyên nghiệp, dễ dùng)

Tham chiếu bố cục: trang Thị trường của các sàn lớn (OKX, DNSE). Chỉ lấy ý tưởng bố cục, không sao chép logo hay thương hiệu.
- Hàng thẻ tóm tắt trên cùng: nổi bật, tăng giảm mạnh, dữ liệu vĩ mô, tín hiệu.
- Tab danh mục: Yêu thích, Hàng hoá, Crypto, Tín hiệu. Chip lọc: Nổi bật, Top tăng, Top giảm, Kim loại, Năng lượng, Nông sản.
- Bảng: ngôi sao yêu thích, tên và mã, giá, thay đổi %, mini chart 24h, thanh phạm vi 24h, nút Chi tiết và Giao dịch. Điện thoại: thẻ gọn.
- Bảng giá chi tiết (tuỳ chọn): 3 mức mua bán, khối lượng (cần mở rộng hợp đồng sự kiện).
- Giữ chủ đạo trắng và đỏ đô theo design-tokens; thêm chế độ tối bằng bộ token riêng, kiểm tương phản AA.
- Làm sau khi luồng tích hợp thông (gói H làm tiếp).
