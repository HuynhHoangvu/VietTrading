-- Pha 7: tài chính. Điều chỉnh số dư chỉ đi qua bút toán adjustment cân bằng, không sửa số dư trực tiếp.
-- Người yêu cầu và người duyệt phải là hai người khác nhau (kể cả Super Admin). Số dư chỉ có một nguồn là sổ cái.
CREATE TABLE ledger_adjustments (
  id                    BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id               BIGINT UNSIGNED NOT NULL,
  target_kind           ENUM('client_cash','ib_wallet') NOT NULL DEFAULT 'client_cash',
  counter_kind          ENUM('platform_pnl','platform_fees','platform_clearing') NOT NULL DEFAULT 'platform_clearing',
  currency              CHAR(3) NOT NULL DEFAULT 'USD',
  amount                DECIMAL(20,8) NOT NULL,
  reason                VARCHAR(255) NOT NULL,
  status                ENUM('pending','posted','rejected') NOT NULL DEFAULT 'pending',
  requested_by          BIGINT UNSIGNED NOT NULL,
  requested_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_by            BIGINT UNSIGNED NULL,
  decided_at            DATETIME(3) NULL,
  reject_reason         VARCHAR(255) NULL,
  ledger_transaction_id BIGINT UNSIGNED NULL,
  KEY ix_ladj_status (status, requested_at),
  KEY ix_ladj_user (user_id, id),
  CONSTRAINT fk_ladj_user FOREIGN KEY (user_id)               REFERENCES users(id),
  CONSTRAINT fk_ladj_req  FOREIGN KEY (requested_by)          REFERENCES users(id),
  CONSTRAINT fk_ladj_dec  FOREIGN KEY (decided_by)            REFERENCES users(id),
  CONSTRAINT fk_ladj_tx   FOREIGN KEY (ledger_transaction_id) REFERENCES ledger_transactions(id),
  CONSTRAINT ck_ladj_amount CHECK (amount <> 0),
  CONSTRAINT ck_ladj_decided CHECK (status = 'pending' OR decided_by IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO permissions (code, description) VALUES
  ('ledger.view', 'Xem sổ cái, bút toán, số dư và đối soát'),
  ('ledger.adjust.request', 'Tạo yêu cầu điều chỉnh số dư (qua bút toán)'),
  ('ledger.adjust.decide', 'Duyệt yêu cầu điều chỉnh số dư (người khác người tạo)');
INSERT INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('admin', 'ledger.view', 'all', 0), ('manager', 'ledger.view', 'all', 0), ('finance', 'ledger.view', 'all', 0), ('super_admin', 'ledger.view', 'all', 0), ('auditor', 'ledger.view', 'all', 0),
  ('admin', 'ledger.adjust.request', 'all', 0), ('manager', 'ledger.adjust.request', 'all', 0), ('finance', 'ledger.adjust.request', 'all', 0), ('super_admin', 'ledger.adjust.request', 'all', 0),
  ('admin', 'ledger.adjust.decide', 'all', 0), ('manager', 'ledger.adjust.decide', 'all', 0), ('finance', 'ledger.adjust.decide', 'all', 0), ('super_admin', 'ledger.adjust.decide', 'all', 0);
