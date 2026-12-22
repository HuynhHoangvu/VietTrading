-- Bảo mật tài khoản: TOTP 2FA, mã dùng một lần (quên mật khẩu, xác minh email, đổi email), cờ xác minh email.
ALTER TABLE users ADD COLUMN email_verified_at DATETIME(3) NULL AFTER status;

CREATE TABLE user_totp (
  user_id         BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  secret_enc      VARCHAR(255) NOT NULL,          -- Fernet(JWT_SECRET), không lưu rõ
  enabled_at      DATETIME(3) NULL,               -- NULL = đang thiết lập, chưa xác nhận mã
  last_step       BIGINT NOT NULL DEFAULT 0,      -- bước 30 giây đã dùng gần nhất: chặn dùng lại một mã
  recovery_hashes JSON NULL,                      -- sha256 các mã khôi phục còn lại
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_totp_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE auth_tokens (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    BIGINT UNSIGNED NOT NULL,
  kind       ENUM('reset','verify','email_change') NOT NULL,
  token_hash CHAR(64) NOT NULL,                   -- chỉ lưu băm, mã gốc chỉ nằm trong thư
  payload    VARCHAR(255) NULL,                   -- email_change: email mới
  expires_at DATETIME(3) NOT NULL,
  used_at    DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_at_hash (token_hash),
  KEY ix_at_user_kind (user_id, kind),
  CONSTRAINT fk_at_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
