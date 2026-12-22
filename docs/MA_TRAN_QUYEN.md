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
