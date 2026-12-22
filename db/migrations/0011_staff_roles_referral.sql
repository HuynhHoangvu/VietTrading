-- Vai trò nhân viên mới (support: chăm sóc khách được phân công; risk: vận hành rủi ro), mã giới thiệu của IB, phân công khách cho support.
ALTER TABLE users MODIFY COLUMN role ENUM('admin','manager','ib','client','support','risk') NOT NULL;

ALTER TABLE ib_nodes ADD COLUMN referral_code VARCHAR(12) NULL, ADD UNIQUE KEY uq_ibn_referral (referral_code);
UPDATE ib_nodes SET referral_code = UPPER(SUBSTRING(MD5(CONCAT(user_id, RAND())), 1, 8)) WHERE referral_code IS NULL;

ALTER TABLE client_profiles
  ADD COLUMN assigned_to BIGINT UNSIGNED NULL,
  ADD KEY ix_cp_assigned (assigned_to),
  ADD CONSTRAINT fk_cp_assigned FOREIGN KEY (assigned_to) REFERENCES users(id);
