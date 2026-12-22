-- Mức quy định chỉnh được (có lịch sử), kỳ chi trả hoa hồng IB.
CREATE TABLE platform_settings (
  `key`      VARCHAR(64) NOT NULL PRIMARY KEY,
  value      VARCHAR(64) NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_ps_by FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- ib_max_rebate_per_lot: trần rebate gốc của IB (USD/lot) = 2 chiều x phí chuẩn 3 USD/lot. four_eyes_usd: ngưỡng risk không được duyệt nạp/rút.
INSERT INTO platform_settings (`key`, value) VALUES ('ib_max_rebate_per_lot', '6'), ('four_eyes_usd', '10000');

-- Lịch sử đổi phí và mức quy định: chỉ thêm. subject = 'fee:<symbol>' hoặc 'setting:<key>'.
CREATE TABLE policy_changes (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  subject    VARCHAR(96) NOT NULL,
  old_value  VARCHAR(64) NULL,
  new_value  VARCHAR(64) NOT NULL,
  reason     VARCHAR(255) NOT NULL,
  changed_by BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_pc_subject (subject, created_at),
  CONSTRAINT fk_pc_by FOREIGN KEY (changed_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Kỳ chi trả: manager/admin chốt kỳ (pending), một người KHÁC duyệt thì ghi sổ vào ví IB (paid).
CREATE TABLE commission_periods (
  id                    BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  period_from           DATE NOT NULL,
  period_to             DATE NOT NULL,
  status                ENUM('pending','paid','cancelled') NOT NULL DEFAULT 'pending',
  total_amount          DECIMAL(20,8) NOT NULL,
  ib_count              INT NOT NULL,
  created_by            BIGINT UNSIGNED NOT NULL,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_by            BIGINT UNSIGNED NULL,
  decided_at            DATETIME(3) NULL,
  ledger_transaction_id BIGINT UNSIGNED NULL,
  KEY ix_cp_status (status, created_at),
  CONSTRAINT fk_cper_created FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_cper_decided FOREIGN KEY (decided_by) REFERENCES users(id),
  CONSTRAINT fk_cper_tx      FOREIGN KEY (ledger_transaction_id) REFERENCES ledger_transactions(id),
  CONSTRAINT ck_cper_range CHECK (period_from <= period_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE commissions ADD COLUMN period_id BIGINT UNSIGNED NULL, ADD KEY ix_com_period (period_id),
  ADD CONSTRAINT fk_com_period FOREIGN KEY (period_id) REFERENCES commission_periods(id);
