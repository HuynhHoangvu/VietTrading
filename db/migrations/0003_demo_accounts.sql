-- Tài khoản demo: tiền ảo cấp từ "quỹ demo" (tài khoản sổ cái hệ thống kind=demo_fund) bằng bút toán kép.
ALTER TABLE ledger_accounts MODIFY COLUMN kind ENUM('client_cash','ib_wallet','platform_clearing','platform_fees','platform_pnl','demo_fund') NOT NULL;
ALTER TABLE trading_accounts ADD COLUMN mode ENUM('demo','live') NOT NULL DEFAULT 'demo' AFTER currency;
