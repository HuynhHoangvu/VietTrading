# Giám sát hệ thống

Phạm vi: chạy trên một máy, bằng Docker Compose. Máy chủ dùng bản nhẹ hơn, xem mục Trên máy chủ.

```mermaid
flowchart LR
  worker & outbox & candles & news & reports -->|ghi giờ chạy thành công| redis[(Redis)]
  redis --> api
  mysql[(MySQL)] -->|đếm outbox| api
  api -->|/metrics| prom[Prometheus]
  gateway -->|/metrics| prom
  mysql --> mx[mysqld-exporter] --> prom
  redis --> rx[redis-exporter] --> prom
  node[node-exporter: CPU, RAM, đĩa] --> prom
  bb[blackbox-exporter: hỏi thử web, API, gateway, SSL] --> prom
  prom --> grafana[Grafana]
  logs[log mọi container] --> alloy[Alloy] --> loki[Loki] --> grafana
  prom -->|8 luật| am[Alertmanager] --> tg[Telegram]
```

## Chạy

1. Trong `.env`, đặt `GRAFANA_ADMIN_PASSWORD` và `MYSQL_EXPORTER_PASSWORD` (chỉ chữ và số).
2. Muốn nhận Telegram: tạo bot bằng @BotFather, ghi token vào file `.secrets/telegram_bot_token`, đặt `TELEGRAM_CHAT_ID` trong `.env`. Bỏ qua bước này thì hệ thống vẫn chạy, chỉ không gửi tin. Trên Linux, file phải cho uid 65534 đọc được.
3. Chạy:

```sh
docker compose -f docker-compose.platform.yml -f docker-compose.observability.yml --env-file .env up -d --build
```

| Trang | Địa chỉ |
|---|---|
| Grafana (user `admin`) | http://localhost:3001 |
| Prometheus, trạng thái target | http://localhost:9090/targets |
| Alertmanager | http://localhost:9093 |

Kiểm cấu hình sau khi sửa:

```sh
docker compose -f docker-compose.platform.yml -f docker-compose.observability.yml exec prometheus promtool check config /etc/prometheus/prometheus.yml
docker compose -f docker-compose.platform.yml -f docker-compose.observability.yml exec alertmanager amtool check-config /tmp/am.yml
```

URL public cần theo dõi nằm trong `ops/prometheus/public-targets.yml`.

## Trên máy chủ

Thêm file thứ ba `docker-compose.server.yml`: hạ mức RAM, bỏ mục hỏi thử container web (web nằm trên Vercel). Không bật Loki và Alloy. Trong `.env` đặt `GRAFANA_PORT` nếu cổng 3001 đã có người dùng.

```sh
F="-p vietrading -f docker-compose.platform.yml -f docker-compose.observability.yml -f docker-compose.server.yml --env-file .env"
docker compose $F run --rm --no-deps mysql-exporter-user
docker compose $F up -d --no-deps prometheus alertmanager grafana blackbox-exporter node-exporter redis-exporter mysqld-exporter
```

Mọi cổng chỉ mở ở 127.0.0.1. Xem Grafana từ máy mình qua SSH: `ssh -L 3002:127.0.0.1:3002 root@<địa chỉ server>` rồi mở http://localhost:3002.

Bật Telegram và email bằng một lệnh, script hỏi khoá, tự lưu và gửi thử:

```sh
cd /opt/vietrading
sh scripts/setup_notify.sh telegram
sh scripts/setup_notify.sh smtp
```

## Tìm log

Dashboard **Log** xem log của mọi service, giữ 7 ngày. API trả header `X-Correlation-ID` ở mỗi phản hồi và ghi mã đó (`cid=...`) vào mọi dòng log: dán mã vào ô tìm để thấy hết log của một request.

## Khi có cảnh báo

Lệnh dưới đây viết gọn `dc` thay cho `docker compose -f docker-compose.platform.yml -f docker-compose.observability.yml`.

### ServiceDown

Một dịch vụ không trả lời hơn 2 phút. Nhãn `job` và `instance` cho biết dịch vụ nào.

1. `dc ps -a` xem container có đang chạy không, `dc logs --tail 100 <service>` xem lỗi.
2. Container đã tắt: `dc up -d <service>`.
3. Riêng `api/v1/health`: API còn sống nhưng mất MySQL hoặc Redis. Sửa hai nơi đó trước.
4. Redis chết thì giá trực tiếp, đăng nhập và nhịp tiến trình nền đều dừng. Dữ liệu tiền nằm trong MySQL nên không mất.

### ApiErrorRateHigh

Hơn 5% request trả 5xx trong 5 phút. Ít người dùng thì một lỗi cũng đủ vượt ngưỡng, nên xem số request trước.

1. Dashboard API xem route nào lỗi, rồi `dc logs --tail 200 api`.
2. Lỗi 503 hàng loạt: xem kết nối MySQL so với trần ở dashboard MySQL và Redis.
3. Mới deploy xong thì quay về bản trước.

### ApiLatencyHigh

