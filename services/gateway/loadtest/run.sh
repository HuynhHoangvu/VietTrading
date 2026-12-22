#!/bin/sh
# Tải 1000 kết nối WebSocket trong Docker. Chạy từ thư mục gốc repo (Git Bash). Tham số: CONNS RATE DUR
set -e
CONNS=${1:-1000}; RATE=${2:-100}; DUR=${3:-20s}
N=gwload-$$
export MSYS_NO_PATHCONV=1
trap 'docker rm -f $N-gw $N-redis >/dev/null 2>&1; docker network rm $N >/dev/null 2>&1; docker rmi -f $N-img >/dev/null 2>&1' EXIT
SECRET=load-secret-not-real-0123456789
docker network create $N >/dev/null
docker run -d --rm --name $N-redis --network $N --network-alias redis redis:7-alpine >/dev/null
docker build -q -t $N-img services/gateway >/dev/null
docker run -d --rm --name $N-gw --network $N --network-alias gateway -e GATEWAY_JWT_SECRET=$SECRET \
  -e GATEWAY_REDIS_ADDR=redis:6379 -e GATEWAY_MAX_CONN_PER_USER=20 $N-img >/dev/null
sleep 2
echo "--- máy chạy Docker:"; docker info --format '{{.NCPU}} nhân, {{.MemTotal}} byte RAM'
docker run --rm --network $N -e GATEWAY_JWT_SECRET=$SECRET \
  -v "$(pwd)/services/gateway:/repo" -v gwmod:/go/pkg/mod -v gwbuild:/root/.cache/go-build -w /repo golang:1.23 \
  sh -c "ulimit -n 65536; go run ./loadtest -conns $CONNS -rate $RATE -dur $DUR"
echo "--- tài nguyên gateway sau tải:"; docker stats --no-stream --format '{{.CPUPerc}} CPU, {{.MemUsage}}' $N-gw
echo "--- tiến trình gateway chạy bằng UID:"; docker top $N-gw -eo uid,pid,args; docker inspect -f 'User={{.Config.User}} kích thước ảnh={{.Size}}' $N-img
