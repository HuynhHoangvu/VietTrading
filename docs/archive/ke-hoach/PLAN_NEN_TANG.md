# Kế hoạch: Nền tảng môi giới giao dịch phái sinh hàng hoá (dự án CV Fullstack)

> Ghi chú 22/12/2026: bot `okx_scalper` được nhắc trong tài liệu này đã bị gỡ khỏi repo và máy chủ. Phần nói về bot chỉ còn là lịch sử.

Mục tiêu: xây một nền tảng giống hệ thống của một công ty môi giới phái sinh, khớp yêu cầu tuyển dụng Fullstack của Đông Đô Partners (React/Next.js TS, Golang, Python FastAPI, MySQL, Redis, WebSocket/SSE, Lightweight Charts, CRM, IB, Docker, Nginx, CI/CD), có nghiệp vụ đúng chuẩn.

**Phần lõi (khớp mô tả công việc):** cổng dịch vụ khách hàng, dashboard giá thời gian thực, CRM, cây IB và hoa hồng, tài khoản ký quỹ, nạp/rút, giao dịch mô phỏng (đặt lệnh, vị thế, lãi lỗ, margin call, stop-out), quản trị nội bộ.

**Phần thêm (điểm cộng):** module Tín hiệu và Phân tích, chính là bot `okx_scalper` của bạn. Nó nạp vào nền tảng như một nhà cung cấp tín hiệu: khách hàng xem tín hiệu, theo dõi kết quả paper, nhận thông báo. Hai phía khớp tự nhiên: lệnh paper của bot chạy qua cùng engine vị thế và ký quỹ của nền tảng.

Hàng hoá và dữ liệu: danh mục sản phẩm (vàng, bạc, bạch kim, dầu, đồng...) có thông số hợp đồng thật (kích thước hợp đồng, bước giá, tỷ lệ ký quỹ, giờ giao dịch). Giá lấy từ nguồn công khai (OKX, MEXC), không phải dữ liệu CME/ICE/LME, và CV phải ghi đúng như vậy. Toàn bộ là mô phỏng, không có tiền thật hay kết nối môi giới thật.

Nguyên tắc: **mọi thứ ghi trong CV phải chạy được và demo được.** Đây là dự án portfolio dùng tiền giả (paper), không có khách hàng thật. Mô tả đúng như vậy khi phỏng vấn.

## 1. Đối chiếu yêu cầu tuyển dụng

| Yêu cầu | Hạng mục trong dự án | Nơi chứng minh |
|---|---|---|
| React/Next.js, TypeScript, Tailwind/Shadcn | `web/`: cổng khách hàng và dashboard quản trị | Màn hình chạy được, build CI |
| Lightweight Charts, chỉ báo, lịch sử biến động | Biểu đồ nến trực tiếp, lớp tín hiệu SL/TP, chỉ báo | Trang chart |
| Golang, WebSocket/SSE thời gian thực | `services/gateway`: nối OKX/MEXC, đẩy giá cho nhiều client | Test tải, độ trễ đo được |
| Python FastAPI, tự động hoá | `services/api` và `worker`: nghiệp vụ, báo cáo hằng ngày, đồng bộ tin | pytest |
| CRM, phân cấp IB, phân quyền | Khách hàng, cây IB nhiều tầng, hoa hồng, RBAC theo cây | Bộ test nghiệp vụ |
| MySQL, index, query tối ưu | Schema có migration, `EXPLAIN` trong tài liệu | Alembic, seed lớn |
| Redis (cache, session) | Cache giá, session, rate limit, pub/sub | Số liệu hit rate |
| Docker/Compose, Nginx, SSL, CI/CD | `docker compose up`, Nginx, GitHub Actions, deploy Hetzner | Pipeline xanh |

## 2. Kiến trúc

```
                    Nginx (TLS, rate limit)
                   /          |            \
              web (Next.js)   api (FastAPI)   gateway (Go)
                                |  \            |  \
                              MySQL  Redis <----+   OKX/MEXC WebSocket
                              ^  |     ^
        collector (nến, chỉ báo) |     |
        worker (engine tín hiệu = okx_scalper, đọc MySQL)
```

- **engine**: code `okx_scalper` hiện có, đưa vào `services/engine` làm thư viện thuần (không biết gì về web). Giữ nguyên test.
- **worker**: chạy vòng quét, ghi tín hiệu vào MySQL, đẩy sự kiện qua Redis. Thay cho JSON và Telegram trực tiếp (Telegram trở thành một kênh phát).
- **gateway (Go)**: giữ kết nối nguồn giá, tự nối lại có lùi thời gian, gom và đẩy tick cho client qua WebSocket và SSE, xác thực JWT, giới hạn kết nối mỗi người dùng.
- **api (FastAPI)**: REST có phiên bản `/v1`, OpenAPI tự sinh, SQLAlchemy 2 và Alembic.
- **web**: Next.js App Router, shadcn/ui, TanStack Query, một client WebSocket dùng chung.

