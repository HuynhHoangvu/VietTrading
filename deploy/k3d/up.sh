#!/bin/sh
# Dựng cụm Kubernetes thử trên máy cá nhân rồi cài chart. Cần docker, k3d, helm, kubectl. Mở http://localhost:8080
#   SEED_PASSWORD=... sh deploy/k3d/up.sh        xoá: k3d cluster delete vt
set -eu
: "${SEED_PASSWORD:?đặt SEED_PASSWORD (mật khẩu tài khoản demo)}"
export MSYS_NO_PATHCONV=1 KUBECONFIG="${KUBECONFIG:-./k3d-vt.kubeconfig}"  # không đụng ~/.kube/config
docker build -q -t vt-api:dev -f services/api/Dockerfile .
docker build -q -t vt-collector:dev -f services/collector/Dockerfile .
docker build -q -t vt-gateway:dev services/gateway
docker build -q -t vt-web:dev web-v2
k3d cluster list vt > /dev/null 2>&1 || k3d cluster create vt --image rancher/k3s:v1.35.5-k3s1 --agents 1 --api-port 127.0.0.1:6550 \
  -p "127.0.0.1:8080:80@loadbalancer" --kubeconfig-update-default=false --kubeconfig-switch-context=false
k3d kubeconfig get vt > "$KUBECONFIG"
# k3d image import báo thành công nhưng bỏ sót ảnh do Docker mới build (kèm bản kê khai nhiều nền tảng), nên nạp thẳng vào từng node
for i in vt-api:dev vt-collector:dev vt-gateway:dev vt-web:dev; do
  for n in k3d-vt-server-0 k3d-vt-agent-0; do docker save --platform linux/amd64 "$i" | docker exec -i "$n" ctr -n k8s.io images import - > /dev/null; done
done
kubectl create namespace viettrading --dry-run=client -o yaml | kubectl apply -f -
kubectl -n viettrading get secret viettrading > /dev/null 2>&1 || kubectl -n viettrading create secret generic viettrading \
  --from-literal=MYSQL_ROOT_PASSWORD="$(openssl rand -hex 16)" --from-literal=MYSQL_PASSWORD="$(openssl rand -hex 16)" \
  --from-literal=JWT_SECRET="$(openssl rand -hex 32)" --from-literal=SEED_PASSWORD="$SEED_PASSWORD"
helm upgrade --install vt deploy/helm/viettrading -n viettrading -f deploy/k3d/values.yaml --wait --timeout 8m
kubectl -n viettrading get pods
