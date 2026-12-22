-- Họ hợp đồng (underlying) và loại hợp đồng (kind). kind sinh tự động từ expiry_date nên không thể lệch: có ngày đáo hạn = dated.
ALTER TABLE instruments
  ADD COLUMN underlying VARCHAR(32) NULL AFTER symbol,
  ADD COLUMN kind VARCHAR(10) GENERATED ALWAYS AS (IF(expiry_date IS NULL, 'perpetual', 'dated')) VIRTUAL AFTER expiry_date;