## 2a. Giao diện chuẩn mobile (yêu cầu bắt buộc, không phải làm thêm)

Thiết kế mobile trước, mở rộng lên máy tính bảng và máy tính (mobile-first, Tailwind).

| Hạng mục | Quy tắc |
|---|---|
| Mốc kích thước | 360, 390 (điện thoại), 768 (máy tính bảng), 1280 trở lên (máy tính). Không có cuộn ngang ở bất kỳ mốc nào |
| Điều hướng | Điện thoại: thanh dưới cùng, menu quản trị dạng ngăn kéo. Máy tính: thanh bên |
| Bảng dữ liệu (khách hàng, lệnh, sổ cái) | Điện thoại chuyển thành thẻ xếp dọc, giữ tìm kiếm, lọc, phân trang. Không bóp bảng nhỏ lại |
| Biểu đồ | Cử chỉ chạm: kéo, chụm để phóng. Chiều cao theo khung nhìn, chỉ báo bật tắt trong ngăn kéo. Không dựng lại toàn bộ khi xoay màn hình |
| Dữ liệu trực tiếp | Một kết nối WebSocket dùng chung, tự tạm dừng khi tab ẩn, tự nối lại khi mạng đổi (4G sang Wi-Fi) |
| Chạm | Vùng bấm tối thiểu 44 px, không phụ thuộc rê chuột, bàn phím số cho ô nhập tiền và khối lượng |
| Hiệu năng | Lighthouse trên điện thoại giả lập: Performance từ 85, Accessibility từ 90. Tách mã theo trang, ảnh tối ưu |
| Cài như ứng dụng | PWA: manifest, biểu tượng, hoạt động khi mạng yếu (hiện dữ liệu đã lưu kèm nhãn "đã cũ") |
| Tiếng Việt và số | Định dạng số, tiền, múi giờ theo người dùng, kiểm tra tràn chữ với tiếng Việt có dấu |

Cách kiểm tra: Playwright chạy các mốc kích thước ở trên cho mọi luồng chính (đăng nhập, xem giá, đặt lệnh mô phỏng, nạp/rút, duyệt của quản trị), chụp ảnh so sánh, và chạy trong pipeline CI. Giới hạn: tôi kiểm bằng trình duyệt giả lập, chưa thử trên máy thật.

## 2b. Tầng dữ liệu: lấy vào thế nào, lưu ở đâu, ai đọc, đúng sai ra sao

Hiện trạng: dữ liệu nằm trong 38 file nến `.feather` trên đĩa, bot tự kéo nến mới mỗi vòng quét, mỗi nơi (bot, backtest, trang web, bản tin) tự đọc theo cách riêng. Đã từng gây lỗi thật: nến cuối bị lưu dở (WLD, ZEC), thời gian chia sai 1000 lần do pandas 3, nến 4H trên server cũ hơn 2 tuần. Thiết kế lại để **một nguồn sự thật duy nhất**:

```
 Nguồn ngoài                 Thu thập                 Lưu trữ                    Dùng
 OKX REST (nến, funding, OI)  collector (Python,       MySQL: instruments,        engine (tín hiệu, backtest)
 OKX/MEXC WebSocket (giá)  -> lịch + backfill)     ->  candles (chia phân vùng),  api (/v1/candles, /v1/signals)
 Fear and Greed, stablecoin   gateway (Go, trực tiếp)  market_indicators,         web (lịch sử qua api,
 MEXC phí hợp đồng            -> Redis                 ingest_runs, data_issues     trực tiếp qua gateway)
                                                       Redis: giá mới nhất, nến đóng gần nhất
```

**Hai đường tách bạch**
- Đường lịch sử: `collector` kéo nến đã đóng, ghi MySQL. Nguồn sự thật cho engine, backtest, biểu đồ lịch sử.
- Đường trực tiếp: `gateway` Go giữ WebSocket nguồn giá, đẩy Redis và client. Không ghi lịch sử, chỉ phục vụ hiển thị và cảnh báo nhanh. Nến chỉ vào MySQL khi đã đóng.

