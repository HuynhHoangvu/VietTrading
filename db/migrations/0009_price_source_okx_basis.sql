-- Nguồn giá "okx_basis": giá = giá OKX của mã gốc x (1 + basis theo ngày còn lại tới đáo hạn). Dùng cho vàng kỳ hạn và XAU-USD (xem services/gateway/basis_contracts.json).
ALTER TABLE instruments MODIFY COLUMN price_source ENUM('okx','mexc','sim','okx_basis') NOT NULL;
