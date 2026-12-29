variable "name" {
  type    = string
  default = "viettrading"
}

variable "server_type" {
  type    = string
  default = "cx23"
}

variable "location" {
  type    = string
  default = "nbg1"
}

variable "ssh_public_key" {
  type        = string
  description = "Nội dung file .pub"
}

variable "admin_cidrs" {
  type        = list(string)
  description = "Địa chỉ được SSH vào, ví dụ [\"203.0.113.7/32\"]"

  validation {
    condition     = length(var.admin_cidrs) > 0 && !contains(var.admin_cidrs, "0.0.0.0/0") && !contains(var.admin_cidrs, "::/0")
    error_message = "Phải ghi rõ địa chỉ quản trị, không mở SSH cho cả Internet."
  }
}