**Quy tắc dữ liệu (mỗi quy tắc có test)**
- Chỉ ghi nến đã đóng, giờ UTC, khoá chính `(instrument, timeframe, open_time)`, ghi kiểu upsert nên chạy lại không trùng.
- Mỗi lần thu thập ghi một dòng `ingest_runs` (nguồn, khoảng thời gian, số dòng, kết quả, mã kiểm tra) để truy vết.
- Kiểm tra chất lượng định kỳ: không lỗ hổng thời gian, `high >= max(open, close)`, `low <= min(open, close)`, khối lượng không âm, đối chiếu N nến cuối với sàn. Lỗi ghi vào `data_issues` và báo động, không âm thầm sửa.
- Mỗi bản ghi có `available_at` (lúc dữ liệu thật sự có), engine chỉ đọc theo `available_at` để không nhìn trước tương lai.
- Engine đọc qua một giao diện `MarketData` duy nhất, có hai bản: `DbMarketData` (chạy thật) và `FileMarketData` (nghiên cứu). Cùng một đường mã cho backtest và chạy thật, có test chứng minh hai bên ra cùng tín hiệu.
- Nguồn nào lỗi (FRED đã hỏng khi thử, Yahoo cũng vậy) thì hiển thị trạng thái "không có dữ liệu", không bịa số. Nguồn là bộ nối có thể thay.

**Di chuyển:** nhập 38 file nến hiện có vào MySQL, kiểm số dòng và mã kiểm tra khớp, rồi mới cho engine đọc từ MySQL.

**Việc chưa chắc:** MySQL cho chuỗi thời gian nến hợp với yêu cầu tuyển dụng và đủ cho khối lượng này (khoảng 1 triệu dòng nến 1h/4h), nhưng không phải lựa chọn tối ưu cho tick tần suất cao. Ghi rõ giới hạn này trong tài liệu.

## 3. Nghiệp vụ phải đúng (phần quyết định "chuẩn")

**Tiền và sổ cái**
- Không dùng số thực cho tiền. MySQL `DECIMAL`, Python `Decimal`, Go số nguyên đơn vị nhỏ nhất.
- Sổ cái bút toán kép, chỉ thêm không sửa. Số dư là kết quả tính từ sổ cái, không có cột số dư cập nhật tay.
- Nạp/rút là máy trạng thái: `pending -> approved -> completed | rejected | cancelled`, chỉ người có quyền duyệt, mọi chuyển trạng thái ghi nhật ký.
- Idempotency key cho mọi lệnh ghi tiền, chống trừ hai lần khi gọi lại.
- Không cho số dư âm; rút tiền kiểm tra ký quỹ khả dụng.

**Ký quỹ**
- Ký quỹ ban đầu = giá trị danh nghĩa / đòn bẩy. Mức ký quỹ = vốn chủ / ký quỹ đã dùng. Cảnh báo (margin call) và cắt lỗ cưỡng bức (stop-out) theo ngưỡng cấu hình.
- Tính bằng `Decimal`, có test với ví dụ tay và trường hợp biên.

**IB và hoa hồng**
- Cây IB nhiều tầng (bảng closure để truy vấn toàn bộ cấp dưới bằng một câu SQL).
- Hoa hồng tính theo khối lượng đã đóng, chia theo tầng với tỷ lệ cấu hình, tổng chia không vượt tỷ lệ gốc. Tính lại được từ dữ liệu lệnh (có thể chạy lại cho ra đúng kết quả cũ).
- Quy tắc phạm vi dữ liệu: IB chỉ thấy cấp dưới của mình, khách hàng chỉ thấy chính mình, nhân viên theo vai trò.

**Bảo mật**
- Mật khẩu Argon2, JWT ngắn hạn kèm refresh có thể thu hồi (lưu Redis), RBAC kiểm ở tầng dịch vụ chứ không chỉ ở giao diện.
- Nhật ký kiểm toán bất biến, giới hạn tốc độ, kiểm tra đầu vào bằng schema, bí mật chỉ qua biến môi trường, không đưa lên git.
- Ghi chú OWASP Top 10 đối chiếu từng mục trong tài liệu.

## 4. Các giai đoạn và tiêu chí hoàn thành

