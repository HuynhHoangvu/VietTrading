# Độ tin cậy

Hệ thống chạy trên một máy, không có dự phòng nóng. Tài liệu này ghi mục tiêu, cách đo, và số đã đo thật trong diễn tập. Giám sát mới chạy trên máy local, nên chưa có số SLO dài ngày.

## SLO (mục tiêu 30 ngày)

| Dịch vụ | Chỉ số | Mục tiêu | Ngân sách lỗi |
|---|---|---|---|
| API | tỷ lệ request không trả 5xx | 99,5% | 0,5% số request |
| API | tỷ lệ request dưới 1 giây | 95% | 5% số request |
| Web, API, gateway | tỷ lệ lần hỏi thử thành công | 99,5% | khoảng 3 giờ 36 phút |
| Worker rủi ro | có vòng thành công trong 60 giây gần nhất | 99,9% | khoảng 43 phút |

Worker được đặt cao nhất vì nó cắt lỗ và stop out. Vì chỉ có một máy, không đặt mục tiêu 99,9% cho phần còn lại.

Truy vấn Prometheus (đang lưu 15 ngày, muốn tính đủ 30 ngày phải tăng thời gian lưu):

```promql
1 - sum(increase(http_requests_total{status=~"5..",route!~"/metrics|/v1/health"}[15d])) / sum(increase(http_requests_total{route!~"/metrics|/v1/health"}[15d]))
avg_over_time(probe_success[15d])
```

Hết ngân sách lỗi thì dừng thêm tính năng, chỉ sửa lỗi cho tới khi về lại mục tiêu.

## Sao lưu và phục hồi

| | Giá trị | Nguồn |
|---|---|---|
| RPO (mất tối đa bao nhiêu dữ liệu) | 6 giờ | Theo lịch cron đề xuất. Chưa cài cron trên server |
| Thời gian sao lưu | 6 giây, file 27 MB | Đo ngày 2026-12-29 trên dữ liệu local |
| RTO phần cơ sở dữ liệu | 31 giây: 13 giây dựng MySQL, 18 giây nạp | Đo ngày 2026-12-29 bằng `restore_drill.sh` trên dữ liệu local |

RTO trên chưa gồm thời gian dựng lại máy mới. Bản phục hồi có đủ 69 bảng, số dòng của người dùng, lệnh, vị thế và sổ cái khớp bản gốc, không có giao dịch sổ cái nào lệch.

```sh
BACKUP_DIR=/root/vt-backups sh scripts/backup.sh          # giữ 14 bản
sh scripts/restore_drill.sh /root/vt-backups/<file>.sql.gz  # nạp vào container tạm rồi xoá
```

Bản sao lưu nằm cùng máy với cơ sở dữ liệu. Hỏng cả máy thì mất cả hai: cần chép thêm ra nơi khác.

## Sự cố đã ghi lại

- [API trả 503 khi mở bảng giá](postmortems/2026-12-27-api-503-pool.md)
- [CI đỏ vì MySQL không khởi động được](postmortems/2026-12-23-ci-mysql.md)
