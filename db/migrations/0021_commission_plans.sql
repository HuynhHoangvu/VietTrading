-- Pha 5: plan hoa hồng có phiên bản. Plan đã kích hoạt thì KHÔNG sửa, muốn đổi thì tạo phiên bản mới. Kích hoạt cần người thứ hai (bốn mắt theo người).
-- Bảng commissions được mở rộng tại chỗ thành sổ hoa hồng (entries): dữ liệu cũ giữ nguyên, trạng thái cũ accrued nghĩa là Available, paid giữ nguyên.
-- IB chưa gán plan vẫn tính theo mô hình chênh lệch cũ (rebate_per_lot trong ib_nodes).
CREATE TABLE commission_plans (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  plan_key         VARCHAR(32)  NOT NULL,
  version          INT UNSIGNED NOT NULL DEFAULT 1,
  name             VARCHAR(120) NOT NULL,
  calc_type        ENUM('per_lot','tiered','revenue_share','cpa') NOT NULL,
  status           ENUM('draft','active','archived') NOT NULL DEFAULT 'draft',
  budget_per_lot   DECIMAL(20,8) NOT NULL DEFAULT 0,
  instrument_group VARCHAR(16) NULL,
  requires_review  TINYINT(1) NOT NULL DEFAULT 0,
  effective_from   DATETIME(3) NULL,
  effective_to     DATETIME(3) NULL,
  created_by       BIGINT UNSIGNED NOT NULL,
  approved_by      BIGINT UNSIGNED NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  activated_at     DATETIME(3) NULL,
  UNIQUE KEY uq_plan_ver (plan_key, version),
  KEY ix_plan_status (status),
  CONSTRAINT fk_plan_by  FOREIGN KEY (created_by)  REFERENCES users(id),
  CONSTRAINT fk_plan_app FOREIGN KEY (approved_by) REFERENCES users(id),
  CONSTRAINT ck_plan_budget CHECK (budget_per_lot >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE commission_rules (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  plan_id       BIGINT UNSIGNED NOT NULL,
  level         TINYINT UNSIGNED NOT NULL,
  rate          DECIMAL(20,8) NOT NULL,
  tier_min_lots DECIMAL(20,8) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_rule (plan_id, level, tier_min_lots),
  CONSTRAINT fk_rule_plan FOREIGN KEY (plan_id) REFERENCES commission_plans(id),
  CONSTRAINT ck_rule CHECK (level >= 1 AND rate >= 0 AND tier_min_lots >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE commission_plan_assignments (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ib_user_id     BIGINT UNSIGNED NOT NULL,
  plan_id        BIGINT UNSIGNED NOT NULL,
  effective_from DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  effective_to   DATETIME(3) NULL,
  assigned_by    BIGINT UNSIGNED NULL,
  KEY ix_cpa_ib (ib_user_id, effective_to),
  CONSTRAINT fk_cpa_ib   FOREIGN KEY (ib_user_id) REFERENCES users(id),
  CONSTRAINT fk_cpa_plan FOREIGN KEY (plan_id)    REFERENCES commission_plans(id),
  CONSTRAINT fk_cpa_by   FOREIGN KEY (assigned_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE commissions
  MODIFY COLUMN status ENUM('pending','under_review','approved','accrued','paid','rejected','reversed') NOT NULL DEFAULT 'accrued',
  ADD COLUMN plan_id      BIGINT UNSIGNED NULL,
  ADD COLUMN plan_version INT UNSIGNED NULL,
  ADD COLUMN rule_level   TINYINT UNSIGNED NULL,
  ADD COLUMN account_id   BIGINT UNSIGNED NULL,
  ADD COLUMN currency     CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN reversal_of  BIGINT UNSIGNED NULL,
  ADD COLUMN review_note  VARCHAR(255) NULL,
  ADD KEY ix_com_plan (plan_id),
  ADD CONSTRAINT fk_com_plan FOREIGN KEY (plan_id) REFERENCES commission_plans(id);

INSERT INTO permissions (code, description) VALUES
  ('commission.plans.view', 'Xem plan hoa hồng và sổ hoa hồng'),
  ('commission.plans.edit', 'Tạo và sửa plan nháp, gán plan cho IB'),
  ('commission.plans.activate', 'Kích hoạt plan (người khác người tạo)'),
  ('commission.entries.review', 'Duyệt hoặc từ chối dòng hoa hồng đang chờ');
INSERT INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('admin', 'commission.plans.view', 'all', 0), ('manager', 'commission.plans.view', 'all', 0), ('super_admin', 'commission.plans.view', 'all', 0),
  ('finance', 'commission.plans.view', 'all', 0), ('auditor', 'commission.plans.view', 'all', 0),
  ('admin', 'commission.plans.edit', 'all', 0), ('manager', 'commission.plans.edit', 'all', 0), ('super_admin', 'commission.plans.edit', 'all', 0),
  ('admin', 'commission.plans.activate', 'all', 0), ('manager', 'commission.plans.activate', 'all', 0), ('super_admin', 'commission.plans.activate', 'all', 0), ('finance', 'commission.plans.activate', 'all', 0),
  ('admin', 'commission.entries.review', 'all', 0), ('manager', 'commission.entries.review', 'all', 0), ('super_admin', 'commission.entries.review', 'all', 0), ('finance', 'commission.entries.review', 'all', 0);
