-- Lược đồ MySQL 8.0+ của nền tảng. HỢP ĐỒNG dùng chung: gói nào cũng đọc, chỉ đổi qua người nghiệm thu.
-- Quy ước: giờ UTC; tiền DECIMAL(20,8) (không dùng số thực); giá DECIMAL(24,10); khoá chính BIGINT UNSIGNED.
-- Số dư KHÔNG lưu thành cột: là SUM(ledger_entries.amount). Bảng sổ cái và nhật ký kiểm toán chỉ thêm, không sửa, không xoá (trigger chặn).

SET NAMES utf8mb4;
SET sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO';

-- ============ Danh tính, phân quyền, kiểm toán ============
CREATE TABLE users (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email         VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,             -- Argon2id
  full_name     VARCHAR(255) NOT NULL,
  phone         VARCHAR(32)  NULL,
  role          ENUM('admin','manager','ib','client') NOT NULL,
  status        ENUM('active','locked','closed') NOT NULL DEFAULT 'active',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_users_email (email),
  KEY ix_users_role_status (role, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE audit_log (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_user_id BIGINT UNSIGNED NULL,
  action        VARCHAR(64)  NOT NULL,             -- vd. funding.approve, auth.login_failed
  entity_type   VARCHAR(64)  NOT NULL,
  entity_id     VARCHAR(64)  NOT NULL,
  ip            VARCHAR(45)  NULL,
  detail        JSON NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_audit_entity (entity_type, entity_id, created_at),
  KEY ix_audit_actor (actor_user_id, created_at),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ CRM và cây IB ============
CREATE TABLE client_profiles (
  user_id     BIGINT UNSIGNED PRIMARY KEY,
  ib_user_id  BIGINT UNSIGNED NULL,                -- IB trực tiếp giới thiệu khách này
  kyc_status  ENUM('none','pending','verified','rejected') NOT NULL DEFAULT 'none',
  risk_level  ENUM('low','medium','high') NOT NULL DEFAULT 'medium',
  note        TEXT NULL,
  CONSTRAINT fk_cp_user FOREIGN KEY (user_id)    REFERENCES users(id),
  CONSTRAINT fk_cp_ib   FOREIGN KEY (ib_user_id) REFERENCES users(id),
  KEY ix_cp_ib (ib_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Mỗi IB là một nút. rebate_per_lot = mức hoa hồng mỗi lot mà nút này được hưởng từ đường lên của mình.
-- Hoa hồng chênh lệch: IB nhận (rebate của mình) - (rebate của cấp dưới trực tiếp trên nhánh có phát sinh giao dịch). Dịch vụ phải giữ child.rebate <= parent.rebate.
CREATE TABLE ib_nodes (
  user_id        BIGINT UNSIGNED PRIMARY KEY,
  parent_user_id BIGINT UNSIGNED NULL,
  rebate_per_lot DECIMAL(20,8) NOT NULL,
  CONSTRAINT fk_ibn_user   FOREIGN KEY (user_id)        REFERENCES users(id),
  CONSTRAINT fk_ibn_parent FOREIGN KEY (parent_user_id) REFERENCES users(id),
  CONSTRAINT ck_ibn_rebate CHECK (rebate_per_lot >= 0),
  CONSTRAINT ck_ibn_self   CHECK (parent_user_id IS NULL OR parent_user_id <> user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Bảng closure: mọi cặp (tổ tiên, hậu duệ), kể cả (x, x, 0). Một câu SQL lấy toàn bộ cấp dưới.
CREATE TABLE ib_closure (
  ancestor_id   BIGINT UNSIGNED NOT NULL,
  descendant_id BIGINT UNSIGNED NOT NULL,
  depth         INT UNSIGNED NOT NULL,
  PRIMARY KEY (ancestor_id, descendant_id),
  KEY ix_ibc_desc (descendant_id, depth),
  CONSTRAINT fk_ibc_a FOREIGN KEY (ancestor_id)   REFERENCES ib_nodes(user_id),
  CONSTRAINT fk_ibc_d FOREIGN KEY (descendant_id) REFERENCES ib_nodes(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Hợp đồng hàng hoá ============
CREATE TABLE instruments (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  symbol           VARCHAR(32)  NOT NULL,          -- vd. XAU-USD
  name             VARCHAR(128) NOT NULL,
  grp              ENUM('metal','energy','agri','crypto','index','equity','fx') NOT NULL,
  quote_currency   CHAR(3)      NOT NULL DEFAULT 'USD',
  contract_size    DECIMAL(20,8) NOT NULL,         -- đơn vị hàng hoá trong 1 lot
  tick_size        DECIMAL(24,10) NOT NULL,
  price_decimals   TINYINT UNSIGNED NOT NULL,
  qty_step         DECIMAL(20,8) NOT NULL DEFAULT 0.01,
  min_qty          DECIMAL(20,8) NOT NULL DEFAULT 0.01,
  max_qty          DECIMAL(20,8) NOT NULL DEFAULT 100,
  margin_rate      DECIMAL(8,6)  NOT NULL,         -- ký quỹ ban đầu theo giá trị danh nghĩa (0.05 = 5%)
  maintenance_rate DECIMAL(8,6)  NOT NULL,
  commission_per_lot DECIMAL(20,8) NOT NULL DEFAULT 0, -- phí thu của khách mỗi lot mỗi chiều
  trading_hours    JSON NULL,
  price_source     ENUM('okx','mexc','sim') NOT NULL,
  source_symbol    VARCHAR(64) NOT NULL,
  status           ENUM('active','halted','delisted') NOT NULL DEFAULT 'active',
  UNIQUE KEY uq_instr_symbol (symbol),
  CONSTRAINT ck_instr_size   CHECK (contract_size > 0 AND tick_size > 0),
  CONSTRAINT ck_instr_margin CHECK (margin_rate > 0 AND margin_rate <= 1 AND maintenance_rate > 0 AND maintenance_rate <= margin_rate),
  CONSTRAINT ck_instr_qty    CHECK (min_qty > 0 AND max_qty >= min_qty AND qty_step > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Sổ cái bút toán kép ============
CREATE TABLE ledger_accounts (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_user_id BIGINT UNSIGNED NULL,              -- NULL = tài khoản của nền tảng
  kind          ENUM('client_cash','ib_wallet','platform_clearing','platform_fees','platform_pnl') NOT NULL,
  currency      CHAR(3) NOT NULL DEFAULT 'USD',
  UNIQUE KEY uq_la_owner_kind (owner_user_id, kind, currency),
  CONSTRAINT fk_la_owner FOREIGN KEY (owner_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE ledger_transactions (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  idempotency_key VARCHAR(100) NOT NULL,           -- chống ghi hai lần khi gọi lại
  kind            ENUM('deposit','withdrawal','pnl_settle','fee','commission_payout','adjustment') NOT NULL,
  ref_type        VARCHAR(32) NULL,
  ref_id          BIGINT UNSIGNED NULL,
  description     VARCHAR(255) NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_lt_idem (idempotency_key),
  KEY ix_lt_ref (ref_type, ref_id),
  CONSTRAINT fk_lt_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- amount có dấu: dương = ghi có tài khoản, âm = ghi nợ. Bất biến: với mỗi giao dịch, SUM(amount) theo tiền tệ = 0 (dịch vụ kiểm trong cùng transaction; view v_unbalanced_transactions bắt lỗi).
CREATE TABLE ledger_entries (
  id                BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_id    BIGINT UNSIGNED NOT NULL,
  ledger_account_id BIGINT UNSIGNED NOT NULL,
  amount            DECIMAL(20,8) NOT NULL,
  currency          CHAR(3) NOT NULL DEFAULT 'USD',
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_le_acct (ledger_account_id, id),
  KEY ix_le_tx (transaction_id),
  CONSTRAINT fk_le_tx   FOREIGN KEY (transaction_id)    REFERENCES ledger_transactions(id),
  CONSTRAINT fk_le_acct FOREIGN KEY (ledger_account_id) REFERENCES ledger_accounts(id),
  CONSTRAINT ck_le_nonzero CHECK (amount <> 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE VIEW v_ledger_balances AS
  SELECT ledger_account_id, currency, SUM(amount) AS balance FROM ledger_entries GROUP BY ledger_account_id, currency;

CREATE VIEW v_unbalanced_transactions AS
  SELECT transaction_id, currency, SUM(amount) AS diff FROM ledger_entries GROUP BY transaction_id, currency HAVING SUM(amount) <> 0;

-- ============ Nạp / rút ============
CREATE TABLE funding_requests (
  id                    BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id               BIGINT UNSIGNED NOT NULL,
  kind                  ENUM('deposit','withdrawal') NOT NULL,
  amount                DECIMAL(20,8) NOT NULL,
  currency              CHAR(3) NOT NULL DEFAULT 'USD',
  status                ENUM('pending','approved','completed','rejected','cancelled') NOT NULL DEFAULT 'pending',
  idempotency_key       VARCHAR(100) NOT NULL,
  requested_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_by            BIGINT UNSIGNED NULL,
  decided_at            DATETIME(3) NULL,
  reject_reason         VARCHAR(255) NULL,
  ledger_transaction_id BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_fr_idem (user_id, idempotency_key),
  KEY ix_fr_status (status, requested_at),
  CONSTRAINT fk_fr_user FOREIGN KEY (user_id)               REFERENCES users(id),
  CONSTRAINT fk_fr_dec  FOREIGN KEY (decided_by)            REFERENCES users(id),
  CONSTRAINT fk_fr_tx   FOREIGN KEY (ledger_transaction_id) REFERENCES ledger_transactions(id),
  CONSTRAINT ck_fr_amount CHECK (amount > 0),
  CONSTRAINT ck_fr_decided CHECK (status IN ('pending','cancelled') OR decided_by IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Giao dịch mô phỏng ============
CREATE TABLE trading_accounts (
  id                BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id           BIGINT UNSIGNED NOT NULL,
  currency          CHAR(3) NOT NULL DEFAULT 'USD',
  leverage          SMALLINT UNSIGNED NOT NULL DEFAULT 20,
  margin_call_level DECIMAL(8,2) NOT NULL DEFAULT 100,   -- % = vốn chủ / ký quỹ đã dùng
  stop_out_level    DECIMAL(8,2) NOT NULL DEFAULT 50,
  status            ENUM('active','margin_call','suspended','closed') NOT NULL DEFAULT 'active',
  UNIQUE KEY uq_ta_user_cur (user_id, currency),
  CONSTRAINT fk_ta_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT ck_ta_levels CHECK (stop_out_level > 0 AND stop_out_level <= margin_call_level AND leverage >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE signals (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  instrument_id BIGINT UNSIGNED NOT NULL,
  strategy      VARCHAR(64) NOT NULL,
  version       VARCHAR(32) NOT NULL,
  timeframe     ENUM('1m','5m','15m','1h','4h','1d') NOT NULL,
  side          ENUM('buy','sell') NOT NULL,
  signal_time   DATETIME(0) NOT NULL,                    -- mở nến tín hiệu, UTC
  entry         DECIMAL(24,10) NOT NULL,
  sl            DECIMAL(24,10) NOT NULL,
  tp            DECIMAL(24,10) NOT NULL,
  flags         JSON NULL,                               -- vd. {"sweep":true,"dist_atr":1.2,"regime":"BEAR"}
  status        ENUM('open','tp','sl','expired') NOT NULL DEFAULT 'open',
  closed_at     DATETIME(0) NULL,
  exit_price    DECIMAL(24,10) NULL,
  pnl_pct       DECIMAL(12,6) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_sig (instrument_id, strategy, timeframe, signal_time, side),
  KEY ix_sig_status (status, signal_time),
  CONSTRAINT fk_sig_instr FOREIGN KEY (instrument_id) REFERENCES instruments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE orders (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id      BIGINT UNSIGNED NOT NULL,
  instrument_id   BIGINT UNSIGNED NOT NULL,
  client_order_id VARCHAR(64) NOT NULL,                  -- idempotency theo tài khoản
  side            ENUM('buy','sell') NOT NULL,
  type            ENUM('market','limit','stop') NOT NULL,
  qty             DECIMAL(20,8) NOT NULL,
  price           DECIMAL(24,10) NULL,
  sl              DECIMAL(24,10) NULL,
  tp              DECIMAL(24,10) NULL,
  status          ENUM('pending','filled','cancelled','rejected','expired') NOT NULL DEFAULT 'pending',
  reject_reason   VARCHAR(255) NULL,
  signal_id       BIGINT UNSIGNED NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  filled_at       DATETIME(3) NULL,
  UNIQUE KEY uq_ord_client (account_id, client_order_id),
  KEY ix_ord_acct (account_id, status, created_at),
  CONSTRAINT fk_ord_acct  FOREIGN KEY (account_id)    REFERENCES trading_accounts(id),
  CONSTRAINT fk_ord_instr FOREIGN KEY (instrument_id) REFERENCES instruments(id),
  CONSTRAINT fk_ord_sig   FOREIGN KEY (signal_id)     REFERENCES signals(id),
  CONSTRAINT ck_ord_qty   CHECK (qty > 0),
  CONSTRAINT ck_ord_price CHECK (type = 'market' OR price IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE positions (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id    BIGINT UNSIGNED NOT NULL,
  instrument_id BIGINT UNSIGNED NOT NULL,
  side          ENUM('buy','sell') NOT NULL,
  qty           DECIMAL(20,8) NOT NULL,
  entry_price   DECIMAL(24,10) NOT NULL,
  margin_used   DECIMAL(20,8) NOT NULL,                  -- cố định lúc mở: qty * contract_size * entry_price * margin_rate
  sl            DECIMAL(24,10) NULL,
  tp            DECIMAL(24,10) NULL,
  status        ENUM('open','closed') NOT NULL DEFAULT 'open',
  opened_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  closed_at     DATETIME(3) NULL,
  close_price   DECIMAL(24,10) NULL,
  close_reason  ENUM('manual','sl','tp','stop_out') NULL,
  realized_pnl  DECIMAL(20,8) NULL,
  signal_id     BIGINT UNSIGNED NULL,
  KEY ix_pos_acct (account_id, status),
  KEY ix_pos_instr (instrument_id, status),
  CONSTRAINT fk_pos_acct  FOREIGN KEY (account_id)    REFERENCES trading_accounts(id),
  CONSTRAINT fk_pos_instr FOREIGN KEY (instrument_id) REFERENCES instruments(id),
  CONSTRAINT fk_pos_sig   FOREIGN KEY (signal_id)     REFERENCES signals(id),
  CONSTRAINT ck_pos_qty   CHECK (qty > 0 AND margin_used >= 0),
  CONSTRAINT ck_pos_closed CHECK (status = 'open' OR (closed_at IS NOT NULL AND close_price IS NOT NULL AND close_reason IS NOT NULL AND realized_pnl IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE trades (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  position_id BIGINT UNSIGNED NOT NULL,
  order_id    BIGINT UNSIGNED NULL,
  kind        ENUM('open','close') NOT NULL,
  qty         DECIMAL(20,8) NOT NULL,
  price       DECIMAL(24,10) NOT NULL,
  fee         DECIMAL(20,8) NOT NULL DEFAULT 0,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_tr_pos (position_id),
  CONSTRAINT fk_tr_pos FOREIGN KEY (position_id) REFERENCES positions(id),
  CONSTRAINT fk_tr_ord FOREIGN KEY (order_id)    REFERENCES orders(id),
  CONSTRAINT ck_tr_qty CHECK (qty > 0 AND fee >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Danh tính đăng nhập bên thứ ba (Google). Không tự liên kết theo email: mỗi (provider, subject) trỏ tới đúng một user.
CREATE TABLE oauth_identities (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     BIGINT UNSIGNED NOT NULL,
  provider    VARCHAR(16)  NOT NULL,
  subject     VARCHAR(255) NOT NULL,              -- mã người dùng cố định của nhà cung cấp (Google: claim sub)
  email       VARCHAR(255) NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_oi_subject (provider, subject),
  KEY ix_oi_user (user_id),
  CONSTRAINT fk_oi_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Hoa hồng IB: một dòng cho mỗi (giao dịch, IB). UNIQUE đảm bảo tính lại không trả hai lần.
CREATE TABLE commissions (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  trade_id    BIGINT UNSIGNED NOT NULL,
  ib_user_id  BIGINT UNSIGNED NOT NULL,
  lots        DECIMAL(20,8) NOT NULL,
  rate        DECIMAL(20,8) NOT NULL,                    -- phần chênh lệch mỗi lot mà IB này được hưởng
  amount      DECIMAL(20,8) NOT NULL,
  status      ENUM('accrued','paid') NOT NULL DEFAULT 'accrued',
  ledger_transaction_id BIGINT UNSIGNED NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_com (trade_id, ib_user_id),
  KEY ix_com_ib (ib_user_id, status),
  CONSTRAINT fk_com_trade FOREIGN KEY (trade_id)   REFERENCES trades(id),
  CONSTRAINT fk_com_ib    FOREIGN KEY (ib_user_id) REFERENCES users(id),
  CONSTRAINT fk_com_tx    FOREIGN KEY (ledger_transaction_id) REFERENCES ledger_transactions(id),
  CONSTRAINT ck_com CHECK (lots > 0 AND rate >= 0 AND amount >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Dữ liệu thị trường ============
-- Chia phân vùng theo năm. MySQL không cho khoá ngoại trên bảng phân vùng nên instrument_id không có FK (ghi trong tài liệu).
-- Chỉ ghi nến ĐÃ ĐÓNG. available_at = lúc dữ liệu thật sự có; engine chỉ đọc available_at <= thời điểm quyết định (không nhìn trước tương lai).
CREATE TABLE candles (
  instrument_id BIGINT UNSIGNED NOT NULL,
  timeframe     ENUM('1m','5m','15m','1h','4h','1d') NOT NULL,
  open_time     DATETIME NOT NULL,
  open          DECIMAL(24,10) NOT NULL,
  high          DECIMAL(24,10) NOT NULL,
  low           DECIMAL(24,10) NOT NULL,
  close         DECIMAL(24,10) NOT NULL,
  volume        DECIMAL(28,10) NOT NULL,
  available_at  DATETIME(3) NOT NULL,
  PRIMARY KEY (instrument_id, timeframe, open_time),
  CONSTRAINT ck_candle_ohlc CHECK (high >= open AND high >= close AND low <= open AND low <= close AND high >= low AND volume >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
PARTITION BY RANGE COLUMNS (open_time) (
  PARTITION p2019 VALUES LESS THAN ('2020-01-01'), PARTITION p2020 VALUES LESS THAN ('2021-01-01'),
  PARTITION p2021 VALUES LESS THAN ('2022-01-01'), PARTITION p2022 VALUES LESS THAN ('2023-01-01'),
  PARTITION p2023 VALUES LESS THAN ('2024-01-01'), PARTITION p2024 VALUES LESS THAN ('2025-01-01'),
  PARTITION p2025 VALUES LESS THAN ('2026-01-01'), PARTITION p2026 VALUES LESS THAN ('2027-01-01'),
  PARTITION p2027 VALUES LESS THAN ('2028-01-01'), PARTITION pmax VALUES LESS THAN (MAXVALUE)
);

CREATE TABLE market_indicators (
  series       VARCHAR(48) NOT NULL,                     -- vd. fear_greed, stablecoin_mcap
  ts           DATETIME NOT NULL,
  value        DOUBLE NOT NULL,
  available_at DATETIME(3) NOT NULL,
  PRIMARY KEY (series, ts)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE ingest_runs (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source      VARCHAR(32) NOT NULL,
  job         VARCHAR(64) NOT NULL,
  range_from  DATETIME NULL,
  range_to    DATETIME NULL,
  rows_in     INT UNSIGNED NOT NULL DEFAULT 0,
  checksum    CHAR(64) NULL,
  status      ENUM('running','ok','failed') NOT NULL,
  error       TEXT NULL,
  started_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  finished_at DATETIME(3) NULL,
  KEY ix_ir_job (job, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE data_issues (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  instrument_id BIGINT UNSIGNED NULL,
  timeframe     VARCHAR(8) NULL,
  kind          ENUM('gap','ohlc_invalid','stale','mismatch_exchange','duplicate') NOT NULL,
  detail        JSON NULL,
  detected_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  resolved_at   DATETIME(3) NULL,
  KEY ix_di_open (resolved_at, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Bất biến bằng trigger: chỉ thêm, không sửa, không xoá ============
DELIMITER //
CREATE TRIGGER trg_le_no_update BEFORE UPDATE ON ledger_entries FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_entries la bat bien: khong duoc sua'//
CREATE TRIGGER trg_le_no_delete BEFORE DELETE ON ledger_entries FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_entries la bat bien: khong duoc xoa'//
CREATE TRIGGER trg_lt_no_update BEFORE UPDATE ON ledger_transactions FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_transactions la bat bien: khong duoc sua'//
CREATE TRIGGER trg_lt_no_delete BEFORE DELETE ON ledger_transactions FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_transactions la bat bien: khong duoc xoa'//
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log la bat bien: khong duoc sua'//
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log la bat bien: khong duoc xoa'//
DELIMITER ;

-- ============ Nạp tiền qua cổng thanh toán (migration 0004; người dùng hệ thống payment-gateway tạo bằng migration) ============
CREATE TABLE payment_intents (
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
CREATE TABLE payment_events (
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
