-- Bản chụp báo cáo giao dịch do job định kỳ tạo (ngày, tuần). payload là kết quả đã tính, không sửa về sau.
CREATE TABLE report_runs (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kind        ENUM('daily','weekly') NOT NULL,
  period_from DATE NOT NULL,
  period_to   DATE NOT NULL,
  payload     JSON NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_report_period (kind, period_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
