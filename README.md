# VieTrading

**Sàn giao dịch phái sinh mô phỏng, kèm hệ thống quản lý khách hàng cho công ty môi giới.** Người dùng tập mua bán tiền số, vàng, dầu, cổ phiếu bằng tiền ảo trên biểu đồ giá thời gian thực; nhân viên công ty chăm sóc khách, duyệt nạp rút, trả hoa hồng và theo dõi rủi ro ở một khu làm việc riêng.

**Bản chạy thử: https://vietrading.vercel.app**

> **In English:** A full-stack simulated derivatives brokerage, built as a personal project. It has a real-time trading terminal, a double-entry ledger, and a back office (CRM, partner commissions, risk, compliance, support). Built with Next.js, FastAPI, Go, MySQL and Redis. Demo money only, no real trading.

## Tóm tắt cho nhà tuyển dụng

| | |
|---|---|
| Loại dự án | Dự án cá nhân, full-stack: giao diện web, API, dịch vụ giá, cơ sở dữ liệu, CI và triển khai |
| Bài toán | Một công ty môi giới cần nơi cho khách giao dịch và nơi cho nhân viên vận hành, dùng chung một sổ tiền |
| Công nghệ chính | TypeScript, Next.js, Python (FastAPI), Go, MySQL, Redis, Docker, GitHub Actions |
| Quy mô | Gần 500 test Python, 26 migration cơ sở dữ liệu, 16 vai trò người dùng |

Những việc đáng xem:

- **Tiền không được lệch.** Mọi biến động số dư ghi theo bút toán kép (ghi nợ và ghi có bằng nhau), tính bằng số thập phân. Bấm hai lần một lệnh không bị trừ tiền hai lần.
- **Giá chạy trực tiếp.** Dịch vụ viết bằng Go đẩy giá, nến và sổ lệnh tới trình duyệt qua WebSocket.
- **Phân quyền nhiều tầng.** Mỗi người chỉ thấy dữ liệu trong phạm vi của mình: cá nhân, nhóm, phòng, chi nhánh hoặc toàn hệ thống. Việc nhạy cảm cần hai người: người tạo không tự duyệt.
- **Dùng được cho người thật.** Song ngữ Việt và Anh, chạy trên máy tính, máy tính bảng và điện thoại.

## Người dùng làm được gì

**Khách hàng**

- Xem biểu đồ nến, thêm chỉ báo, vẽ đường phân tích.
- Đặt lệnh thị trường hoặc lệnh chờ, đặt sẵn chốt lời và cắt lỗ.
- Xem ví, sao kê, tin kinh tế, gửi hồ sơ xác minh danh tính và yêu cầu hỗ trợ.
- Đăng nhập bằng Google, bật xác thực hai bước.

**Nhân viên công ty**

- Theo dõi khách qua bảng kéo thả theo từng giai đoạn chăm sóc.
- Quản lý đối tác giới thiệu khách nhiều cấp (IB) và tính hoa hồng theo kỳ, có người duyệt.
- Duyệt nạp rút, đối soát sổ cái, theo dõi tài khoản sắp cháy.
- Quản lý sơ đồ tổ chức, sản phẩm, phí, nhật ký kiểm toán.

## Kiến trúc

```
Trình duyệt (Next.js) ──REST──> API (FastAPI) ──> MySQL
        │                          │
        └──WebSocket──> Gateway (Go) <── Redis pub/sub <── Collector, News, Reports (Python)
```

| Thư mục | Công nghệ | Vai trò |
|---|---|---|
| `web-v2/` | Next.js 15, TypeScript, Tailwind v4, TanStack Query, Lightweight Charts, ECharts | Giao diện khách hàng và nhân viên |
| `services/api/` | FastAPI, SQLAlchemy | Đăng nhập, lệnh, sổ cái, CRM, hoa hồng, báo cáo |
| `services/gateway/` | Go, Redis | Đẩy giá và tin tức qua WebSocket |
| `services/collector/` | Python | Đồng bộ nến và tin tức |
| `services/engine/analysis/` | Python | Vùng hỗ trợ, kháng cự, kịch bản giá |
| `libs/finance/` | Python | Bút toán kép, ký quỹ, lãi lỗ, phí |
| `db/`, `contracts/` | MySQL 8.4, OpenAPI | Migration và hợp đồng API |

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

