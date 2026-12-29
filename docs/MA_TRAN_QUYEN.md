# Ma trận quyền (nguồn duy nhất cho API và giao diện)

Cập nhật 21/12/2026. Giao diện ẩn hoặc vô hiệu theo ma trận này, API (RBAC + phạm vi dữ liệu) là lớp bảo mật thật. Hai bên phải khớp, có test đối chiếu.

## 1. Vai trò

Đã triển khai 6 vai trò (migration 0011, contracts/openapi.yaml, services/api/core/rbac.py, services/api/staff/): admin, manager, ib, client, support (nhân viên CRM) và risk (vận hành rủi ro).

| Vai trò | Ai | Phạm vi dữ liệu |
|---|---|---|
| client | Khách hàng | Chỉ chính mình |
| ib | Môi giới, cộng tác viên | Mình, IB cấp dưới (ib_closure) và khách của họ |
| support (mới) | Nhân viên CRM, chăm sóc khách | Khách được phân công cho mình |
| risk (mới) | Vận hành, rủi ro | Toàn bộ tài khoản, chủ yếu đọc, được thao tác rủi ro |
| manager | Quản lý | Toàn bộ |
| admin | Quản trị hệ thống | Toàn bộ, cấu hình |

Phạm vi dữ liệu thật ở API: support thấy khách được phân công (client_profiles.assigned_to); risk và manager, admin thấy toàn bộ; risk chỉ đọc, thao tác rủi ro qua /v1/risk/* (đóng băng, đóng vị thế cưỡng bức). Tạo/khóa nhân viên chỉ admin. Mã giới thiệu IB: cấp tự động khi tạo nút IB, khách nhập khi đăng ký hoặc qua ?ref=.


## 1b. Mô hình đa vai trò (Pha 1, migration 0017)

Một người có thể giữ nhiều vai trò cùng lúc. `users.role` là vai trò chính (code cũ còn so sánh trực tiếp). `user_roles` là danh sách vai trò đang hiệu lực (có `effective_from`, `effective_to`, người cấp, ghi chú). Quyền thật nằm ở `role_permissions` (vai trò, quyền, phạm vi). Mọi truy vấn tính quyền là HỢP của các vai trò đang giữ.

Quy tắc:

- Vai trò mới chỉ có quyền qua bảng `role_permissions`. Code cũ so sánh `p.role` với 6 mã cũ nên vai trò mới không vô tình có quyền cũ.
- Phạm vi dữ liệu: `own` (chính mình), `assigned` (khách được phân công), `team`, `department`, `branch` (cây tổ chức, Pha 2), `network` (cây IB), `all`. `team`, `department`, `branch` = khách được phân công cho nhân viên cùng nhóm, phòng, chi nhánh với mình (vị trí hiện tại ở `staff_profiles`, Pha 2). Người chưa được xếp vào đơn vị nào chỉ thấy phạm vi `assigned` của mình.
- Tách trách nhiệm theo NGƯỜI: người tạo yêu cầu tài chính không tự duyệt, dù có nhiều vai trò hay là Super Admin (`assert_different_person`).
- Cấp và thu hồi vai trò phụ cần quyền `roles.manage` (admin, super_admin), có audit `roles.grant` và `roles.revoke`. Không tự đổi vai trò của chính mình. Chỉ Siêu quản trị cấp hoặc thu hồi `super_admin`. Vai trò chính đổi qua `PATCH /staff/users/{id}`. Không cấp vai trò nhân viên cho tài khoản Trader (Trader thành IB đi qua xét duyệt riêng, Pha 4).
- Siêu quản trị cấu hình và phân quyền, KHÔNG bỏ qua phê duyệt tài chính.

### Vai trò mới và quyền (nguồn: bảng `role_permissions`)

**Siêu quản trị (Super Admin)** (`super_admin`): `audit.view` (all), `catalog.edit` (all), `catalog.view` (all), `commissions.view` (all), `customers.assign` (all), `customers.create` (all), `customers.edit` (all), `customers.view` (all), `funding.decide` (all), `funding.decide_large` (all), `funding.view` (all), `ib.edit` (all), `ib.view` (all), `orders.view` (all), `payouts.manage` (all), `policy.edit` (all), `policy.view` (all), `pricefeed.view` (all), `queue.view` (all), `reports.view` (all), `risk.intervene` (all), `risk.view` (all), `roles.manage` (all), `staff.overview` (all), `users.manage` (all).

**Giám đốc chi nhánh (Branch Manager)** (`branch_manager`): `commissions.view` (branch), `customers.assign` (branch), `customers.create` (branch), `customers.edit` (branch), `customers.view` (branch), `funding.decide` (branch), `funding.decide_large` (branch), `funding.view` (branch), `ib.view` (branch), `orders.view` (branch), `queue.view` (branch), `reports.view` (branch), `risk.view` (branch), `staff.overview` (branch).

**Trưởng phòng kinh doanh (Sales Manager)** (`sales_manager`): `customers.assign` (department), `customers.create` (department), `customers.edit` (department), `customers.view` (department), `funding.view` (department), `ib.view` (department), `orders.view` (department), `queue.view` (department), `reports.view` (department), `staff.overview` (department).

**Trưởng nhóm (Team Leader)** (`team_leader`): `customers.assign` (team), `customers.create` (team), `customers.edit` (team), `customers.view` (team), `funding.view` (team), `orders.view` (team), `queue.view` (team), `staff.overview` (team).

**Nhân viên kinh doanh (Sales)** (`sales`): `customers.create` (assigned), `customers.edit` (assigned), `customers.view` (assigned), `funding.view` (assigned), `orders.view` (assigned), `queue.view` (own), `staff.overview` (assigned).

**Master IB** (`master_ib`): `commissions.view` (own), `customers.create` (network), `customers.view` (network), `funding.view` (network), `ib.view` (network), `orders.view` (network), `reports.view` (own), `staff.overview` (network).

**Tài chính (Finance)** (`finance`): `audit.view` (all), `commissions.view` (all), `funding.decide` (all, dưới ngưỡng), `funding.view` (all), `payouts.manage` (all), `policy.view` (all), `pricefeed.view` (all), `queue.view` (all), `reports.view` (all), `staff.overview` (all).

**Tuân thủ (Compliance)** (`compliance`): `audit.view` (all), `customers.edit` (all), `customers.view` (all), `funding.view` (all), `orders.view` (all), `reports.view` (all), `staff.overview` (all).

**Chăm sóc khách hàng (Customer Support)** (`customer_support`): `customers.view` (assigned), `funding.view` (assigned), `pricefeed.view` (all), `queue.view` (own), `staff.overview` (assigned).

**Kiểm toán (Auditor)** (`auditor`): `audit.view` (all), `catalog.view` (all), `commissions.view` (all), `customers.view` (all), `funding.view` (all), `ib.view` (all), `orders.view` (all), `policy.view` (all), `reports.view` (all), `risk.view` (all), `staff.overview` (all).

Vai trò cũ (admin, manager, ib, client, support, risk) giữ nguyên quyền ở bảng mục 2. Vai trò Admin trong danh sách 14 vai trò chính là `admin`, IB là `ib`, Trader là `client`, Risk Manager là `risk`. `manager` và `support` còn dùng cho tới khi chuyển hết sang vai trò mới.

## 2. Ma trận chức năng

Ký hiệu: X = được; R = chỉ đọc; (s) = trong phạm vi dữ liệu; (own) = của chính mình; - = không.

### 2.1 Cổng khách hàng

| Chức năng | client | ib | support | risk | manager | admin |
|---|---|---|---|---|---|---|
| Tổng quan tài khoản, vị thế, P&L | X (own) | - | - | - | - | - |
| Bảng giá, biểu đồ, tín hiệu | X | X (xem) | X (xem) | X (xem) | X | X |
| Đặt lệnh, đóng vị thế | X (own) | - | - | - | - | - |
| Ví, sao kê, yêu cầu nạp/rút | X (own) | - | - | - | - | - |
| Mở tài khoản demo, đặt lại số dư demo | X (own) | - | - | - | - | - |
| Khoá API | X (own) | - | - | - | - | - |
| Hồ sơ cá nhân, đổi mật khẩu, 2FA, thiết bị | X (own) | X (own) | X (own) | X (own) | X (own) | X (own) |

Nhân viên không có tài khoản giao dịch: đăng nhập xong vào khu nhân viên, không vào cổng khách hàng.

### 2.2 Khu nhân viên

| Chức năng | client | ib | support | risk | manager | admin |
|---|---|---|---|---|---|---|
| Tổng quan nhân viên | - | X (s) | X (s) | X | X | X |
| Danh sách, hồ sơ khách | - | R (s) | X (s) | R | X | X |
| Tạo khách | - | X (s) | X | - | X | X |
| Sửa hồ sơ, KYC, mức rủi ro | - | - | X (s) | - | X | X |
| Phân công khách cho nhân viên | - | - | - | - | X | X |
| Hàng đợi công việc | - | - | X (own) | X | X (tất cả) | X |
| Xem yêu cầu nạp/rút | - | R (s) | R (s) | X | X | X |
| Duyệt, từ chối nạp/rút (không tự duyệt) | - | - | - | X (dưới ngưỡng) | X | X |
| Duyệt khoản trên ngưỡng bốn mắt | - | - | - | - | X | X |
| Xem lệnh, vị thế | - | R (s) | R (s) | X | X | X |
| Dashboard rủi ro (ký quỹ, margin call) | - | - | - | X | X | X |
| Can thiệp tài khoản (đóng băng, đóng vị thế cưỡng bức) | - | - | - | X | X | X |
| Trạng thái nguồn giá, đối soát sổ cái | - | - | R | X | X | X |
| Cây IB (xem) | - | X (s) | - | - | X | X |
| Sửa cây IB, mức rebate | - | - | - | - | - | X |
| Hoa hồng | - | X (own, s) | - | - | X | X |
| Báo cáo | - | R (hoa hồng mình) | - | R (rủi ro) | X | X |
| Nhật ký kiểm toán | - | - | - | R (hành động rủi ro) | X | X |
| Quản lý người dùng nhân viên, vai trò | - | - | - | - | - | X |
| Danh mục hợp đồng, chính sách ký quỹ | - | - | - | R | R | X |

Hai điểm đã chốt theo mặc định (người dùng đồng ý 22/12/2026): ngưỡng bốn mắt cấu hình bằng biến môi trường FOUR_EYES_USD, mặc định 10.000 USD (vượt thì risk bị chặn 403 four_eyes_required); support chỉ thấy khách được phân công.

## 3. Quy tắc giao diện

1. **Một bản đồ quyền duy nhất** ở web/src/lib/permissions (thay permissions.ts lẻ trong admin): khai báo capability (ví dụ customers.create, funding.decide, risk.view), hàm can(role, capability), và tất cả menu, nút, route đọc từ đây. Không rải điều kiện vai trò trong từng màn hình.
2. **Điều hướng theo vai trò:** sau đăng nhập, client về /dashboard, nhân viên về trang chủ khu nhân viên. Menu chỉ hiện mục được phép. Nhân viên vào cổng khách hàng và client vào khu nhân viên đều được chuyển hướng kèm giải thích.
3. **Nút vô hiệu có lý do** (ví dụ "Bạn không thể tự duyệt yêu cầu của chính mình"), không ẩn lặng lẽ khi người dùng cần biết vì sao.
4. **Lỗi 401 và 403 xử lý tập trung:** 401 thì thử refresh một lần rồi về /login; 403 với mã forbidden_role hoặc forbidden_scope thì hiện trang hoặc hộp giải thích, không vỡ giao diện.
5. **Đổi quyền giữa phiên:** vai trò lấy từ GET /me, làm mới định kỳ và khi gặp 403; không tin dữ liệu lưu phía máy.
6. **Không coi ẩn là bảo mật.** Mọi màn hình phải đúng cả khi người dùng gọi thẳng URL hoặc API.

## 4. Kiểm chứng

- Test đơn vị: mỗi (vai trò, capability) trong ma trận trả đúng.
- Test hợp đồng: ma trận ở web khớp với require_roles và phạm vi ở API (một test đọc cả hai và báo lệch).
- Playwright theo từng vai trò (6 vai trò x các màn hình chính): menu đúng, URL trái quyền bị chuyển hướng hoặc báo 403, nút bị vô hiệu đúng lý do.
- Tấn công thật qua API (giai đoạn B0 của docs/KE_HOACH_BAO_MAT.md): client đọc client khác, ib đọc ngoài cây, support đọc khách chưa được giao, risk thử ghi cây IB.
- Ảnh chụp từng vai trò ở 4 kích thước.

## 5. Thứ tự làm (bắt đầu từ giao diện)

1. Gom bản đồ quyền và điều hướng theo vai trò ở web (chạy trên dữ liệu giả có đủ 6 vai trò).
2. Màn hình theo vai trò: khu nhân viên (hàng đợi, khách, rủi ro, kiểm toán, người dùng) theo ma trận.
3. Đồng bộ API: thêm vai trò support và risk, phân công khách, bốn mắt, endpoint còn thiếu (audit log, hàng đợi, rủi ro). Đổi hợp đồng do người nghiệm thu.
4. Test đối chiếu web và API, Playwright theo vai trò, test tấn công.

## 3. Tổ chức nhân sự (Pha 2, migration 0018)

Quyền: `org.view` (xem cây, theo phạm vi: admin, manager, super_admin, auditor xem tất cả; branch_manager xem chi nhánh mình; sales_manager xem phòng mình; team_leader xem nhóm mình) và `org.manage` (admin, super_admin: tạo chi nhánh, phòng, nhóm, đóng đơn vị, điều chuyển nhân viên, đặt người quản lý).

Quy tắc:

- Cây nhân sự gồm chi nhánh > phòng > nhóm > nhân viên. Không bắt đủ các tầng: nhân viên có thể chỉ thuộc chi nhánh, hoặc chi nhánh và phòng.
- Khách và IB (đối tác) không nằm trong cây nhân sự. Cây nhân sự tách khỏi cây IB và khỏi phân công khách.
- Điều chuyển và đổi người quản lý ghi lịch sử có `effective_from`, `effective_to`, người đổi, lý do. Dòng cũ được đóng, không xoá. Hiệu lực ngay lúc lưu (chưa hẹn ngày tương lai).
- Quan hệ báo cáo chặn vòng lặp. Đơn vị chỉ đóng được khi không còn đơn vị con đang hoạt động và không còn nhân viên.
- Không tự điều chuyển hoặc tự đổi người quản lý của chính mình.
- Nhân viên tạo sau Pha 2 chưa có vị trí, hiện ở danh sách "chưa xếp" cho tới khi được xếp.
- Màn web: `/staff/org` (menu "Tổ chức"). Bản đồ quyền web (6 vai trò cũ): `org.view` cho manager và admin, `org.manage` chỉ admin. Các vai trò mới vào web ở Pha 8.

## 4. Quyền thêm ở Pha 3 đến 9 và workspace

Tổng số mã quyền: 64 (34 ở Pha 1). Vai trò mới lấy quyền từ bảng `role_permissions`; web lấy bản sao sinh tự động `web-v2/src/lib/permissions/roles.generated.ts` (`python scripts/gen_web_roles.py`, test `tests/test_web_roles_in_sync.py` báo lệch). Bảng dưới liệt kê nhóm quyền và vai trò cũ (6 vai trò hợp đồng) được cấp; vai trò mới xem `role_permissions`.

| Nhóm | Quyền | Vai trò cũ có quyền |
|---|---|---|
| CRM | `pipeline.view`, `pipeline.edit`, `pipeline.assign` | support (own), manager, admin |
| Đối tác | `partner.apply` | client |
| Đối tác | `partner.view`, `partner.decide` | manager, admin |
| Hoa hồng | `commission.plans.view`, `.edit`, `.activate`, `commission.entries.review` | manager, admin |
| Sản phẩm | `catalog.view`, `catalog.edit` | risk, manager, admin |
| Sản phẩm | `catalog.approve` | manager, admin |
| Rủi ro | `risk.limits.view`, `risk.limits.edit` | risk, manager, admin |
| Tài chính | `ledger.view`, `ledger.adjust.request`, `ledger.adjust.decide` | manager, admin |
| Sự kiện | `outbox.view` (manager, admin), `outbox.manage` | admin |
| Tuân thủ | `kyc.review`, `compliance.cases.view`, `compliance.cases.manage` | manager, admin |
| Hỗ trợ | `support.tickets.view`, `support.tickets.reply` | support (assigned), manager, admin |
| Hỗ trợ | `support.tickets.assign` | manager, admin |
| Cổng khách | `portal.kyc.submit`, `portal.tickets.create` | client |

Lưu ý: `catalog.edit` từ Pha 6 gồm cả manager và risk. Kiểm toán viên chỉ có quyền xem (view), không có quyền tạo, sửa hay duyệt nào. Người tạo yêu cầu không tự duyệt dù có đủ quyền duyệt.

### Ba khu giao diện và 10 workspace

| Khu | Workspace | Vai trò |
|---|---|---|
| Cổng khách hàng | Trading | client |
| Cổng khách hàng | Partner | ib, master_ib |
| Back Office | Sales CRM | sales, team_leader, sales_manager |
| Back Office | Management | manager, branch_manager |
| Back Office | Operations | admin |
| Back Office | Finance | finance |
| Back Office | Risk | risk |
| Back Office | Compliance and Audit | compliance, auditor |
| Back Office | Support | support, customer_support |
| Quản trị hệ thống | Super Admin | super_admin |

Mỗi vai trò thuộc một workspace. Người giữ nhiều vai trò (vai trò chính cộng `user_roles`) thấy bộ chọn workspace ở thanh trên; người chỉ có một vai trò thì menu giữ nguyên như trước. Workspace chỉ chọn menu hiện ra, route vẫn mở được bằng mọi vai trò đang giữ, quyền thật do API kiểm.
