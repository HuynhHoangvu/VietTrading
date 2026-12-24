# VieTrading

Nền tảng giao dịch phái sinh **mô phỏng**: terminal giao dịch thời gian thực, sổ cái kế toán kép, CRM nhiều cấp IB, báo cáo tự động.

**Đây là sản phẩm mô phỏng.** Tiền là tiền ảo, lệnh chỉ khớp trong hệ thống, không có giấy phép môi giới và không đưa lệnh ra thị trường thật. Giá lấy từ API công khai của OKX và Yahoo Finance (trễ, chỉ đọc), **không phải giá CME, ICE, LME hay TOCOM**.

Bản chạy thử: https://vietrading.vercel.app

## Kiến trúc

```
Trình duyệt (Next.js) ──REST──> API (FastAPI) ──> MySQL
        │                          │
        └──WebSocket──> Gateway (Go) <── Redis pub/sub <── Collector, News, Reports (Python)
```

| Thư mục | Công nghệ | Vai trò |
|---|---|---|
| `web-v2/` | Next.js 15, TypeScript, Tailwind v4, TanStack Query, Lightweight Charts, ECharts | Terminal giao dịch, ví, khu nhân viên, báo cáo |
| `services/api/` | FastAPI, SQLAlchemy | Xác thực (JWT, Google OAuth, 2FA TOTP), lệnh, sổ cái, CRM, hoa hồng, tin tức, báo cáo |
| `services/gateway/` | Go, Redis | Đẩy giá, nến, sổ lệnh, tin tức qua WebSocket |
| `services/collector/` | Python | Đồng bộ nến và tin tức (RSS, lịch kinh tế) |
| `services/engine/analysis/` | Python | Pivot, hỗ trợ kháng cự, EMA, kịch bản giá |
| `libs/finance/` | Python | Bút toán kép, ký quỹ, lãi lỗ, phí (số thập phân, không dùng số thực) |
| `db/`, `contracts/` | MySQL 8.4, OpenAPI | Migration và hợp đồng API (nguồn sự thật) |

## Tính năng chính

- Terminal: biểu đồ nến, chỉ báo, công cụ vẽ, đặt lệnh thị trường/chờ, TP/SL, lệnh nháp kéo trên biểu đồ.
- Sổ cái bút toán kép: mọi giao dịch cân bằng, có test khẳng định; Idempotency-Key cho mọi thao tác tiền.
- Khu nhân viên: 16 vai trò nhiều quyền theo phạm vi (own, team, department, branch, network, all), cây tổ chức, pipeline CRM kéo thả, vòng đời IB và đổi cây có ngày hiệu lực, plan hoa hồng có phiên bản, hoa hồng theo kỳ có duyệt, quản lý sản phẩm và giới hạn rủi ro, sổ cái với điều chỉnh bốn mắt, hàng đợi sự kiện (outbox), KYC và tuân thủ, hỗ trợ có SLA. Giao diện song ngữ Việt/Anh, dùng được trên điện thoại và máy tính bảng.
- Tin tức vĩ mô và lịch kinh tế đẩy realtime; báo cáo giao dịch ngày/tuần, xuất CSV.
- Bảo mật tài khoản: 2FA TOTP, quên mật khẩu, xác minh và đổi email, xóa tài khoản.
- Hạ tầng: Docker Compose, GitHub Actions (Python, Go, web), script deploy có kiểm checksum, sao lưu và tự quay lại bản cũ khi lỗi.

## Chạy thử trên máy

Cần Docker và Node 20+ với pnpm.

```bash
cp .env.example .env     # đặt MYSQL_*, JWT_SECRET (từ 32 ký tự); khóa thật chỉ để trong .env
docker compose -f docker-compose.platform.yml --env-file .env up -d --build

cd web-v2 && pnpm install
API_INTERNAL_URL=http://localhost:8000 NEXT_PUBLIC_GATEWAY_WS_URL=ws://localhost:8080/stream/ws pnpm dev
```

Chỉ xem giao diện, không cần backend: `NEXT_PUBLIC_API_MOCK=1 pnpm dev` trong `web-v2`.

Đăng nhập Google, nạp VNPay sandbox và gửi email cần khóa riêng đặt trong `.env`; thiếu khóa thì các mục này tự tắt. Chi tiết: [docs/HUONG_DAN_ENV.md](docs/HUONG_DAN_ENV.md).

Nút "Vào thử nhanh" ở trang đăng nhập cần `NEXT_PUBLIC_DEMO_ENTRY=1` và, ở máy chủ web, `DEMO_CLIENT_EMAIL/PASSWORD`, `DEMO_IB_EMAIL/PASSWORD` (tài khoản demo; mật khẩu không đi xuống trình duyệt).

## Kiểm thử

```bash
pytest                                   # cần Docker (MySQL và Redis thật)
cd web-v2 && pnpm tsc --noEmit && pnpm eslint .
cd web-v2 && pnpm playwright test        # giao diện với dữ liệu giả
sh services/gateway/run-tests.sh         # Go: vet, race, Redis thật
```

## Giới hạn đã biết

- Mô phỏng hoàn toàn: không có LME, TOCOM; giá hàng hóa từ Yahoo trễ khoảng 15 phút.
- Chỉ mục MySQL mới thêm chưa cho thấy cải thiện ở 1 triệu dòng với cửa sổ báo cáo 1 tháng ([số đo](docs/BAO_CAO_HIEU_NANG.md)).
- Gửi email cần cấu hình SMTP; chưa cấu hình thì chỉ ghi log.
- Phí cố định theo lô, chưa có funding; ngưỡng bốn mắt 10.000 USD là giá trị tạm.

## Tài liệu

Mục lục ở [docs/README.md](docs/README.md). Ma trận quyền: [docs/MA_TRAN_QUYEN.md](docs/MA_TRAN_QUYEN.md). Báo cáo tổng hợp: [docs/BAO_CAO_TONG_HOP.md](docs/BAO_CAO_TONG_HOP.md).

Giấy phép: MIT.
