# web-v2: sàn giao dịch DEMO (Next.js 15)

Giao diện khách: đăng nhập, nhận tiền ảo (tối đa 10.000 USD), ví, bảng giá, terminal giao dịch. Toàn bộ là MÔ PHỎNG, không tiền thật, không nhập khoá sàn. Tên sản phẩm là một hằng `APP_NAME` trong `src/lib/config.ts`.

Chưa làm trong gói này: chat, khu nhân viên (`/staff` là trang giữ chỗ), CRM, báo cáo.

## Hai chế độ chạy (chỉ khác biến môi trường)

| Chế độ | Lệnh | Dữ liệu |
|---|---|---|
| Mẫu (mock) | `NEXT_PUBLIC_API_MOCK=1 pnpm dev` | Không cần backend. Mọi giá là DỮ LIỆU MẪU từ một ảnh chụp cố định (ghi chú "Dữ liệu mẫu" trên giao diện). Đăng nhập: email bất kỳ dạng đúng, mật khẩu bất kỳ. |
| API thật | `pnpm dev` (không đặt `NEXT_PUBLIC_API_MOCK`) | Gọi `/v1/*`. Next chuyển tiếp sang `API_INTERNAL_URL` (mặc định `http://localhost:8000`). Giá trực tiếp qua gateway WebSocket `NEXT_PUBLIC_GATEWAY_WS_URL` (mặc định `ws://localhost:8080/stream/ws`). |

Cổng dev: 3100 (`http://localhost:3100`). Ví dụ nối backend dựng bằng `docker-compose.platform.yml` với cổng khác:

```
API_INTERNAL_URL=http://localhost:8100 NEXT_PUBLIC_GATEWAY_WS_URL=ws://localhost:8180/stream/ws pnpm dev
```

Cách dựng backend (Docker, một lệnh) nằm ở `services/api/README.md` mục "Chạy cả nền tảng bằng Docker". Tài khoản thử: `client1@demo.test`, mật khẩu là `SEED_PASSWORD` bạn đặt khi dựng.

Build chạy thật: `pnpm build && pnpm start` (cổng 3100). Biến `NEXT_DIST_DIR=.next-build` cho phép build vào thư mục riêng để không đè lên server dev đang chạy. Sau `next build`, `tsconfig.json` và `next-env.d.ts` có thể bị Next sửa; hoàn nguyên bằng git nếu không định commit.

## Nạp tiền tài khoản Live (VNPay sandbox)

Ví có bộ chuyển Demo | Live khi khách có tài khoản `mode=live`. Tab Live gọi `/v1/payments/*` (cấu hình, tạo đơn, lịch sử); trang `/wallet/payment-result` chỉ lấy mã đơn từ URL rồi hỏi máy chủ (poll 2 giây, tối đa 30 giây), không dùng tham số URL để kết luận. Chế độ mock: đăng nhập `client2@demo.test` (tài khoản demo 1004 và Live 2001); `payment_url` trỏ tới cổng giả `/dev/fake-vnpay` (404 ở bản build production). Hợp đồng `TradingAccount` chưa có `mode`; thiếu thì giao diện coi là demo (không hiện nạp tiền). Chi tiết: `docs/reports/t8.md`.

## Kiểm tra

```
pnpm typecheck     # tsc --noEmit
pnpm lint          # eslint
pnpm test          # vitest
pnpm e2e           # Playwright (Chrome hệ thống), dữ liệu giả; dùng cổng PW_PORT (mặc định 3101, tự mở dev server nếu chưa có) để không đụng server dev 3100
pnpm lighthouse    # Lighthouse mobile, cần server production đang chạy (BASE=http://localhost:3103 node scripts/lighthouse.mjs, xem scripts/lighthouse.mjs)

# Với backend THẬT (cần server web không mock, ví dụ cổng 3102, và tài khoản seed):
REAL_WEB_URL=http://localhost:3102 REAL_EMAIL=client2@demo.test REAL_PASSWORD=<SEED_PASSWORD> npx playwright test -c playwright.real.config.ts
# (REAL_SYMBOL=BTC-USDT để chạy e2e/analysis-terminal.spec.ts với mã thật. Đăng nhập sai khoảng 5 lần thì khoá 15 phút.)
```

Ảnh chụp màn hình (1920x1080 và 390x844, sáng và tối) nằm ở `e2e-screenshots/`. Báo cáo: `docs/reports/t3.md`.

## Cấu trúc

```
src/app/            trang: /login /dashboard /markets /wallet /account /trade/[symbol] /staff, /api/session (cookie phiên), /dev/chart-klc (spike, không dùng trong sản phẩm)
src/components/     ui (Button, Badge, FlashPrice, Tabs...), layout (AppShell, DemoBar)
src/features/       account, market (bảng giá, chỉ số sợ hãi và tham lam), trade (terminal, sổ lệnh, ticket, biểu đồ), wallet
src/lib/api/        client có Idempotency-Key, hooks React Query, mock/ (chỉ nạp khi NEXT_PUBLIC_API_MOCK=1)
src/lib/live/       useLiveMarket (WebSocket gateway: tick, sổ lệnh, khớp lệnh)
src/lib/charts/     chỉ báo (đã kiểm với tests/fixtures/ohlcv), cấu hình biểu đồ
src/styles/         tokens.light.css, tokens.dark.css (một bộ khoá, cùng danh sách), globals.css
```

Giao diện mặc định tối, nút đổi sáng/tối ở thanh trên (lưu `localStorage["theme"]`). Màu chỉ lấy từ token; có test quét mã nguồn chặn mã màu cứng.

## Giới hạn đã biết

- Biểu đồ: Lightweight Charts 5. Cài đặt (khung giờ, chỉ báo) lưu `localStorage` theo từng trình duyệt. Mọi chỉ báo còn cờ `verified:false` cho tới khi Giám đốc kiểm. Công cụ vẽ theo registry (10 công cụ, gồm Vị thế Mua/Bán và đường lệnh nháp kéo được), lưu `localStorage`; kiến trúc trong `docs/DAC_TA_BIEU_DO.md` mục 4b. Spike KLineChart ở `/dev/chart-klc`, kết quả trong báo cáo.
- Thống kê 24h lấy từ trường ticker của API (`change_24h`, `high_24h`, `low_24h`, `volume_24h`); không có thì tính từ 24 nến giờ. Giá đánh dấu lấy `mark_price` của API, không có thì trung bình mua/bán. Biên giá lấy `price_band_min/max`, không có thì ước lượng ±5% phía khách.
- Các trường ticker trên `/v1/instruments` chưa nằm trong `contracts/openapi.yaml` (xem đề xuất trong báo cáo).
- Chế độ mock chỉ mô phỏng số liệu để thử giao diện; không thay cho kiểm với backend thật.
- Bảng giá lọc, sắp xếp, phân trang phía khách (110 hợp đồng); chưa dùng `?category=&q=&limit=&offset=` của API.
