-- Pha 4: hai chương trình tách riêng. Trader Referral: khách giới thiệu khách, không có quyền IB, không có cây, thưởng tính ở Pha 5 theo plan loại CPA.
-- IB (đối tác): Trader gửi yêu cầu, được duyệt mới có nút trong cây IB. Trạng thái IB TÁCH khỏi trạng thái user. Không có dòng ib_profiles nghĩa là chưa đăng ký (not_applied).
-- Đổi cây IB đi qua yêu cầu, bốn mắt, ngày hiệu lực. ib_relationship_history ghi cha và rebate theo từng khoảng thời gian để biết cây tại thời điểm giao dịch.
CREATE TABLE trader_referral_codes (
  user_id    BIGINT UNSIGNED PRIMARY KEY,
  code       VARCHAR(12) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_trc_code (code),
  CONSTRAINT fk_trc_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE trader_referrals (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  referrer_user_id BIGINT UNSIGNED NOT NULL,
  referred_user_id BIGINT UNSIGNED NOT NULL,
  status           ENUM('registered','qualified','rewarded','void') NOT NULL DEFAULT 'registered',
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_tr_referred (referred_user_id),
  KEY ix_tr_referrer (referrer_user_id, status),
  CONSTRAINT fk_tr_referrer FOREIGN KEY (referrer_user_id) REFERENCES users(id),
  CONSTRAINT fk_tr_referred FOREIGN KEY (referred_user_id) REFERENCES users(id),
  CONSTRAINT ck_tr_self CHECK (referrer_user_id <> referred_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE ib_profiles (
  user_id           BIGINT UNSIGNED PRIMARY KEY,
  status            ENUM('pending','active','suspended','rejected','terminated') NOT NULL DEFAULT 'pending',
  message           VARCHAR(500) NULL,
  applied_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_by        BIGINT UNSIGNED NULL,
  decided_at        DATETIME(3) NULL,
  decision_reason   VARCHAR(255) NULL,
  status_changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_ibp_status (status, applied_at),
  CONSTRAINT fk_ibp_user FOREIGN KEY (user_id)    REFERENCES users(id),
  CONSTRAINT fk_ibp_by   FOREIGN KEY (decided_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE ib_status_history (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     BIGINT UNSIGNED NOT NULL,
  from_status VARCHAR(16) NULL,
  to_status   VARCHAR(16) NOT NULL,
  changed_by  BIGINT UNSIGNED NULL,
  reason      VARCHAR(255) NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_ibsh_user (user_id, id),
  CONSTRAINT fk_ibsh_user FOREIGN KEY (user_id)    REFERENCES users(id),
  CONSTRAINT fk_ibsh_by   FOREIGN KEY (changed_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE ib_tree_change_requests (
  id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id             BIGINT UNSIGNED NOT NULL,
  new_parent_user_id  BIGINT UNSIGNED NULL,
  move_subtree        TINYINT(1) NOT NULL DEFAULT 1,
  status              ENUM('pending','approved','rejected','applied','cancelled') NOT NULL DEFAULT 'pending',
  effective_at        DATETIME(3) NOT NULL,
  reason              VARCHAR(255) NULL,
  requested_by        BIGINT UNSIGNED NOT NULL,
  requested_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_by          BIGINT UNSIGNED NULL,
  decided_at          DATETIME(3) NULL,
  applied_at          DATETIME(3) NULL,
  KEY ix_ibtc_status (status, effective_at),
  CONSTRAINT fk_ibtc_user   FOREIGN KEY (user_id)            REFERENCES users(id),
  CONSTRAINT fk_ibtc_parent FOREIGN KEY (new_parent_user_id) REFERENCES users(id),
  CONSTRAINT fk_ibtc_req    FOREIGN KEY (requested_by)       REFERENCES users(id),
  CONSTRAINT fk_ibtc_dec    FOREIGN KEY (decided_by)         REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE ib_relationship_history (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id        BIGINT UNSIGNED NOT NULL,
  parent_user_id BIGINT UNSIGNED NULL,
  rebate_per_lot DECIMAL(20,8) NOT NULL,
  effective_from DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  effective_to   DATETIME(3) NULL,
  request_id     BIGINT UNSIGNED NULL,
  KEY ix_ibrh_user (user_id, effective_to),
  CONSTRAINT fk_ibrh_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- IB hiện có (cây hiện tại) thành đối tác đang hoạt động, và mở dòng lịch sử quan hệ đầu tiên
INSERT INTO ib_profiles (user_id, status, decision_reason) SELECT user_id, 'active', 'backfill Pha 4' FROM ib_nodes;
INSERT INTO ib_status_history (user_id, from_status, to_status, reason) SELECT user_id, NULL, 'active', 'backfill Pha 4' FROM ib_nodes;
INSERT INTO ib_relationship_history (user_id, parent_user_id, rebate_per_lot) SELECT user_id, parent_user_id, rebate_per_lot FROM ib_nodes;

INSERT INTO permissions (code, description) VALUES
  ('partner.view', 'Xem hồ sơ đối tác IB, yêu cầu xét duyệt và yêu cầu đổi cây'),
  ('partner.decide', 'Duyệt hoặc từ chối đối tác IB, đình chỉ, kết thúc, tạo yêu cầu đổi cây IB'),
  ('partner.apply', 'Trader gửi yêu cầu trở thành IB và dùng mã Trader Referral');
INSERT INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('admin', 'partner.view', 'all', 0), ('manager', 'partner.view', 'all', 0), ('super_admin', 'partner.view', 'all', 0), ('auditor', 'partner.view', 'all', 0),
  ('admin', 'partner.decide', 'all', 0), ('manager', 'partner.decide', 'all', 0), ('super_admin', 'partner.decide', 'all', 0),
  ('client', 'partner.apply', 'own', 0);
