# Máy Hetzner cho VietTrading: khoá SSH, tường lửa, một máy chủ. Phần mềm trên máy do infra/ansible lo.
# Mới chạy validate và plan, CHƯA từng apply. Máy production hiện tại dựng tay, không do file này quản.
terraform {
  required_version = ">= 1.9"
  required_providers {
    hcloud = {
      source  = "hetznercloud/hcloud"
      version = "~> 1.72"
    }
  }
}

provider "hcloud" {} # token đọc từ biến môi trường HCLOUD_TOKEN

resource "hcloud_ssh_key" "admin" {
  name       = "${var.name}-admin"
  public_key = var.ssh_public_key
}

resource "hcloud_firewall" "web" {
  name = "${var.name}-web"

  rule {
    description = "SSH, chỉ từ địa chỉ quản trị"
    direction   = "in"
    protocol    = "tcp"
    port        = "22"
    source_ips  = var.admin_cidrs
  }

  dynamic "rule" {
    for_each = ["80", "443"]
    content {
      description = "HTTP(S)"
      direction   = "in"
      protocol    = "tcp"
      port        = rule.value
      source_ips  = ["0.0.0.0/0", "::/0"]
    }
  }
}

resource "hcloud_server" "app" {
  name         = var.name
  server_type  = var.server_type
  location     = var.location
  image        = "ubuntu-24.04"
  ssh_keys     = [hcloud_ssh_key.admin.id]
  firewall_ids = [hcloud_firewall.web.id]
  backups      = true

  delete_protection  = true # MySQL nằm trên đĩa máy này
  rebuild_protection = true

  lifecycle {
    ignore_changes = [image, ssh_keys] # đổi hai mục này sẽ dựng lại máy và mất dữ liệu
  }
}

output "ipv4" {
  value = hcloud_server.app.ipv4_address
}
