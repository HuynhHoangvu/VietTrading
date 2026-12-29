# Hạ tầng

## Vì sao production dùng Compose, không dùng Kubernetes

Hệ thống thật chạy trên một máy, ít người dùng. Docker Compose đủ: dựng nhanh, tốn ít RAM, sự cố dễ tìm. Kubernetes trên một máy không cho thêm khả năng chịu lỗi, vì máy chết thì cả cụm chết, mà lại thêm phần phải vận hành.

Chart Helm trong repo là để sẵn sàng khi cần nhiều máy, và đã chạy thử trên cụm k3d ở máy cá nhân. Nên chuyển khi có một trong các dấu hiệu: một máy không đủ sức cho giờ cao điểm, cần nâng cấp không gián đoạn thường xuyên, hoặc nhiều nhóm cùng triển khai.

## Terraform: `infra/terraform`

Khoá SSH, tường lửa và một máy chủ Hetzner. SSH chỉ mở cho địa chỉ quản trị, đặt `0.0.0.0/0` thì bị từ chối. Máy có khoá chống xoá vì MySQL nằm trên đĩa của nó.

```sh
cd infra/terraform && export HCLOUD_TOKEN=... && terraform init
terraform plan -var "ssh_public_key=$(cat ~/.ssh/id_ed25519.pub)" -var 'admin_cidrs=["203.0.113.7/32"]'
```

Mới chạy `validate` và `plan` (3 tài nguyên). Chưa `apply`, vì tạo máy sẽ mất tiền. Máy production hiện tại dựng tay, chưa đưa vào Terraform.

## Ansible: `infra/ansible`

Biến máy Ubuntu trắng thành máy chạy VietTrading: Docker, nginx, tường lửa, tắt SSH bằng mật khẩu, tự cập nhật bản vá, chứng chỉ SSL, chạy service, lịch sao lưu 6 giờ một lần.

```sh
cd infra/ansible && cp inventory.example.ini inventory.ini
ansible-playbook site.yml -e domain=api.example.com -e certbot_email=you@example.com -e @secrets.yml --ask-vault-pass
```

Đã thử ngày 2026-12-29 trên container Ubuntu 24.04 trắng: lần đầu dựng xong, lần hai đổi 0 mục. Chưa thử phần lấy chứng chỉ SSL và phần chạy ứng dụng (nhãn `tls`, `app`), vì cần tên miền và máy thật.

## Kubernetes: `deploy/helm/viettrading`

```sh
SEED_PASSWORD=... sh deploy/k3d/up.sh   # dựng cụm hai node trên máy cá nhân, mở http://localhost:8080
```

- API từ 2 đến 5 bản theo CPU, luôn còn ít nhất một bản khi bảo trì node.
- `worker` đúng một bản, dừng bản cũ rồi mới chạy bản mới, để không có hai vòng cắt lỗ cùng lúc.
- Migration chạy trước mỗi pod API, có khoá trong MySQL nên nhiều pod khởi động cùng lúc vẫn an toàn.
- Container của dự án không chạy bằng root, bỏ hết quyền đặc biệt; API, gateway và tiến trình nền có hệ thống file chỉ đọc.
- Bí mật nằm trong Secret tạo riêng, chart không chứa.
- MySQL và Redis trong chart chỉ để thử, không có dự phòng.

Kết quả thử ngày 2026-12-29 trên k3d, hai node trong cùng một máy:

| Bài thử | Kết quả |
|---|---|
| Thay toàn bộ pod API và web khi có 8 luồng gọi liên tục | 11.080 request, 0 lỗi, p95 54 ms, thay xong trong 17 giây |
| Tải nặng 60 luồng | Tự tăng từ 2 lên 5 bản trong khoảng 40 giây. 30.811 request, 0 lỗi, p95 1,2 giây |
| Xoá một pod API giữa lúc tải nặng | Không request nào lỗi |
| Nâng cấp bằng ảnh không tồn tại | Tự quay về bản trước, API vẫn trả lời |

p95 tăng ở bài 60 luồng vì 5 bản API đã dùng hết phần CPU định trước và cả cụm nằm chung một máy. Khi nâng cấp hỏng, tiến trình nền dừng tới lúc quay lui xong vì chúng không chạy song song hai bản.
