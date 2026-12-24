-- Pha 2: tổ chức nhân sự. Công ty nhỏ chỉ cần một chi nhánh (không bắt đủ các tầng). Đơn vị nhân sự TÁCH khỏi cây IB (đối tác) và khỏi phân công khách.
-- Vị trí hiện tại nằm ở staff_profiles, lịch sử nằm ở staff_assignment_history (dòng đang mở có effective_to NULL). Quan hệ báo cáo có hiệu lực theo thời gian.
CREATE TABLE organizations (
  id         SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code       VARCHAR(32)  NOT NULL,
  name       VARCHAR(120) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_org_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE branches (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id SMALLINT UNSIGNED NOT NULL,
  code            VARCHAR(32)  NOT NULL,
  name            VARCHAR(120) NOT NULL,
  status          ENUM('active','closed') NOT NULL DEFAULT 'active',
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_branch_code (organization_id, code),
  CONSTRAINT fk_branch_org FOREIGN KEY (organization_id) REFERENCES organizations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE departments (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  branch_id  INT UNSIGNED NOT NULL,
  code       VARCHAR(32)  NOT NULL,
  name       VARCHAR(120) NOT NULL,
  status     ENUM('active','closed') NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_dept_code (branch_id, code),
  CONSTRAINT fk_dept_branch FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE teams (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  department_id INT UNSIGNED NOT NULL,
  code          VARCHAR(32)  NOT NULL,
  name          VARCHAR(120) NOT NULL,
  status        ENUM('active','closed') NOT NULL DEFAULT 'active',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_team_code (department_id, code),
  CONSTRAINT fk_team_dept FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE staff_profiles (
  user_id       BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  branch_id     INT UNSIGNED NOT NULL,
  department_id INT UNSIGNED NULL,
  team_id       INT UNSIGNED NULL,
  job_title     VARCHAR(80) NULL,
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY ix_sp_branch (branch_id), KEY ix_sp_dept (department_id), KEY ix_sp_team (team_id),
  CONSTRAINT fk_sp_user   FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_sp_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_sp_dept   FOREIGN KEY (department_id) REFERENCES departments(id),
  CONSTRAINT fk_sp_team   FOREIGN KEY (team_id) REFERENCES teams(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE staff_assignment_history (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id        BIGINT UNSIGNED NOT NULL,
  branch_id      INT UNSIGNED NOT NULL,
  department_id  INT UNSIGNED NULL,
  team_id        INT UNSIGNED NULL,
  job_title      VARCHAR(80) NULL,
  effective_from DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  effective_to   DATETIME(3) NULL,
  changed_by     BIGINT UNSIGNED NULL,
  reason         VARCHAR(255) NULL,
  KEY ix_sah_user (user_id, effective_to),
  CONSTRAINT fk_sah_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_sah_by   FOREIGN KEY (changed_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE staff_reporting_lines (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id         BIGINT UNSIGNED NOT NULL,
  manager_user_id BIGINT UNSIGNED NOT NULL,
  effective_from  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  effective_to    DATETIME(3) NULL,
  changed_by      BIGINT UNSIGNED NULL,
  KEY ix_srl_user (user_id, effective_to), KEY ix_srl_mgr (manager_user_id, effective_to),
  CONSTRAINT fk_srl_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_srl_mgr  FOREIGN KEY (manager_user_id) REFERENCES users(id),
  CONSTRAINT fk_srl_by   FOREIGN KEY (changed_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO organizations (id, code, name) VALUES (1, 'VIETRADING', 'VieTrading');
INSERT INTO branches (id, organization_id, code, name) VALUES (1, 1, 'HQ', 'Trụ sở chính');

-- nhân viên hiện có (không tính khách, IB là đối tác, tài khoản hệ thống) vào chi nhánh mặc định
INSERT INTO staff_profiles (user_id, branch_id) SELECT id, 1 FROM users WHERE role NOT IN ('client','ib','master_ib') AND email NOT LIKE '%@system.local';
INSERT INTO staff_assignment_history (user_id, branch_id, effective_from, reason) SELECT user_id, branch_id, CURRENT_TIMESTAMP(3), 'backfill Pha 2' FROM staff_profiles;

INSERT INTO permissions (code, description) VALUES
  ('org.view', 'Xem cây tổ chức nhân sự'),
  ('org.manage', 'Tạo đơn vị, điều chuyển nhân sự, đặt người quản lý');
INSERT INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('admin', 'org.view', 'all', 0), ('manager', 'org.view', 'all', 0), ('super_admin', 'org.view', 'all', 0), ('auditor', 'org.view', 'all', 0),
  ('branch_manager', 'org.view', 'branch', 0), ('sales_manager', 'org.view', 'department', 0), ('team_leader', 'org.view', 'team', 0),
  ('admin', 'org.manage', 'all', 0), ('super_admin', 'org.manage', 'all', 0);