p95 trên 1 giây suốt 10 phút.

1. Dashboard API, ô "5 route chậm nhất".
2. Dashboard MySQL và Redis: câu lệnh chậm, chờ khoá dòng, kết nối gần trần.
3. CPU, RAM ở dashboard Tổng quan.

### DiskSpaceLow

Đĩa còn dưới 15%.

1. `docker system df` xem phần nào lớn.
2. `docker image prune` và `docker builder prune` xoá ảnh và cache không dùng. Không chạy `docker system prune --volumes`: lệnh đó có thể xoá dữ liệu MySQL.

### SslCertExpiringSoon

Chứng chỉ còn dưới 14 ngày. Trang trên Vercel: xem mục Domains của dự án. Trang sau nginx: `certbot renew --dry-run` rồi `certbot renew`.

### BackgroundJobLate

Một tiến trình nền quá 3 chu kỳ chưa chạy xong lần nào (ngưỡng thấp nhất 60 giây).

| Tên | Chu kỳ | Dừng thì sao |
|---|---|---|
| worker | 1 giây | Không khớp lệnh chờ, không cắt lỗ, không stop out. Xử lý ngay |
| outbox | 5 giây | Hoa hồng và đồng bộ CRM chờ, không mất |
| candles | 2 phút | Biểu đồ thiếu nến mới, tự nạp bù khi chạy lại |
| news | 10 phút | Tin cũ |
| reports | 1 giờ | Thiếu báo cáo ngày, tự tạo khi chạy lại |

`dc logs --tail 100 <tên>`, sửa nguyên nhân, `dc restart <tên>`.

### OutboxBacklog

Hơn 100 việc chờ suốt 10 phút.

1. `dc logs --tail 100 outbox`. Outbox không chạy thì bật lại, hàng đợi tự rút.
2. Vẫn chạy mà không rút: tìm việc thử lại nhiều lần:
   `SELECT event_type, attempts, last_error FROM outbox_events WHERE status = 'pending' ORDER BY attempts DESC LIMIT 10;`

### BackupStale

Hơn 26 giờ chưa có bản sao lưu nào thành công. Chưa từng chạy thì cảnh báo cũng kêu.

1. Chạy tay `sh scripts/backup.sh` để xem lỗi, kiểm `crontab -l` và chỗ trống trên đĩa.
2. Sau khi sửa, kiểm bản mới bằng `sh scripts/restore_drill.sh <file>`.

## Diễn tập

Ngày 2026-12-29, trên máy local, đo từ lúc gõ lệnh dừng hoặc bật lại (giờ UTC). Luật chờ 2 phút mới kêu để không báo động khi khởi động lại bình thường.

| Dừng | Lúc dừng | Prometheus báo | Alertmanager nhận | Bật lại | Hết cảnh báo |
|---|---|---|---|---|---|
| gateway | 04:47:24 | 04:49:52 (+149 giây) | 04:49:54 (+151 giây) | 04:50:29 | 04:50:51 (+23 giây) |
| redis | 04:50:52 | 04:53:05 (+134 giây) | 04:53:07 (+136 giây) | 04:53:42 | 04:54:50 (+68 giây) |

- Tắt Redis làm cả API chuyển sang `degraded`. Alertmanager chỉ gửi cảnh báo Redis, không gửi thêm cảnh báo API, đúng như luật gộp.
- Tin Telegram báo lỗi và báo hồi phục đã thử với một máy chủ Telegram giả. Chưa thử với bot thật.
- Diễn tập cho thấy `candles` mất gần 5 phút để nạp lại sau khởi động, nên chu kỳ dự kiến được đặt 2 phút (báo động sau 6 phút) để tránh báo động giả.

![Dashboard Tổng quan](images/grafana-tong-quan.png)
![Dashboard API](images/grafana-api.png)

## Giới hạn

- Prometheus nằm cùng máy với hệ thống. Cả máy chết thì không có cảnh báo nào được gửi: cần thêm một dịch vụ kiểm tra từ bên ngoài.
- Trên Docker Desktop, node-exporter đo máy ảo Linux của Docker, không đo Windows.
- Bộ đếm HTTP nằm trong bộ nhớ của một tiến trình uvicorn. Tăng `--workers` thì phải đổi cách gom số.
- Redis chết thì không đọc được nhịp tiến trình nền, chỉ còn cảnh báo ServiceDown của Redis.
- Alloy đọc `docker.sock`, tức có quyền như root trên máy. Chỉ dùng trên máy local.
- Chưa có distributed tracing: API là một service chính, mã tương quan trong log đủ để lần theo một request.
- `/metrics` không có mật khẩu. Web chỉ chuyển tiếp `/v1/*`, nginx trên server chỉ mở `/v1/` và `/stream/`, nên đường này không ra Internet. Thêm proxy mới thì phải giữ điều đó.
- `candles` đã ghi nhịp khi có ít nhất một mã OKX lấy được nến, nên một mã hỏng riêng lẻ chỉ thấy trong log.