Nút "Vào thử nhanh" ở trang đăng nhập cần `NEXT_PUBLIC_DEMO_ENTRY=1` và, ở máy chủ web, các biến `DEMO_CLIENT_*`, `DEMO_IB_*`, `DEMO_MANAGER_*`, `DEMO_ADMIN_*` (mỗi nhóm gồm `EMAIL` và `PASSWORD`; mật khẩu không đi xuống trình duyệt).

## Kiểm thử

```bash
pytest                                   # cần Docker (MySQL và Redis thật)
cd web-v2 && pnpm tsc --noEmit && pnpm eslint .
cd web-v2 && pnpm playwright test        # giao diện với dữ liệu giả
sh services/gateway/run-tests.sh         # Go: vet, race, Redis thật
```

GitHub Actions chạy kiểm tra Python, Go, web, quét bí mật và quét lỗ hổng ảnh Docker mỗi lần đẩy code. Mọi cổng xanh trên `main` thì đẩy ảnh lên GHCR, gắn tag theo commit.

## Vận hành

| Chủ đề | Bằng chứng trong repo |
|---|---|
| Đóng gói và chạy | [docker-compose.platform.yml](docker-compose.platform.yml): 12 service, healthcheck, thứ tự khởi động |
| CI và cổng bảo mật | [ci.yml](.github/workflows/ci.yml): test, gitleaks quét toàn bộ lịch sử, Trivy chặn lỗ hổng HIGH và CRITICAL đã có bản vá |
| Triển khai và quay lui | [deploy.sh](scripts/deploy.sh): kiểm checksum, sao lưu bản cũ, tự quay lui khi health check hỏng |
| Giám sát và cảnh báo | [OBSERVABILITY.md](docs/OBSERVABILITY.md): Prometheus, Grafana, Alertmanager, 8 cảnh báo có hướng dẫn xử lý, kết quả diễn tập. Chạy trên máy local |
| Sao lưu và phục hồi | [backup.sh](scripts/backup.sh), [restore_drill.sh](scripts/restore_drill.sh), số đo trong [RELIABILITY.md](docs/RELIABILITY.md) |
| SLO và sự cố | [RELIABILITY.md](docs/RELIABILITY.md), hai post-mortem trong [docs/postmortems](docs/postmortems) |

Chưa có: Kubernetes, hạ tầng dạng mã (Terraform, Ansible), gom log và trace tập trung, máy dự phòng.

## Đây là sản phẩm mô phỏng

Tiền là tiền ảo, lệnh chỉ khớp trong hệ thống, không có giấy phép môi giới và không đưa lệnh ra thị trường thật. Giá tham chiếu lấy từ API công khai của OKX và Yahoo Finance (chỉ đọc), ngoại hối là giá mô phỏng. **Đây không phải giá của CME, ICE, LME hay TOCOM.**

Giới hạn đã biết:

- Giá hàng hóa từ Yahoo trễ khoảng 15 phút.
- Gửi email cần cấu hình SMTP; chưa cấu hình thì chỉ ghi log.
- Phí cố định theo lô, chưa có funding; ngưỡng cần hai người duyệt 10.000 USD là giá trị tạm.
- Chỉ mục MySQL mới thêm chưa cho thấy cải thiện ở 1 triệu dòng với cửa sổ báo cáo 1 tháng ([số đo](docs/BAO_CAO_HIEU_NANG.md)).

## Tài liệu

[Mục lục tài liệu](docs/README.md) · [Ma trận quyền](docs/MA_TRAN_QUYEN.md) · [Báo cáo tổng hợp](docs/BAO_CAO_TONG_HOP.md)

Giấy phép: MIT.
