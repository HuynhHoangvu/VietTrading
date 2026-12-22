-- Danh tính đăng nhập Google. Xem contracts/schema.sql (oauth_identities).
CREATE TABLE IF NOT EXISTS oauth_identities (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     BIGINT UNSIGNED NOT NULL,
  provider    VARCHAR(16)  NOT NULL,
  subject     VARCHAR(255) NOT NULL,
  email       VARCHAR(255) NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_oi_subject (provider, subject),
  KEY ix_oi_user (user_id),
  CONSTRAINT fk_oi_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
