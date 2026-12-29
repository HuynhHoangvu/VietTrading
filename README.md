# VietTrading

**Sàn giao dịch phái sinh mô phỏng, kèm hệ thống quản lý khách hàng cho công ty môi giới.** Người dùng tập mua bán tiền số, vàng, dầu, cổ phiếu bằng tiền ảo trên biểu đồ giá thời gian thực; nhân viên công ty chăm sóc khách, duyệt nạp rút, trả hoa hồng và theo dõi rủi ro ở một khu làm việc riêng.

**Bản chạy thử: https://vietrading.vercel.app** (trang đăng nhập có 4 nút vào thử, không cần tạo tài khoản)

![Màn giao dịch của khách hàng](docs/images/giao-dich.png)

| Tổng quan của nhân viên | Báo cáo giao dịch |
|---|---|
| ![Tổng quan của nhân viên](docs/images/quan-tri-tong-quan.png) | ![Báo cáo giao dịch](docs/images/bao-cao-giao-dich.png) |

Khách và số liệu trong ảnh là dữ liệu mô phỏng.

> **In English:** A full-stack simulated derivatives brokerage, built as a personal project. It has a real-time trading terminal, a double-entry ledger, and a back office (CRM, partner commissions, risk, compliance, support). Built with Next.js, FastAPI, Go, MySQL and Redis. Operations are part of the project: CI with security gates, one-command deploy with automatic rollback, Prometheus/Grafana/Loki monitoring, tested backups, Terraform, Ansible and a Helm chart. Demo money only, no real trading.

## Tóm tắt cho nhà tuyển dụng

| | |
|---|---|
| Loại dự án | Dự án cá nhân, full-stack: giao diện web, API, dịch vụ giá, cơ sở dữ liệu, CI/CD, hạ tầng và giám sát |
| Bài toán | Một công ty môi giới cần nơi cho khách giao dịch và nơi cho nhân viên vận hành, dùng chung một sổ tiền |
| Công nghệ chính | TypeScript, Next.js, Python (FastAPI), Go, MySQL, Redis, Docker, GitHub Actions |
| Vận hành | Prometheus, Grafana, Loki, Terraform, Ansible, Kubernetes, Helm, nginx |
| Quy mô | Gần 500 test Python, 27 migration cơ sở dữ liệu, 16 vai trò người dùng |

Những việc đáng xem:

