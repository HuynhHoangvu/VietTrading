#!/usr/bin/env bash
# Triển khai lên máy chủ Linux qua SSH: kiểm thử nhanh, đóng gói, kiểm checksum, sao lưu bản cũ, chép, dựng lại, kiểm sức khoẻ, TỰ ROLLBACK khi lỗi.
#   DEPLOY_HOST=1.2.3.4 scripts/deploy.sh [--skip-tests] [--services "api worker gateway"]
# Biến: DEPLOY_HOST (bắt buộc), DEPLOY_USER (root), DEPLOY_DIR (/opt/vietrading), DEPLOY_PROJECT (vietrading), HEALTH_URL (http://127.0.0.1:8100/v1/health trên máy chủ), SSH_OPTS.
# Bí mật (.env) nằm sẵn trên máy chủ, script KHÔNG chép hay in .env. Migration chỉ tiến, rollback chỉ khôi phục mã nguồn (xem docs).
set -euo pipefail
: "${DEPLOY_HOST:?đặt DEPLOY_HOST}"
USER_="${DEPLOY_USER:-root}"; DIR="${DEPLOY_DIR:-/opt/vietrading}"; PROJECT="${DEPLOY_PROJECT:-vietrading}"
HEALTH="${HEALTH_URL:-http://127.0.0.1:8100/v1/health}"; SSH_OPTS="${SSH_OPTS:--o BatchMode=yes -o StrictHostKeyChecking=accept-new}"
SERVICES="api worker candles reports outbox news gateway"; SKIP=0
while [ $# -gt 0 ]; do case "$1" in --skip-tests) SKIP=1;; --services) SERVICES="$2"; shift;; *) echo "tham số lạ: $1" >&2; exit 2;; esac; shift; done
cd "$(dirname "$0")/.."
ssh_() { ssh $SSH_OPTS "$USER_@$DEPLOY_HOST" "$@" </dev/null; }
TS="$(date +%Y%m%d-%H%M%S)"; PKG="$(mktemp -d)/vt-$TS.tgz"; REMOTE_PKG="/root/vt-$TS.tgz"; BACKUP="/root/backup-vt-$TS"
TARGETS="contracts db docker-compose.platform.yml docker-compose.observability.yml docker-compose.server.yml libs ops scripts services"

if [ "$SKIP" = 0 ]; then
  echo "== kiểm thử nhanh (hợp đồng, lược đồ, lõi tài chính)"
  python -X utf8 -m pytest -q tests/test_contracts.py tests/test_schema_mysql.py tests/test_finance_commission_cap.py 2>&1 | tail -3
fi

echo "== đóng gói"
tar --exclude=__pycache__ --exclude='*.pyc' -czf "$PKG" $TARGETS
LSUM="$(sha256sum "$PKG" | cut -d' ' -f1)"
scp $SSH_OPTS "$PKG" "$USER_@$DEPLOY_HOST:$REMOTE_PKG"
RSUM="$(ssh_ "sha256sum $REMOTE_PKG" | cut -d' ' -f1)"
[ "$LSUM" = "$RSUM" ] || { echo "checksum lệch, dừng (local $LSUM, remote $RSUM)" >&2; exit 1; }
echo "checksum khớp: $LSUM"

echo "== sao lưu bản cũ -> $BACKUP rồi chép"
ssh_ "set -e; cd $DIR; mkdir -p $BACKUP; for t in $TARGETS; do [ ! -e \$t ] || cp -a \$t $BACKUP/; done; tar -xzf $REMOTE_PKG"

UP="cd $DIR && docker compose -p $PROJECT -f docker-compose.platform.yml --env-file .env up -d --build $SERVICES"
healthy() { for _ in $(seq 1 40); do ssh_ "curl -fsS $HEALTH" 2>/dev/null | grep -q '"status":"ok"' && return 0; sleep 3; done; return 1; }

echo "== dựng lại: $SERVICES"
if ssh_ "$UP" && healthy; then
  # Giải nén thay file cấu hình nên lớp gắn no-targets.yml trong container đang chạy bị rớt: khởi động lại để gắn lại và nạp luật mới.
  ssh_ "docker restart $PROJECT-prometheus-1 >/dev/null 2>&1 || true"
  echo "== OK: $HEALTH báo ok. Bản sao lưu: $BACKUP"
  exit 0
fi
echo "!! lỗi hoặc không khoẻ, ROLLBACK mã nguồn về $BACKUP" >&2
ssh_ "set -e; cd $DIR; cp -a $BACKUP/. .; $UP" || echo "!! rollback dựng lại cũng lỗi, kiểm tra tay" >&2
healthy && echo "== đã rollback, hệ thống khoẻ" >&2 || echo "!! sau rollback vẫn không khoẻ" >&2
exit 1
