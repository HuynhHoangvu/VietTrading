-- Pha 9: tuân thủ (yêu cầu xác minh danh tính, hồ sơ giấy tờ, vụ việc) và hỗ trợ (phiếu, tin nhắn, bài hướng dẫn).
-- Giấy tờ chỉ lưu tên tệp và loại: hệ thống mô phỏng, không nhận hay lưu tệp thật.
CREATE TABLE kyc_requests (
  id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id      BIGINT UNSIGNED NOT NULL,
  status       ENUM('pending','needs_info','approved','rejected') NOT NULL DEFAULT 'pending',
  submitted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  reviewed_by  BIGINT UNSIGNED NULL,
  reviewed_at  DATETIME(3) NULL,
  review_note  VARCHAR(255) NULL,
  KEY ix_kyc_status (status, submitted_at),
  KEY ix_kyc_user (user_id, id),
  CONSTRAINT fk_kyc_user FOREIGN KEY (user_id)     REFERENCES users(id),
  CONSTRAINT fk_kyc_rev  FOREIGN KEY (reviewed_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE verification_documents (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kyc_request_id BIGINT UNSIGNED NOT NULL,
  doc_type       ENUM('id_card','passport','address_proof','selfie') NOT NULL,
  file_name      VARCHAR(120) NOT NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_vd_req (kyc_request_id),
  CONSTRAINT fk_vd_req FOREIGN KEY (kyc_request_id) REFERENCES kyc_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE compliance_cases (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     BIGINT UNSIGNED NULL,
  kind        ENUM('kyc_review','suspicious_activity','sanction_screening','other') NOT NULL DEFAULT 'other',
  severity    ENUM('low','medium','high') NOT NULL DEFAULT 'medium',
  status      ENUM('open','in_review','escalated','closed') NOT NULL DEFAULT 'open',
  summary     VARCHAR(255) NOT NULL,
  resolution  VARCHAR(255) NULL,
  opened_by   BIGINT UNSIGNED NOT NULL,
  assigned_to BIGINT UNSIGNED NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  closed_at   DATETIME(3) NULL,
  KEY ix_cc_status (status, created_at),
  CONSTRAINT fk_cc_user   FOREIGN KEY (user_id)     REFERENCES users(id),
  CONSTRAINT fk_cc_open   FOREIGN KEY (opened_by)   REFERENCES users(id),
  CONSTRAINT fk_cc_assign FOREIGN KEY (assigned_to) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE compliance_case_notes (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id        BIGINT UNSIGNED NOT NULL,
  author_user_id BIGINT UNSIGNED NOT NULL,
  body           VARCHAR(1000) NOT NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_ccn_case (case_id, id),
  CONSTRAINT fk_ccn_case   FOREIGN KEY (case_id)        REFERENCES compliance_cases(id),
  CONSTRAINT fk_ccn_author FOREIGN KEY (author_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tickets (
  id                BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id           BIGINT UNSIGNED NOT NULL,
  subject           VARCHAR(160) NOT NULL,
  category          ENUM('account','funding','trading','kyc','other') NOT NULL DEFAULT 'other',
  priority          ENUM('low','normal','high','urgent') NOT NULL DEFAULT 'normal',
  status            ENUM('open','pending','resolved','closed') NOT NULL DEFAULT 'open',
  assigned_to       BIGINT UNSIGNED NULL,
  sla_due_at        DATETIME(3) NOT NULL,
  first_response_at DATETIME(3) NULL,
  resolved_at       DATETIME(3) NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY ix_tk_status (status, sla_due_at),
  KEY ix_tk_user (user_id, id),
  KEY ix_tk_assignee (assigned_to, status),
  CONSTRAINT fk_tk_user   FOREIGN KEY (user_id)     REFERENCES users(id),
  CONSTRAINT fk_tk_assign FOREIGN KEY (assigned_to) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE ticket_messages (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ticket_id      BIGINT UNSIGNED NOT NULL,
  author_user_id BIGINT UNSIGNED NOT NULL,
  body           VARCHAR(2000) NOT NULL,
  is_internal    TINYINT(1) NOT NULL DEFAULT 0,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_tm_ticket (ticket_id, id),
  CONSTRAINT fk_tm_ticket FOREIGN KEY (ticket_id)      REFERENCES tickets(id),
  CONSTRAINT fk_tm_author FOREIGN KEY (author_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE kb_articles (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug       VARCHAR(64) NOT NULL,
  title_vi   VARCHAR(160) NOT NULL,
  title_en   VARCHAR(160) NOT NULL,
  body_vi    TEXT NOT NULL,
  body_en    TEXT NOT NULL,
  published  TINYINT(1) NOT NULL DEFAULT 1,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_kb_slug (slug),
  CONSTRAINT fk_kb_by FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO kb_articles (slug, title_vi, title_en, body_vi, body_en) VALUES
  ('fund-wallet', 'Nạp tiền vào ví', 'Funding your wallet',
   'Đây là hệ thống mô phỏng. Tài khoản Live nạp qua cổng thanh toán thử nghiệm, tài khoản Demo nhận tiền ảo. Yêu cầu nạp rút của tài khoản Live được nhân viên duyệt trước khi ghi sổ.',
   'This is a simulated platform. Live accounts are funded through a sandbox payment gateway, Demo accounts receive virtual money. Funding and withdrawal requests on Live accounts are approved by staff before they are posted.'),
  ('verify-identity', 'Xác minh danh tính', 'Verifying your identity',
   'Gửi yêu cầu xác minh kèm loại giấy tờ và tên tệp. Bộ phận tuân thủ xem xét, có thể yêu cầu bổ sung. Hệ thống mô phỏng nên không nhận tệp thật.',
   'Submit a verification request with the document types and file names. The compliance team reviews it and may ask for more. This is a simulation, so no real files are accepted.'),
  ('margin-basics', 'Ký quỹ và cảnh báo', 'Margin and alerts',
   'Ký quỹ khả dụng thấp sẽ kích hoạt cảnh báo, và hệ thống tự đóng vị thế khi chạm mức bắt buộc đóng. Mức cụ thể của tài khoản xem ở trang tài khoản.',
   'Low free margin triggers a warning, and positions are closed automatically at the forced-close level. See your account page for the exact levels.');

INSERT INTO permissions (code, description) VALUES
  ('portal.kyc.submit', 'Khách gửi yêu cầu xác minh danh tính'),
  ('kyc.view', 'Xem yêu cầu xác minh danh tính'),
  ('kyc.review', 'Duyệt, từ chối hoặc yêu cầu bổ sung hồ sơ xác minh'),
  ('compliance.cases.view', 'Xem vụ việc tuân thủ'),
  ('compliance.cases.manage', 'Mở, xử lý và đóng vụ việc tuân thủ'),
  ('portal.tickets.create', 'Khách tạo và trả lời phiếu hỗ trợ của mình'),
  ('support.tickets.view', 'Xem phiếu hỗ trợ trong phạm vi'),
  ('support.tickets.reply', 'Trả lời, ghi chú nội bộ, đổi trạng thái phiếu'),
  ('support.tickets.assign', 'Giao phiếu hỗ trợ cho nhân viên'),
  ('kb.manage', 'Soạn bài hướng dẫn');
INSERT INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('client', 'portal.kyc.submit', 'own', 0), ('client', 'portal.tickets.create', 'own', 0),
  ('admin', 'kyc.view', 'all', 0), ('manager', 'kyc.view', 'all', 0), ('compliance', 'kyc.view', 'all', 0), ('super_admin', 'kyc.view', 'all', 0), ('auditor', 'kyc.view', 'all', 0),
  ('support', 'kyc.view', 'assigned', 0), ('customer_support', 'kyc.view', 'assigned', 0),
  ('admin', 'kyc.review', 'all', 0), ('manager', 'kyc.review', 'all', 0), ('compliance', 'kyc.review', 'all', 0), ('super_admin', 'kyc.review', 'all', 0),
  ('admin', 'compliance.cases.view', 'all', 0), ('manager', 'compliance.cases.view', 'all', 0), ('compliance', 'compliance.cases.view', 'all', 0), ('super_admin', 'compliance.cases.view', 'all', 0), ('auditor', 'compliance.cases.view', 'all', 0),
  ('admin', 'compliance.cases.manage', 'all', 0), ('manager', 'compliance.cases.manage', 'all', 0), ('compliance', 'compliance.cases.manage', 'all', 0), ('super_admin', 'compliance.cases.manage', 'all', 0),
  ('admin', 'support.tickets.view', 'all', 0), ('manager', 'support.tickets.view', 'all', 0), ('super_admin', 'support.tickets.view', 'all', 0), ('auditor', 'support.tickets.view', 'all', 0),
  ('support', 'support.tickets.view', 'assigned', 0), ('customer_support', 'support.tickets.view', 'assigned', 0),
  ('admin', 'support.tickets.reply', 'all', 0), ('manager', 'support.tickets.reply', 'all', 0), ('super_admin', 'support.tickets.reply', 'all', 0),
  ('support', 'support.tickets.reply', 'assigned', 0), ('customer_support', 'support.tickets.reply', 'assigned', 0),
  ('admin', 'support.tickets.assign', 'all', 0), ('manager', 'support.tickets.assign', 'all', 0), ('super_admin', 'support.tickets.assign', 'all', 0),
  ('admin', 'kb.manage', 'all', 0), ('manager', 'kb.manage', 'all', 0), ('super_admin', 'kb.manage', 'all', 0), ('support', 'kb.manage', 'all', 0), ('customer_support', 'kb.manage', 'all', 0);
