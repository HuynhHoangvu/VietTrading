-- Tin tức vĩ mô và lịch kinh tế. Chỉ lưu tiêu đề, tóm tắt ngắn, nguồn, link gốc (không chép toàn bài).
-- kind: headline = tin RSS; event = sự kiện lịch kinh tế (event_time, impact, forecast/previous/actual).
CREATE TABLE news_items (
  id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kind         ENUM('headline','event') NOT NULL,
  source       VARCHAR(32) NOT NULL,
  title        VARCHAR(300) NOT NULL,
  summary      VARCHAR(500) NULL,
  url          VARCHAR(500) NULL,
  published_at DATETIME(3) NOT NULL,
  country      VARCHAR(8) NULL,
  impact       VARCHAR(8) NULL,
  forecast     VARCHAR(32) NULL,
  previous     VARCHAR(32) NULL,
  hash         CHAR(64) NOT NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_news_hash (hash),
  KEY ix_news_kind_pub (kind, published_at),
  KEY ix_news_source_pub (source, published_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
