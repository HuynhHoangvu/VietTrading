-- Mỗi khách có thể có CẢ tài khoản Live (nạp qua cổng, đăng ký xong có ngay) và tài khoản Demo (tiền ảo, mở sau theo yêu cầu).
-- Ví sổ cái tách theo loại: client_cash = tiền Live, client_cash_demo = tiền ảo (không lẫn vào báo cáo nạp/rút).
ALTER TABLE ledger_accounts MODIFY COLUMN kind ENUM('client_cash','ib_wallet','platform_clearing','platform_fees','platform_pnl','demo_fund','client_cash_demo') NOT NULL;
ALTER TABLE trading_accounts ADD UNIQUE KEY uq_ta_user_cur_mode (user_id, currency, mode), DROP INDEX uq_ta_user_cur;
-- Dữ liệu cũ: mỗi người chỉ có một tài khoản, nếu là demo thì ví của họ chuyển sang loại demo (bút toán giữ nguyên).
UPDATE ledger_accounts la JOIN trading_accounts ta ON ta.user_id = la.owner_user_id AND ta.currency = la.currency AND ta.mode = 'demo'
   SET la.kind = 'client_cash_demo' WHERE la.kind = 'client_cash';
-- Tài khoản mới mặc định là Live (khớp luồng đăng ký). Tài khoản demo phải nêu rõ mode='demo'.
ALTER TABLE trading_accounts ALTER COLUMN mode SET DEFAULT 'live';
