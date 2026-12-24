-- Pha 8: outbox. Sự kiện ghi cùng giao dịch DB với thay đổi nghiệp vụ, worker xử lý sau (idempotent, thử lại có giãn cách, hết lượt thì dead-letter).
-- correlation_id đi từ yêu cầu API vào sự kiện rồi vào audit_log để lần theo một việc xuyên suốt.
CREATE TABLE outbox_events (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_type      VARCHAR(64) NOT NULL,
  aggregate_type  VARCHAR(32) NOT NULL,
  aggregate_id    BIGINT UNSIGNED NOT NULL,
  payload         JSON NOT NULL,
  idempotency_key VARCHAR(100) NOT NULL,
  correlation_id  VARCHAR(36) NOT NULL,
  status          ENUM('pending','done','dead') NOT NULL DEFAULT 'pending',
  attempts        INT NOT NULL DEFAULT 0,
  max_attempts    INT NOT NULL DEFAULT 5,
  next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_error      VARCHAR(500) NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  processed_at    DATETIME(3) NULL,
  UNIQUE KEY uq_ob_key (idempotency_key),
  KEY ix_ob_due (status, next_attempt_at),
  KEY ix_ob_corr (correlation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Mỗi consumer chạy xong một sự kiện thì ghi một dòng, cùng giao dịch với tác dụng của nó: thử lại không làm hai lần.
CREATE TABLE outbox_consumer_log (
  event_id     BIGINT UNSIGNED NOT NULL,
  consumer     VARCHAR(48) NOT NULL,
  processed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (event_id, consumer),
  CONSTRAINT fk_ocl_event FOREIGN KEY (event_id) REFERENCES outbox_events(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE audit_log ADD COLUMN correlation_id VARCHAR(36) NULL, ADD KEY ix_audit_corr (correlation_id);

INSERT INTO permissions (code, description) VALUES
  ('outbox.view', 'Xem hàng đợi sự kiện và sự kiện lỗi'),
  ('outbox.manage', 'Chạy lại sự kiện lỗi, chạy worker một lượt');
INSERT INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('admin', 'outbox.view', 'all', 0), ('manager', 'outbox.view', 'all', 0), ('super_admin', 'outbox.view', 'all', 0), ('auditor', 'outbox.view', 'all', 0),
  ('admin', 'outbox.manage', 'all', 0), ('super_admin', 'outbox.manage', 'all', 0);