- **Tiền không được lệch.** Mọi biến động số dư ghi theo bút toán kép (ghi nợ và ghi có bằng nhau), tính bằng số thập phân. Bấm hai lần một lệnh không bị trừ tiền hai lần.
- **Giá chạy trực tiếp.** Dịch vụ viết bằng Go đẩy giá, nến và sổ lệnh tới trình duyệt qua WebSocket.
- **Phân quyền nhiều tầng.** Mỗi người chỉ thấy dữ liệu trong phạm vi của mình: cá nhân, nhóm, phòng, chi nhánh hoặc toàn hệ thống. Việc nhạy cảm cần hai người: người tạo không tự duyệt.
- **Vận hành có số đo.** Cảnh báo tới sau khoảng 2 phút rưỡi khi một dịch vụ chết, phục hồi cơ sở dữ liệu trong 31 giây, nâng cấp trên Kubernetes không rớt request nào ([chi tiết](#vận-hành)).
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
| `ops/` | Prometheus, Alertmanager, Grafana, Loki | Cấu hình giám sát, cảnh báo, dashboard, log |
| `infra/` | Terraform, Ansible | Tạo máy và cài đặt máy từ trắng |
| `deploy/` | Helm, k3d | Chart Kubernetes và cụm thử trên máy cá nhân |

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

```
git push ─> GitHub Actions: test, quét bí mật, quét lỗ hổng, kiểm hạ tầng ─> ảnh Docker trên GHCR
scripts/deploy.sh ─> Hetzner (Docker Compose, nginx, SSL) : kiểm checksum, sao lưu, health check, tự quay lui
vercel deploy ─> web
```

| Chủ đề | Có gì trong repo |
|---|---|
| CI/CD và bảo mật | [ci.yml](.github/workflows/ci.yml): test Python, Go, web; gitleaks quét toàn bộ lịch sử git; Trivy chặn lỗ hổng HIGH và CRITICAL đã có bản vá; chỉ đẩy ảnh đã quét, gắn tag theo commit |
| Triển khai | [deploy.sh](scripts/deploy.sh): một lệnh, tự quay lui khi health check hỏng |
| Giám sát | [OBSERVABILITY.md](docs/OBSERVABILITY.md): 5 dashboard Grafana, 8 cảnh báo có hướng dẫn xử lý, log tập trung tìm theo mã request |
| Hạ tầng dạng mã | [INFRASTRUCTURE.md](docs/INFRASTRUCTURE.md): Terraform cho Hetzner, Ansible dựng máy từ trắng |
| Kubernetes | [Chart Helm](deploy/helm/viettrading): tự tăng số bản theo tải, nâng cấp không gián đoạn, container không chạy bằng root |
| Sao lưu và sự cố | [RELIABILITY.md](docs/RELIABILITY.md): mục tiêu SLO, diễn tập phục hồi, [hai post-mortem](docs/postmortems) từ lỗi thật |

Kết quả đo ngày 2026-12-29 trên máy cá nhân:

| Bài thử | Kết quả |
|---|---|
| Tắt gateway, rồi tắt Redis | Cảnh báo sau 149 và 134 giây, tự báo hết sau 23 và 68 giây |
| Phục hồi MySQL từ bản sao lưu của server (3,5 triệu nến) | 51 giây, đủ 69 bảng, sổ cái không lệch |
| CI từ lúc đẩy code tới khi có kết quả | Từ 13 phút xuống khoảng 4 phút |
| Nâng cấp API và web trên Kubernetes khi đang có tải | 11.080 request, 0 lỗi |
| Tải nặng, xoá một pod giữa chừng | Tự tăng từ 2 lên 5 bản, 30.811 request, 0 lỗi |
| API danh sách sản phẩm, 8 người dùng cùng lúc (đo trên máy cá nhân) | p95 từ 1.333 ms xuống 74 ms |
| Chạy lại Ansible lần hai | Đổi 0 mục |

![Dashboard Tổng quan](docs/images/grafana-tong-quan.png)

**Đang chạy thật và mới chạy thử:** server thật dùng Docker Compose trên một máy, vì quy mô hiện tại chưa cần Kubernetes ([lý do](docs/INFRASTRUCTURE.md#vì-sao-production-dùng-compose-không-dùng-kubernetes)). Giám sát (Prometheus, Grafana, Alertmanager) và lịch sao lưu 6 giờ một lần đã bật trên server; log tập trung, Ansible và Kubernetes mới chạy thử trên máy cá nhân; Terraform mới tới bước `plan`.

## Đây là sản phẩm mô phỏng

Tiền là tiền ảo, lệnh chỉ khớp trong hệ thống, không có giấy phép môi giới và không đưa lệnh ra thị trường thật. Giá tham chiếu lấy từ API công khai của OKX và Yahoo Finance (chỉ đọc), ngoại hối là giá mô phỏng. **Đây không phải giá của CME, ICE, LME hay TOCOM.**

Giới hạn đã biết:

- Giá hàng hóa từ Yahoo trễ khoảng 15 phút.
- Gửi email cần cấu hình SMTP; chưa cấu hình thì chỉ ghi log.
- Phí cố định theo lô, chưa có funding; ngưỡng cần hai người duyệt 10.000 USD là giá trị tạm.
- Chỉ mục MySQL mới thêm chưa cho thấy cải thiện ở 1 triệu dòng với cửa sổ báo cáo 1 tháng ([số đo](docs/BAO_CAO_HIEU_NANG.md)).

## Tài liệu

[Mục lục tài liệu](docs/README.md) · [Ma trận quyền](docs/MA_TRAN_QUYEN.md) · [Báo cáo tổng hợp](docs/BAO_CAO_TONG_HOP.md) · [Giám sát](docs/OBSERVABILITY.md) · [Hạ tầng](docs/INFRASTRUCTURE.md) · [Độ tin cậy](docs/RELIABILITY.md)

Giấy phép: MIT.
