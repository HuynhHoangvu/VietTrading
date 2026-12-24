# Mô hình nghiệp vụ (đích đến, làm dần theo kế hoạch)

Mọi tiền và giao dịch là mô phỏng. Mục có dấu (mới) là phần sẽ thêm; còn lại đã có trong `contracts/schema.sql`.

## Đối tượng tách riêng (không gộp một bảng users)
| Đối tượng | Ý nghĩa |
|---|---|
| User | Tài khoản đăng nhập, bảo mật |
| Role / Permission / Data scope (mới) | Một user nhiều vai trò; mỗi vai trò có quyền và phạm vi dữ liệu |
| Staff profile (mới) | Hồ sơ nhân viên: chi nhánh, phòng ban, đội, người quản lý |
| Client profile | Hồ sơ khách: KYC, mức rủi ro |
| Trading account | Tài khoản giao dịch (demo/live mô phỏng); một khách nhiều tài khoản |
| Ledger account | Tài khoản sổ cái; số dư là tổng bút toán, không lưu cột |
| IB profile / IB node | Đối tác giới thiệu; cây `ib_nodes` + `ib_closure` |

## Năm cây quan hệ (lưu riêng)
1. Tổ chức nhân sự: organization → branch → department → team → staff (mới).
2. Giới thiệu: Master IB → IB → khách. Có hiệu lực theo thời gian (mới).
3. Sở hữu khách: ai chăm sóc; lịch sử phân công (mới). Đổi người chăm sóc không đổi người giới thiệu hay hoa hồng.
4. Tài khoản giao dịch: khách → tài khoản → lệnh → vị thế.
5. Phân quyền: role → permission → phạm vi.

## Trạng thái độc lập (mỗi loại một trường/bảng)
User status; CRM stage; KYC; trạng thái tài khoản giao dịch; trạng thái IB; trạng thái rủi ro; trạng thái phân công; trạng thái hoa hồng. Một khách có thể đồng thời: user Active, CRM Converted, KYC Verified, tài khoản Restricted, IB Active, rủi ro Warning.

## Luồng chính
Đăng ký (link giới thiệu → đăng ký → xác minh → tạo tài khoản); nạp/rút (yêu cầu → duyệt → bút toán); giao dịch (đặt lệnh → kiểm tra → khớp → vị thế → bút toán); hoa hồng (giao dịch đủ điều kiện → tính → duyệt → chi trả); chi tiết ở `BUSINESS_RULES.md`.

## Vai trò và quyền (Pha 1, migration 0017)

- `roles` (16 mã, 6 mã cũ + 10 mã mới), `permissions` (34 mã), `role_permissions` (vai trò, quyền, phạm vi, giới hạn dưới ngưỡng bốn mắt), `user_roles` (người, vai trò, hiệu lực từ/đến, người cấp).
- `users.role` là vai trò chính. Vai trò đang hiệu lực của một người = vai trò chính + dòng `user_roles` còn hiệu lực. Quyền = hợp mọi vai trò đó.
- Phạm vi dữ liệu của một người = hợp phạm vi các quyền xem (`customers.view`, `funding.view`, `orders.view`, `staff.overview`). Chi tiết: docs/MA_TRAN_QUYEN.md mục 1b.

## Tổ chức nhân sự (Pha 2, migration 0018)

- `organizations` > `branches` > `departments` > `teams` (mỗi cấp có code duy nhất trong cấp cha, trạng thái active hoặc closed).
- `staff_profiles` (vị trí hiện tại: chi nhánh, phòng?, nhóm?, chức danh). `staff_assignment_history` (mỗi lần xếp hoặc điều chuyển một dòng, dòng đang mở có `effective_to` NULL). `staff_reporting_lines` (người quản lý trực tiếp, có hiệu lực theo thời gian, chặn vòng lặp).
- Không gồm khách và IB. Phạm vi dữ liệu team, department, branch của `visible_user_ids` đọc từ `staff_profiles`.

## CRM và phân công (Pha 3, migration 0019)

- `crm_leads` (stage, chủ sở hữu, liên kết khách khi đã đăng ký), `crm_activities`, `crm_tasks`, `client_assignments` (lịch sử phân công khách: assigned, transferred, unassigned). Stage CRM tách khỏi KYC, trạng thái tài khoản, trạng thái IB.

## Đối tác (Pha 4, migration 0020)

- `trader_referral_codes`, `trader_referrals` (chương trình giới thiệu của khách). `ib_profiles` + `ib_status_history` (vòng đời IB). `ib_tree_change_requests` + `ib_relationship_history` (đổi cây có hiệu lực theo thời gian). `ib_nodes` và `ib_closure` vẫn là cây hiện hành.

## Hoa hồng (Pha 5, migration 0021)

- `commission_plans` (khoá plan + phiên bản, trạng thái draft, active, archived), `commission_rules` (cấp, mức, bậc), `commission_plan_assignments` (IB nào dùng plan nào, theo thời gian). `commissions` mở rộng: plan, phiên bản, cấp, tài khoản, tiền tệ, `reversal_of`.

## Sản phẩm và rủi ro (Pha 6, migration 0022)

- `instrument_param_changes` (yêu cầu đổi thông số: cũ, mới, lý do, người tạo, người duyệt). `risk_limits` (giới hạn lot mở theo global, nhóm, mã). Lịch sử đổi nằm ở `policy_changes`.

## Tài chính (Pha 7, migration 0023)

- `ledger_adjustments` (yêu cầu điều chỉnh, trạng thái pending, posted, rejected, tham chiếu bút toán). Số dư vẫn chỉ ở `ledger_entries`.

## Sự kiện nền (Pha 8, migration 0024)

- `outbox_events` (loại, đối tượng, payload, khoá idempotency, correlation_id, trạng thái pending, done, dead, số lần thử, lần thử kế tiếp, lỗi cuối), `outbox_consumer_log` (consumer nào đã xử lý sự kiện nào). `audit_log.correlation_id`.

## Tuân thủ và hỗ trợ (Pha 9, migration 0025)

- `kyc_requests` + `verification_documents` (chỉ loại và tên tệp), `compliance_cases` + `compliance_case_notes`. `tickets` + `ticket_messages` (có cờ nội bộ), `kb_articles` (song ngữ).
