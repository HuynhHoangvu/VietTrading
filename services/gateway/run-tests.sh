#!/bin/sh
# Chạy toàn bộ kiểm tra trong Docker: vet, test -race với Redis thật. Chạy từ thư mục gốc repo (Git Bash).
set -e
N=gwtest-$$
export MSYS_NO_PATHCONV=1
trap 'docker rm -f $N-redis >/dev/null 2>&1; docker network rm $N >/dev/null 2>&1' EXIT
docker network create $N >/dev/null
docker run -d --rm --name $N-redis --network $N redis:7-alpine >/dev/null
docker run --rm --network $N --name $N-go -e TEST_REDIS_ADDR=$N-redis:6379 \
  -v "$(pwd)/services/gateway:/repo/services/gateway" -v "$(pwd)/contracts:/repo/contracts:ro" \
  -v gwmod:/go/pkg/mod -v gwbuild:/root/.cache/go-build -w /repo/services/gateway golang:1.23 \
  sh -c 'gofmt -l . ; go vet ./... && go test -race -count=1 -v ./...'
