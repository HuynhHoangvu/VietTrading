# VieTrading: nền tảng giao dịch phái sinh mô phỏng

> **EN:** A simulated derivatives brokerage platform (demo money only): FastAPI + MySQL double-entry ledger, Go price gateway, Next.js trading terminal with candlestick charts, indicators, drawing tools and a rule-based analysis engine. No real trading, no real money.

**Đây là sản phẩm mô phỏng.** Tiền là tiền ảo, lệnh chỉ khớp trong hệ thống này, không có giấy phép môi giới, không đưa lệnh ra thị trường thật. Giá tham chiếu lấy từ API công khai của OKX (chỉ đọc) hoặc do chúng tôi mô phỏng, **không phải giá CME, ICE, LME hay NASDAQ**. Cổ phiếu, chỉ số, vàng, dầu là hợp đồng vĩnh cửu của OKX bám theo tài sản gốc. Ngoại hối là giá mô phỏng neo tỷ giá ngày của ECB.

## Có gì bên trong

| Phần | Công nghệ | Việc làm |
|---|---|---|
| `web-v2/` | Next.js 15, TypeScript, Tailwind v4, Lightweight Charts | Terminal giao dịch, thị trường, ví, đăng nhập, đăng ký |
| `services/api/` | FastAPI, SQLAlchemy | Xác thực (JWT, Google OAuth + PKCE), đặt lệnh, sổ cái, nạp tiền VNPay sandbox, phân tích |
| `services/gateway/` | Go | Giá trực tiếp từ nhiều nguồn qua WebSocket |
| `services/collector/` | Python | Đồng bộ nến định kỳ, nguồn OKX / Binance / Bybit (đối chiếu), FX mô phỏng |
| `services/engine/analysis/` | Python | Pivot, vùng hỗ trợ kháng cự, EMA, kịch bản (chờ, kích hoạt, vô hiệu) |
| `db/`, `contracts/` | MySQL 8.4, OpenAPI | Schema, migration, hợp đồng API là nguồn sự thật |
| `libs/finance/` | Python | Bút toán kép, ký quỹ, lãi lỗ, phí (số thập phân, không dùng số thực) |

Điểm chính: sổ cái bút toán kép (mọi giao dịch cân bằng, có test khẳng định), Idempotency-Key cho mọi thao tác tiền, mỗi hợp đồng chỉ lấy giá và nến từ đúng một nguồn, chỉ báo chỉ hiển thị khi đã đối chiếu hai nguồn độc lập.

## Ảnh chụp

| | |
|---|---|
| ![Đăng ký](docs/screenshots/tong-quan/01b-dang-ky.png) | ![Thị trường ngoại hối](docs/screenshots/tong-quan/04-thi-truong-ngoai-hoi.png) |
| ![Kịch bản giá](docs/screenshots/tong-quan/07-giao-dich-xrp-ve-kich-ban.png) | ![Ví live](docs/screenshots/tong-quan/13b-vi-live-0d.png) |

## Chạy thử trên máy

Cần Docker và Node 20+ với pnpm.

```bash
cp .env.example .env            # đặt MYSQL_*, JWT_SECRET (>= 32 ký tự); khoá thật chỉ để trong .env, không commit
docker compose -f docker-compose.platform.yml --env-file .env up -d --build
# seed chạy một lần: tạo tài khoản demo (mật khẩu lấy từ SEED_PASSWORD hoặc được in ra một lần)

cd web-v2 && pnpm install
API_INTERNAL_URL=http://localhost:8000 NEXT_PUBLIC_GATEWAY_WS_URL=ws://localhost:8080/stream/ws pnpm dev
```

Chỉ muốn xem giao diện, không cần backend: `NEXT_PUBLIC_API_MOCK=1 pnpm dev` trong `web-v2` (dữ liệu mẫu, có ghi chú trên giao diện).

Đăng nhập Google và nạp tiền VNPay sandbox cần khoá của riêng bạn đặt trong `.env`; không có khoá thì hai mục này tự tắt (xem `services/api/payments/README.md`).

## Kiểm thử

```bash
pytest                          # cần Docker (MySQL và Redis thật, không dùng bản giả)
cd web-v2 && pnpm vitest run && pnpm tsc --noEmit && pnpm eslint .
cd web-v2 && pnpm playwright test   # giao diện, chạy với dữ liệu giả
cd services/gateway && ./run-tests.sh
```

## Giới hạn đã biết (nói thẳng)

- Khu nhân viên (duyệt nạp rút, cây IB, rủi ro) có backend nhưng giao diện còn đang làm.
- Ngoại hối: 4 cặp định giá USD đặt lệnh được; 6 cặp còn lại đang tạm dừng vì engine chưa quy đổi lãi lỗ khi đồng định giá khác USD.
- Chưa xác minh email, quên mật khẩu, xác thực hai bước.
- Phí cố định theo lô, chưa có funding, chưa kiểm giờ giao dịch trong engine.

Báo cáo đầy đủ, kèm mức chắc chắn của từng mục: [`docs/BAO_CAO_TONG_HOP.md`](docs/BAO_CAO_TONG_HOP.md). Ma trận quyền: [`docs/MA_TRAN_QUYEN.md`](docs/MA_TRAN_QUYEN.md).
