#!/bin/sh
# Sao lưu MySQL của stack compose ra file .sql.gz, giữ KEEP bản mới nhất. Không khoá bảng, chạy được khi hệ thống đang hoạt động.
#   PROJECT=vietrading BACKUP_DIR=/root/vt-backups sh scripts/backup.sh
# Hẹn giờ bằng cron:  0 */6 * * *  cd /opt/vietrading && BACKUP_DIR=/root/vt-backups sh scripts/backup.sh
set -eu
PROJECT=${PROJECT:-vietrading}; BACKUP_DIR=${BACKUP_DIR:-./backups}; KEEP=${KEEP:-14}
umask 077; mkdir -p "$BACKUP_DIR"
out="$BACKUP_DIR/$PROJECT-$(date -u +%Y%m%d-%H%M%S).sql.gz"; tmp="$out.tmp"
trap 'rm -f "$tmp"' EXIT

# mật khẩu lấy trong container, không hiện ở dòng lệnh của máy
docker exec "$PROJECT-mysql-1" sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD exec mysqldump -uroot --single-transaction --quick --routines --triggers --no-tablespaces "$MYSQL_DATABASE"' | gzip > "$tmp"
# sh không có pipefail: mysqldump chỉ ghi dòng này khi chạy trọn vẹn
gzip -dc "$tmp" | tail -n 1 | grep -q 'Dump completed' || { echo "LỖI: bản sao lưu bị cụt, không giữ" >&2; exit 1; }
mv "$tmp" "$out"

ls -1t "$BACKUP_DIR/$PROJECT"-*.sql.gz | tail -n "+$((KEEP + 1))" | while read -r f; do rm -f -- "$f"; done
docker exec "$PROJECT-redis-1" redis-cli hset jobs:last_success backup "$(date +%s)" > /dev/null || echo "CẢNH BÁO: không ghi được nhịp backup vào Redis" >&2
echo "$out ($(wc -c < "$out") byte)"
