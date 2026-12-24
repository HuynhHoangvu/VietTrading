-- Pha 6: quản lý sản phẩm và giới hạn rủi ro. Thông số hợp đồng đổi qua yêu cầu có lý do, người duyệt khác người tạo, lưu giá trị cũ và mới.
-- Vị thế đang mở giữ nguyên ký quỹ đã cố định lúc mở (positions.margin_used), thông số mới chỉ áp cho lệnh sau đó.
CREATE TABLE instrument_param_changes (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  instrument_id BIGINT UNSIGNED NOT NULL,
  status        ENUM('pending','applied','rejected') NOT NULL DEFAULT 'pending',
  old_values    JSON NOT NULL,
  new_values    JSON NOT NULL,
  reason        VARCHAR(255) NOT NULL,
  requested_by  BIGINT UNSIGNED NOT NULL,
  requested_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_by    BIGINT UNSIGNED NULL,
  decided_at    DATETIME(3) NULL,
  KEY ix_ipc_instr (instrument_id, id),
  KEY ix_ipc_status (status, requested_at),
  CONSTRAINT fk_ipc_instr FOREIGN KEY (instrument_id) REFERENCES instruments(id),
  CONSTRAINT fk_ipc_req   FOREIGN KEY (requested_by)  REFERENCES users(id),
  CONSTRAINT fk_ipc_dec   FOREIGN KEY (decided_by)    REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Giới hạn tổng lot đang mở của một tài khoản theo phạm vi: global (mọi sản phẩm), group (nhóm hàng như metal), instrument (một mã). scope_value rỗng cho global.
CREATE TABLE risk_limits (
  scope_kind    ENUM('global','group','instrument') NOT NULL,
  scope_value   VARCHAR(32) NOT NULL DEFAULT '',
  max_open_lots DECIMAL(20,8) NOT NULL,
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (scope_kind, scope_value),
  CONSTRAINT fk_rl_by FOREIGN KEY (updated_by) REFERENCES users(id),
  CONSTRAINT ck_rl CHECK (max_open_lots > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO permissions (code, description) VALUES
  ('catalog.approve', 'Duyệt thay đổi thông số sản phẩm (người khác người tạo yêu cầu)'),
  ('risk.limits.view', 'Xem giới hạn rủi ro'),
  ('risk.limits.edit', 'Đặt giới hạn rủi ro theo phạm vi');
INSERT INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('admin', 'catalog.approve', 'all', 0), ('manager', 'catalog.approve', 'all', 0), ('super_admin', 'catalog.approve', 'all', 0),
  ('manager', 'catalog.edit', 'all', 0), ('risk', 'catalog.edit', 'all', 0),
  ('admin', 'risk.limits.view', 'all', 0), ('manager', 'risk.limits.view', 'all', 0), ('risk', 'risk.limits.view', 'all', 0), ('super_admin', 'risk.limits.view', 'all', 0), ('auditor', 'risk.limits.view', 'all', 0),
  ('admin', 'risk.limits.edit', 'all', 0), ('manager', 'risk.limits.edit', 'all', 0), ('risk', 'risk.limits.edit', 'all', 0), ('super_admin', 'risk.limits.edit', 'all', 0);
