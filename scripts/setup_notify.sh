#!/bin/sh
# Nhập khoá Telegram hoặc SMTP ngay trên máy chủ rồi gửi thử một tin. Khoá không hiện ra màn hình, không nằm trong lịch sử lệnh.
#   cd /opt/vietrading && sh scripts/setup_notify.sh telegram
#   cd /opt/vietrading && sh scripts/setup_notify.sh smtp
set -eu
PROJECT=${PROJECT:-vietrading}
[ -f .env ] || { echo "chạy trong thư mục có file .env" >&2; exit 1; }
umask 077; cp -p .env .env.bak
secret() { printf '%s: ' "$1" >&2; stty -echo; trap 'stty echo' EXIT INT; read -r v; stty echo; trap - EXIT INT; echo >&2; printf '%s' "$v"; }
ask() { printf '%s: ' "$1" >&2; read -r v; printf '%s' "$v"; }
# giá trị bọc nháy đơn để compose giữ nguyên ký tự $ và #
put() { case "$2" in *\'*) echo "$1 không được chứa dấu nháy đơn" >&2; exit 1;; esac; grep -v "^$1=" .env > .env.new || true; printf "%s='%s'\n" "$1" "$2" >> .env.new; chmod 600 .env.new; mv .env.new .env; }
tg() { printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$token" "$1" | curl -fsS -K - ; }  # qua stdin để token không lộ trong ps

case "${1:-}" in
telegram)
  token=$(secret 'Token của bot (lấy từ @BotFather)')
  tg getMe > /dev/null || { echo "Token sai" >&2; exit 1; }
  ask 'Mở bot trong Telegram, gửi cho nó một tin bất kỳ, rồi bấm Enter ở đây' > /dev/null
  chat=$(tg getUpdates | python3 -c 'import json,sys; u=[m["message"]["chat"]["id"] for m in json.load(sys.stdin)["result"] if "message" in m]; print(u[-1] if u else "")')
  [ -n "$chat" ] || { echo "Chưa thấy tin nào gửi tới bot, gửi rồi chạy lại" >&2; exit 1; }
  mkdir -p .secrets; printf '%s' "$token" > .secrets/telegram_bot_token
  chown -R 65534 .secrets; chmod 700 .secrets; chmod 400 .secrets/telegram_bot_token  # alertmanager chạy bằng uid 65534
  put TELEGRAM_CHAT_ID "$chat"
  docker compose -p "$PROJECT" -f docker-compose.platform.yml -f docker-compose.observability.yml -f docker-compose.server.yml --env-file .env up -d --no-deps --force-recreate alertmanager
  sleep 5
  docker exec "$PROJECT-alertmanager-1" amtool --alertmanager.url=http://localhost:9093 alert add alertname=ThuTelegram severity=info --annotation=summary='Tin thử, không phải sự cố' --annotation=runbook_url=- --end="$(date -u -d '+2 minutes' +%Y-%m-%dT%H:%M:%SZ)"
  echo "Trong khoảng 20 giây phải có tin trên Telegram. Không có: docker logs $PROJECT-alertmanager-1" ;;
smtp)
  put SMTP_HOST "$(ask 'Máy chủ SMTP (Gmail: smtp.gmail.com)')"
  put SMTP_PORT "$(ask 'Cổng (thường là 587)')"
  user=$(ask 'Tài khoản'); put SMTP_USER "$user"
  put SMTP_PASSWORD "$(secret 'Mật khẩu (Gmail: mật khẩu ứng dụng)')"
  from=$(ask 'Địa chỉ gửi đi (Enter = giống tài khoản)'); put SMTP_FROM "${from:-$user}"
  to=$(ask 'Gửi thư thử tới')
  docker compose -p "$PROJECT" -f docker-compose.platform.yml --env-file .env up -d --no-deps api
  sleep 5
  docker exec -e TO="$to" "$PROJECT-api-1" python -c 'import os,sys; from services.api.accountsec import mail; ok = mail.send(os.environ["TO"], "VietTrading: thư thử", "Nhận được thư này là phần gửi email đã chạy."); print("Đã gửi" if ok else "Gửi lỗi"); sys.exit(not ok)' ;;
*) echo "dùng: sh scripts/setup_notify.sh telegram|smtp" >&2; exit 2 ;;
esac