| GĐ | Nội dung | Xong khi |
|---|---|---|
| 0 | Dọn thư mục, monorepo, đưa `okx_scalper` vào `services/engine`; bot trên Hetzner chạy nguyên, không đụng | 26 test cũ pass, không đổi hành vi |
| 1 | **Tầng dữ liệu:** MySQL + Alembic, bảng nến chia phân vùng, `collector` (backfill + tăng dần), `ingest_runs`, kiểm tra chất lượng, nhập 38 file nến cũ | Số dòng và mã kiểm tra khớp file cũ; kiểm tra chất lượng bắt được lỗi cố tình chèn |
| 2 | Auth, RBAC, nhật ký kiểm toán, Redis session, rate limit | Test đăng nhập, thu hồi token, phân quyền |
| 3 | **CRM, cây IB, sổ cái, nạp/rút, ký quỹ, hoa hồng** (nghiệp vụ lõi) | Bộ test nghiệp vụ (số liệu tính tay khớp) |
| 4 | **Giao dịch mô phỏng:** danh mục hàng hoá và thông số hợp đồng, đặt lệnh, vị thế, lãi lỗ, margin call, stop-out | Kịch bản test: giá chạy ngược thì tài khoản bị stop-out đúng ngưỡng |
| 5 | Gateway Go: nguồn giá, WebSocket, SSE, Redis pub/sub | Test tải 1000 kết nối, đo độ trễ p95 |
| 6 | Web Next.js: cổng khách hàng và dashboard quản trị, bảng giá và biểu đồ trực tiếp, **chuẩn mobile theo mục 2a** | Playwright pass ở 4 mốc kích thước cho mọi luồng chính, không cuộn ngang, Lighthouse mobile đạt ngưỡng |
| 7 | **Module Tín hiệu (bot của bạn):** engine đọc qua `MarketData`, ghi tín hiệu và paper vào MySQL, hiện trên cổng khách hàng, Telegram thành một kênh phát | Cùng dữ liệu ra cùng tín hiệu với bot hiện tại (đối chiếu 140 lệnh backtest) |
| 8 | Docker Compose, Nginx, TLS, GitHub Actions, deploy Hetzner có rollback | `docker compose up` một lệnh, pipeline xanh |
| 9 | Tài liệu cho CV: README, sơ đồ, ADR, ảnh và GIF demo, dữ liệu mẫu | Người lạ chạy được trong 5 phút |

Thứ tự: dữ liệu trước (GĐ 1) vì mọi phần sau đọc từ đó. Nghiệp vụ lõi (GĐ 2 đến 4) đi trước giao diện và trước module bot, vì đó là thứ nhà tuyển dụng đánh giá. Mỗi giai đoạn xong và đạt tiêu chí mới sang giai đoạn sau; nếu thời gian ngắn, giữ module Tín hiệu (GĐ 7) ở mức tối thiểu và rút gọn gateway, web, nhưng không bỏ test của GĐ 1 đến 4.

## 5. Điểm cần quyết định hoặc rủi ro

1. **Dữ liệu hàng hoá (CME, ICE, LME):** không có nguồn miễn phí đáng tin ở đây (Yahoo và FRED đều hỏng khi thử). Thiết kế lớp nối dữ liệu có thể thay thế; nguồn thật dùng OKX (crypto) và MEXC (có hợp đồng vàng, bạc, bạch kim, paladi trong API công khai, cần xác minh thêm). Nói đúng như vậy trong CV, không gọi là dữ liệu CME.
2. **Go chưa cài trên máy:** build trong Docker, không bắt buộc cài.
3. **Khối lượng lớn:** đây là dự án nhiều tuần cho một người. Cần ưu tiên theo lát cắt dọc, và chấp nhận một số phần ở mức tối thiểu.
4. **Bot đang chạy thật trên Hetzner** phải giữ nguyên trong suốt quá trình; chỉ thay thế khi bản mới chạy song song và khớp kết quả.
5. **Chiến lược giao dịch** vẫn chỉ là giả thuyết (số liệu trong `okx_scalper/README.md`). Trong CV nên nhấn mạnh kỹ thuật hệ thống, không quảng cáo lợi nhuận.
6. **Repo công khai cho CV:** phải rà bí mật, lịch sử git, và quyết định có công khai logic chiến lược hay không.

## Bổ sung 21/12/2026: hướng dẫn đọc thêm
- Nguyên tắc nghiệp vụ, đồng bộ, trải nghiệm và quản lý: docs/NGHIEP_VU_VA_TRAI_NGHIEM.md
- Kế hoạch bảo mật toàn diện (giai đoạn B0 đến B6 gắn với các mốc): docs/KE_HOACH_BAO_MAT.md
- Hướng giao diện bảng giá: docs/KE_HOACH_TRIEN_KHAI.md mục 8
- Thêm vào kế hoạch: tài khoản demo (cấp tiền ảo qua bút toán từ quỹ demo), khoá API và giao dịch qua API (bot scalper là khách API trên tài khoản demo), job tin tức vĩ mô và báo cáo định kỳ, ECharts cho dashboard quản trị.

## Điều chỉnh 21/12/2026 (đợt hiện tại): terminal giao dịch demo
Ưu tiên đợt này: docs/DAC_TA_TERMINAL_DEMO.md (đăng nhập, tiền ảo, thị trường, terminal một mặt hàng hai kỳ hạn, engine kịch bản, chat phân tích đóng mặc định). CRM/IB, báo cáo, Telegram, lệnh nâng cao để sau. Gói T1 dữ liệu và API, T2 engine, T3 terminal web, T4 chat (sau T2).
