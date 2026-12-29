-- Kế toán có funding.decide (dưới ngưỡng) nhưng thiếu quyền mở hàng đợi nạp/rút nên không có chỗ để duyệt.
-- Kế toán, tuân thủ, kiểm toán thiếu staff.overview: trang chủ nhân viên từ chối họ ngay sau khi đăng nhập.
INSERT IGNORE INTO role_permissions (role_code, permission_code, scope, below_threshold) VALUES
  ('finance', 'queue.view', 'all', 0),
  ('finance', 'staff.overview', 'all', 0),
  ('compliance', 'staff.overview', 'all', 0),
  ('auditor', 'staff.overview', 'all', 0);
