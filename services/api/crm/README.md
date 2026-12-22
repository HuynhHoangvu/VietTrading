# CRM, cây IB, sổ cái, nạp/rút (services/api/crm)

Gói F. Cài đúng `contracts/openapi.yaml`; `services/api/core/app.py` tự nạp `router` của gói này. Mọi tính toán tiền đi qua `libs/finance` (Decimal, chuỗi 8 chữ số thập phân).

| File | Việc |
|---|---|
| `router.py` | Các đường `/v1/customers`, `/ib/tree`, `/ib/commissions`, `/ledger/balance`, `/ledger/entries`, `/funding-requests` (+ `/{id}/decision`). Lệnh ghi tiền dùng `IdempotentRoute`. |
| `customers.py` | Tạo/liệt kê/xem khách theo phạm vi (`visible_user_ids`); tạo khách kèm hồ sơ, `client_cash`, tài khoản giao dịch. |
| `ib.py` | Cây IB (`add_ib_node`, `set_rebate`, closure table), cây theo phạm vi, `accrue_commissions(db, trade_id)`: hoa hồng chênh lệch theo cây, ghi `commissions`, UNIQUE (trade_id, ib_user_id) nên chạy lại không trả hai lần. Gói giao dịch (G) gọi đúng hàm này khi đóng vị thế, không có bản riêng. |
| `ledger.py` | Tóm tắt tài khoản, sao kê, yêu cầu nạp/rút và duyệt. |

## Quy tắc nghiệp vụ
- Nạp/rút: khách tạo yêu cầu (`pending`) cho tài khoản CỦA MÌNH; `admin`/`manager` duyệt hoặc từ chối (từ chối bắt buộc có lý do). Người tạo không tự duyệt (`self_approval_forbidden`, ghi `audit_log`). Duyệt = hoàn tất ngay trong một giao dịch DB: khoá `funding_requests` (FOR UPDATE), ghi bút toán kép (`deposit`/`withdrawal`, khoá idempotency `funding:<id>`), đổi trạng thái `completed`. Hai người duyệt đồng thời: chỉ một bút toán, người còn lại nhận 409.
- Rút: kiểm ký quỹ khả dụng và tổng các yêu cầu rút đang chờ lúc tạo VÀ lúc duyệt; không bao giờ làm `client_cash` âm.
- Idempotency 3 lớp: header `Idempotency-Key` (Redis, trả lại phản hồi cũ), `UNIQUE uq_fr_idem (user_id, idempotency_key)` ở DB khi mất khoá Redis, và máy trạng thái (`invalid_transition` 409) cho lệnh duyệt.
- `GET /ledger/balance`: `unrealized_pnl` tính từ các vị thế đang mở theo giá phía đóng của nguồn giá hiện tại (cùng `PriceProvider` với gói giao dịch, `app.state.price_provider` hoặc Redis `tick:last:*` rồi nến DB). Vị thế không có giá mới (thiếu, cũ, `stale=true`) tính 0 cho phần đó, KHÔNG đoán giá; màn hình nên coi equity là tạm thời khi thiếu giá.

## Test
`python -m pytest tests/test_api_crm_*.py` (cần Docker: tự dựng MySQL 8.4 và Redis 7, tên container duy nhất, tự dọn). Sau mọi test funding có kiểm bất biến sổ cái (`v_unbalanced_transactions` rỗng, mọi giao dịch tổng 0, `client_cash` không âm). Test idempotency mô phỏng mất khoá Redis bằng cách chỉ xoá khoá `idem:*` (không xoá `fam:`/`deny:` của phiên đăng nhập).

## Giới hạn đã biết
- Chưa có kênh ngoài (chuyển khoản thật): duyệt là hoàn tất ngay (mô phỏng); trạng thái `approved` chỉ dùng nội bộ trong giao dịch.
- Chưa có hạn mức nạp/rút theo ngày và chưa có KYC chặn rút.
