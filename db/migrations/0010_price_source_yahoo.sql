-- Nguồn giá "yahoo": hợp đồng tương lai COMEX/NYMEX/ICE, ngoại hối và chỉ số lấy từ Yahoo Finance chart API (công khai, KHÔNG chính thức, trễ khoảng 15 phút, không có bid/ask).
-- Giá luôn gắn nhãn DELAYED. Thay thế hoàn toàn nguồn mô phỏng 'sim' trong production.
ALTER TABLE instruments MODIFY COLUMN price_source ENUM('okx','mexc','sim','okx_basis','yahoo') NOT NULL;
