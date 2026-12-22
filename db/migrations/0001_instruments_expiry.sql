-- Ngày đáo hạn của hợp đồng (NULL = không có). Thêm sau baseline; không sửa contracts/schema.sql.
ALTER TABLE instruments ADD COLUMN expiry_date DATE NULL AFTER trading_hours;
