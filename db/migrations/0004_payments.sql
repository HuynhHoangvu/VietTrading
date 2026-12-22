-- Nạp tiền tài khoản live qua cổng thanh toán (VNPay sandbox). Xem services/api/payments/README.md.
-- Tiền chỉ vào sổ cái khi IPN đã ký đúng; mọi bút toán đi qua funding_requests (xem decide_funding).
CREATE TABLE IF NOT EXISTS payment_intents (
  id                 BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id            BIGINT UNSIGNED NOT NULL,
  account_id         BIGINT UNSIGNED NOT NULL,                 -- chỉ trading_accounts.mode = 'live'
  provider           ENUM('vnpay') NOT NULL DEFAULT 'vnpay',
  amount_vnd         BIGINT UNSIGNED NOT NULL,                 -- số tiền khách trả, đơn vị đồng
  fx_vnd_per_usd     DECIMAL(16,4) NOT NULL,                   -- tỷ giá chụp lúc tạo, không đổi sau đó
  amount_usd         DECIMAL(20,8) NOT NULL,                   -- số ghi sổ nếu thanh toán thành công
  status             ENUM('created','paid','failed','expired','cancelled') NOT NULL DEFAULT 'created',
  txn_ref            VARCHAR(40) NOT NULL,                     -- mã đơn gửi sang cổng (vnp_TxnRef), ngẫu nhiên không đoán được
  provider_txn_no    VARCHAR(40) NULL,                         -- mã giao dịch phía cổng
  response_code      VARCHAR(8) NULL,
  funding_request_id BIGINT UNSIGNED NULL,
  idempotency_key    VARCHAR(100) NOT NULL,
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at         DATETIME(3) NOT NULL,
  paid_at            DATETIME(3) NULL,
  UNIQUE KEY uq_pi_txn_ref (txn_ref),
  UNIQUE KEY uq_pi_idem (user_id, idempotency_key),
  KEY ix_pi_status (status, expires_at),
  KEY ix_pi_user (user_id, created_at),
  CONSTRAINT fk_pi_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_pi_acct FOREIGN KEY (account_id) REFERENCES trading_accounts(id),
  CONSTRAINT fk_pi_fr   FOREIGN KEY (funding_request_id) REFERENCES funding_requests(id),
  CONSTRAINT ck_pi_amount CHECK (amount_vnd > 0 AND amount_usd > 0 AND fx_vnd_per_usd > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Nhật ký mỗi lần nhận IPN hoặc trang trả về. Không lưu payload thô, thẻ hay thông tin cá nhân: chỉ băm.
CREATE TABLE IF NOT EXISTS payment_events (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  intent_id       BIGINT UNSIGNED NULL,                        -- NULL khi không tìm thấy đơn
  kind            ENUM('ipn','return') NOT NULL,
  signature_valid TINYINT(1) NOT NULL,
  outcome         VARCHAR(32) NOT NULL,                        -- credited | duplicate | bad_signature | unknown_order | amount_mismatch | expired | failed | ...
  payload_sha256  CHAR(64) NOT NULL,
  ip              VARCHAR(45) NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_pe_intent (intent_id, created_at),
  CONSTRAINT fk_pe_intent FOREIGN KEY (intent_id) REFERENCES payment_intents(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Người dùng hệ thống ký duyệt nạp tiền từ cổng (funding_requests.decided_by bắt buộc có). Không đăng nhập được:
-- status='locked' và băm mật khẩu không hợp lệ.
INSERT INTO users (email, password_hash, full_name, role, status)
SELECT 'payment-gateway@system.local', '!', 'Cổng thanh toán (hệ thống)', 'admin', 'locked'
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'payment-gateway@system.local');
