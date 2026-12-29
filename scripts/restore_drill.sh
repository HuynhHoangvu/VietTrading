#!/bin/sh
# Diễn tập phục hồi: nạp một bản sao lưu vào container MySQL TẠM, kiểm sổ cái, đo thời gian. Không đụng cơ sở dữ liệu đang chạy.
#   sh scripts/restore_drill.sh backups/vietrading-....sql.gz
set -eu
f=${1:?thiếu đường dẫn file .sql.gz}; [ -s "$f" ] || { echo "không có file $f" >&2; exit 1; }
c="vt-restore-drill-$$"; start=$(date +%s)
trap 'docker rm -fv "$c" > /dev/null 2>&1' EXIT
docker run -d --name "$c" -e MYSQL_ALLOW_EMPTY_PASSWORD=1 -e MYSQL_DATABASE=broker mysql:8.4 --skip-log-bin --default-time-zone=+00:00 --character-set-server=utf8mb4 > /dev/null
q() { docker exec "$c" mysql -h127.0.0.1 -uroot -N -e "$1" broker; }
i=0; until q 'SELECT 1' > /dev/null 2>&1; do i=$((i + 1)); [ $i -lt 60 ] || { echo "MySQL tạm không lên" >&2; exit 1; }; sleep 2; done
ready=$(date +%s)
gzip -dc "$f" | docker exec -i "$c" mysql -h127.0.0.1 -uroot broker
end=$(date +%s)
echo "bảng: $(q "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='broker'")"
for t in users trading_accounts orders positions ledger_transactions ledger_entries audit_log; do echo "$t: $(q "SELECT COUNT(*) FROM $t")"; done
bad=$(q 'SELECT COUNT(*) FROM v_unbalanced_transactions')
echo "giao dịch sổ cái lệch: $bad"
echo "dựng MySQL: $((ready - start)) giây, nạp dữ liệu: $((end - ready)) giây"
[ "$bad" = 0 ]
