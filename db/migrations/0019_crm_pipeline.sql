-- Pha 3: pipeline CRM (cột kéo thả) và lịch sử phân công khách. Trạng thái CRM TÁCH khỏi KYC, trạng thái tài khoản và trạng thái user.
-- Stage không bắt buộc đi một chiều (khách ngủ đông quay lại được). auto_stage ghi giai đoạn dữ kiện thật đã áp dụng gần nhất, để kéo tay về cột thấp hơn không bị tự đẩy lại. Chủ sở hữu card (owner) là nhân viên sales, không liên quan cây IB.
CREATE TABLE crm_leads (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  full_name      VARCHAR(120) NOT NULL,
  email          VARCHAR(255) NULL,
  phone          VARCHAR(32)  NULL,
  source         VARCHAR(40)  NOT NULL DEFAULT 'manual',
  stage          ENUM('new_lead','contacted','interested','registered','verified','funded','active','inactive') NOT NULL DEFAULT 'new_lead',
  owner_user_id  BIGINT UNSIGNED NULL,
  client_user_id BIGINT UNSIGNED NULL,
  auto_stage     VARCHAR(16) NULL,
  note           VARCHAR(500) NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_lead_email (email),
  UNIQUE KEY uq_lead_client (client_user_id),
  KEY ix_lead_owner (owner_user_id, stage),
  CONSTRAINT fk_lead_owner  FOREIGN KEY (owner_user_id)  REFERENCES users(id),
  CONSTRAINT fk_lead_client FOREIGN KEY (client_user_id) REFERENCES users(id),
  CONSTRAINT fk_lead_by     FOREIGN KEY (created_by)     REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE crm_activities (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  lead_id       BIGINT UNSIGNED NOT NULL,
  kind          ENUM('note','call','meeting','stage_change','assign') NOT NULL,
  body          VARCHAR(1000) NULL,
  from_value    VARCHAR(40) NULL,
  to_value      VARCHAR(40) NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_act_lead (lead_id, id),
  CONSTRAINT fk_act_lead  FOREIGN KEY (lead_id)       REFERENCES crm_leads(id),
  CONSTRAINT fk_act_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE crm_tasks (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  lead_id       BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  title         VARCHAR(160) NOT NULL,
  due_at        DATETIME(3) NULL,
  done_at       DATETIME(3) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_task_owner (owner_user_id, done_at, due_at),
  CONSTRAINT fk_task_lead  FOREIGN KEY (lead_id)       REFERENCES crm_leads(id),
  CONSTRAINT fk_task_owner FOREIGN KEY (owner_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Lịch sử phân công khách cho nhân viên. Dòng đang mở có effective_to NULL. client_profiles.assigned_to vẫn là giá trị hiện tại (tương thích ngược).
CREATE TABLE client_assignments (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  client_user_id BIGINT UNSIGNED NOT NULL,
  owner_user_id  BIGINT UNSIGNED NULL,
  status         ENUM('assigned','transferred','unassigned') NOT NULL,
  effective_from DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  effective_to   DATETIME(3) NULL,
  assigned_by    BIGINT UNSIGNED NULL,
  reason         VARCHAR(255) NULL,
  KEY ix_ca_client (client_user_id, effective_to),
  KEY ix_ca_owner (owner_user_id, effective_to),
  CONSTRAINT fk_ca_client FOREIGN KEY (client_user_id) REFERENCES users(id),
  CONSTRAINT fk_ca_owner  FOREIGN KEY (owner_user_id)  REFERENCES users(id),
  CONSTRAINT fk_ca_by     FOREIGN KEY (assigned_by)    REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO client_assignments (client_user_id, owner_user_id, status, assigned_by, reason)
  SELECT user_id, assigned_to, 'assigned', NULL, 'backfill Pha 3' FROM client_profiles WHERE assigned_to IS NOT NULL;

INSERT INTO crm_leads (full_name, email, phone, source, stage, owner_user_id, client_user_id)
  SELECT u.full_name, u.email, u.phone, 'backfill', IF(cp.kyc_status = 'verified', 'verified', 'registered'), cp.assigned_to, u.id
  FROM client_profiles cp JOIN users u ON u.id = cp.user_id;

INSERT INTO permissions (code, description) VALUES
  ('pipeline.view', 'Xem pipeline CRM trong phạm vi'),
  ('pipeline.edit', 'Tạo lead, đổi stage, ghi chú, việc cần làm'),
  ('pipeline.assign', 'Giao hoặc chuyển chủ sở hữu lead và khách');
INSERT INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('sales', 'pipeline.view', 'own', 0), ('support', 'pipeline.view', 'own', 0), ('team_leader', 'pipeline.view', 'team', 0),
  ('sales_manager', 'pipeline.view', 'department', 0), ('branch_manager', 'pipeline.view', 'branch', 0),
  ('manager', 'pipeline.view', 'all', 0), ('admin', 'pipeline.view', 'all', 0), ('super_admin', 'pipeline.view', 'all', 0), ('auditor', 'pipeline.view', 'all', 0),
  ('sales', 'pipeline.edit', 'own', 0), ('support', 'pipeline.edit', 'own', 0), ('team_leader', 'pipeline.edit', 'team', 0),
  ('sales_manager', 'pipeline.edit', 'department', 0), ('branch_manager', 'pipeline.edit', 'branch', 0),
  ('manager', 'pipeline.edit', 'all', 0), ('admin', 'pipeline.edit', 'all', 0), ('super_admin', 'pipeline.edit', 'all', 0),
  ('team_leader', 'pipeline.assign', 'team', 0), ('sales_manager', 'pipeline.assign', 'department', 0), ('branch_manager', 'pipeline.assign', 'branch', 0),
  ('manager', 'pipeline.assign', 'all', 0), ('admin', 'pipeline.assign', 'all', 0), ('super_admin', 'pipeline.assign', 'all', 0);
