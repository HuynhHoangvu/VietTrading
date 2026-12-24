# Đề xuất thay đổi contracts/openapi.yaml, Pha 1

Chờ người nghiệm thu duyệt rồi mới sửa `contracts/openapi.yaml` (code đã cài các route này, test dùng route thật).

## Route mới

| Route | Quyền | Việc |
|---|---|---|
| GET /v1/me/access | đăng nhập | Vai trò chính, mọi vai trò đang hiệu lực, quyền kèm phạm vi |
| GET /v1/staff/roles | `roles.manage` | Danh mục vai trò và số quyền |
| GET /v1/staff/users/{id}/roles | `roles.manage` | Lịch sử vai trò của một người |
| POST /v1/staff/users/{id}/roles | `roles.manage` | Cấp vai trò phụ. Body: role_code, note?, effective_from?, effective_to?. 201 |
| DELETE /v1/staff/users/{id}/roles/{role_code} | `roles.manage` | Thu hồi (đặt effective_to). 204 |

## Schema mới

- `AccessGrant`: `{ code: string, scopes: [own|assigned|team|department|branch|network|all], below_threshold: boolean }`
- `MyAccess`: `{ primary_role: Role, roles: [Role], permissions: [AccessGrant] }`
- `Role`: mở rộng enum thành 16 mã: admin, manager, ib, client, support, risk, super_admin, branch_manager, sales_manager, team_leader, sales, master_ib, finance, compliance, customer_support, auditor.
- `User.role` và `StaffUser.role` dùng `Role` mở rộng.

## Mã lỗi Problem mới

`super_admin_only` (403), `role_unknown` (422), `role_not_allowed_for_trader` (422), `role_already_granted` (409), `primary_role_locked` (409). Đã có: `self_change_forbidden`, `self_approval_forbidden`.

## Ảnh hưởng cho web

Menu và route khu nhân viên hiện vẫn theo 6 vai trò cũ. Nhập vai trò mới vào `web-v2/src/lib/permissions` và workspace ở Pha 8 (khi gộp ba khu giao diện).

# Pha 2: tổ chức nhân sự (cùng chờ duyệt)

| Route | Quyền | Việc |
|---|---|---|
| GET /v1/org/tree | `org.view` | Chi nhánh > phòng > nhóm > nhân viên theo phạm vi, kèm danh sách chưa xếp (chỉ khi xem tất cả) |
| POST /v1/org/branches | `org.manage` | Tạo chi nhánh. Body: code, name. 201 |
| POST /v1/org/branches/{id}/departments | `org.manage` | Tạo phòng. 201 |
| POST /v1/org/departments/{id}/teams | `org.manage` | Tạo nhóm. 201 |
| PATCH /v1/org/{branches\|departments\|teams}/{id} | `org.manage` | Đổi tên, đóng hoặc mở đơn vị |
| PUT /v1/org/staff/{user_id}/placement | `org.manage` | Xếp hoặc điều chuyển. Body: branch_id, department_id?, team_id?, job_title?, reason? |
| PUT /v1/org/staff/{user_id}/manager | `org.manage` | Đặt hoặc bỏ người quản lý. Body: manager_user_id (null để bỏ) |
| GET /v1/org/staff/{user_id}/history | `org.view` | Lịch sử vị trí và quan hệ báo cáo |

Mã lỗi mới: `org_code_taken` (409), `org_unit_not_empty` (409), `org_cycle` (409), `org_unit_mismatch` (422), `org_unit_closed` (422), `not_employee` (422).
Web hiện dùng kiểu cục bộ trong `web-v2/src/lib/api/org.ts`. Sau khi duyệt và sinh lại `schema.d.ts` thì chuyển sang kiểu sinh.

## Đề xuất hợp đồng Pha 3 đến 9 (chưa vào `contracts/openapi.yaml`)

Mọi endpoint dưới đây đã chạy ở backend và web gọi qua `web-v2/src/lib/api/raw.ts` (kiểu viết tay trong `src/lib/api/*.ts`). Chờ người nghiệm thu duyệt rồi thêm vào hợp đồng và sinh lại `schema.d.ts`. Lỗi trả theo problem+json như các endpoint cũ, mã lỗi mới nằm trong code router tương ứng.

| Nhóm | Endpoint | Quyền chính |
|---|---|---|
| CRM (Pha 3) | GET /v1/pipeline/board, GET /v1/pipeline/owners, POST /v1/pipeline/leads, PATCH /v1/pipeline/leads/{id}, PUT /v1/pipeline/leads/{id}/owner, GET và POST /v1/pipeline/leads/{id}/activities, GET và POST /v1/pipeline/tasks, PATCH /v1/pipeline/tasks/{id} | `pipeline.view`, `.edit`, `.assign` |
| Đối tác (Pha 4) | GET /v1/partner/me, POST /v1/partner/apply, GET /v1/partner/applications, POST /v1/partner/applications/{user_id}/decision, POST /v1/partner/{user_id}/status, GET và POST /v1/partner/tree-changes, POST /v1/partner/tree-changes/{id}/decision | `partner.apply`, `partner.view`, `partner.decide` |
| Hoa hồng (Pha 5) | GET và POST /v1/commission/plans, PUT /v1/commission/plans/{id}, POST .../new-version, .../activate, .../archive, PUT /v1/commission/ib/{user_id}/plan, GET /v1/commission/entries, GET .../entries/mine, POST .../entries/{id}/review, POST .../entries/{id}/reverse | `commission.plans.*`, `commission.entries.review` |
| Sản phẩm (Pha 6) | GET /v1/products, GET /v1/products/changes, POST /v1/products/{id}/changes, POST /v1/products/changes/{id}/decision, GET và PUT /v1/risk/limits | `catalog.view`, `.edit`, `.approve`, `risk.limits.*` |
| Tài chính (Pha 7) | GET /v1/finance/overview, /transactions, /transactions/{id}, /accounts, /reconciliation, /adjustments, POST /v1/finance/adjustments, POST .../adjustments/{id}/decision | `ledger.view`, `ledger.adjust.request`, `ledger.adjust.decide` |
| Sự kiện (Pha 8) | GET /v1/outbox/stats, /events, /events/{id}, POST /events/{id}/retry, POST /v1/outbox/run. Header `X-Correlation-ID` nhận và trả ở mọi endpoint | `outbox.view`, `outbox.manage` |
| Tuân thủ (Pha 9) | POST /v1/compliance/kyc, GET .../kyc/mine, GET .../kyc, POST .../kyc/{id}/decision, GET và POST .../cases, GET và PATCH .../cases/{id}, POST .../cases/{id}/notes | `portal.kyc.submit`, `kyc.view`, `kyc.review`, `compliance.cases.*` |
| Hỗ trợ (Pha 9) | POST /v1/support/tickets, GET .../tickets/mine, GET .../tickets/mine/{id}, POST .../tickets/mine/{id}/messages, GET .../tickets, GET .../tickets/{id}, POST .../tickets/{id}/messages, PATCH .../tickets/{id}, PUT .../tickets/{id}/assignee, GET .../kb, PUT .../kb/{slug} | `portal.tickets.create`, `support.tickets.*`, `kb.manage` |
| Quyền (Pha 1) | GET /v1/me/access | đăng nhập |

Cần đổi trong hợp đồng cũ: enum `role` có 16 giá trị (thêm 10 vai trò mới), `User.role` là vai trò chính. Trạng thái dòng hoa hồng thêm pending, under_review, approved, reversed (giá trị `accrued` giữ nguyên, hiển thị là "Available").
