# Trang quản trị: ai quản ai, luồng việc, công cụ (22/12/2026, HEAD eb126e4)

Bổ sung cho `MA_TRAN_QUYEN.md` (bảng quyền chi tiết). File này nói về tổ chức và luồng việc.
Ký hiệu trạng thái: CÓ = thấy trong code; THIẾU = tìm không thấy; KIỂM = chưa xác minh.

## 1. Ai quản ai
Có HAI cây khác nhau, không được trộn.

```mermaid
flowchart TD
  subgraph NB[Cây nội bộ: quyền trong hệ thống]
    A[admin: tài khoản nhân viên, cấu hình] --> M[manager: điều hành, duyệt khoản lớn]
    M --> R[risk: ký quỹ, can thiệp, duyệt dưới ngưỡng]
    M --> S[support: khách được phân công]
  end
  subgraph KD[Cây kinh doanh: doanh số và hoa hồng]
    I1[IB cấp 1] --> I2[IB cấp 2] --> C[Khách hàng]
    I1 --> C2[Khách hàng]
  end
  M -. phân công .-> S
  S -. chăm sóc .-> C
```

- IB không phải cấp dưới của support. IB thấy khách trong cây của mình để tính hoa hồng, không sửa KYC, không đụng tiền.
- Admin quản hệ thống. Nên tách admin khỏi việc duyệt tiền (hiện ma trận cho admin duyệt: người cấp quyền cũng tự duyệt được tiền).
- Vai trò nên cân nhắc thêm: kế toán/đối soát, tuân thủ (xem audit, không thao tác). Chưa cần cho bản demo.

Ngoài thị trường hàng hoá VN còn một tầng nữa: MXV → Thành viên kinh doanh → Thành viên môi giới → khách. Hệ thống này đóng vai một công ty, không mô phỏng các tầng trên.

## 2. Luồng vòng đời khách
| Bước | Ai làm | Ai kiểm | Trạng thái |
|---|---|---|---|
| Đăng ký (tự, mã giới thiệu, hoặc nhân viên tạo) | khách / IB / support | - | CÓ |
| Phân công người chăm sóc | manager | - | CÓ (API) |
| Nộp KYC, duyệt hoặc từ chối | khách nộp, support kiểm | manager duyệt | THIẾU (chỉ hiển thị kyc_status, không chặn gì) |
| Yêu cầu nạp/rút | khách | risk (dưới 10.000 USD), manager/admin (trên) | CÓ, nhưng mỗi khoản chỉ MỘT người duyệt |
| Giao dịch | khách | kiểm ký quỹ tự động | CÓ |
| Margin call, stop-out, đóng băng | worker tự chạy, risk can thiệp | manager | CÓ đóng băng (API); KIỂM worker |
| Đáo hạn hợp đồng | hệ thống | risk | KIỂM |
| Hoa hồng IB: ghi nhận, chốt kỳ, chi | hệ thống, manager | kế toán | CÓ ghi nhận; THIẾU chi trả |
| Đối soát cuối ngày | hệ thống | risk/kế toán | THIẾU |

## 3. Mỗi vai trò mở trang lên cần thấy gì
| Vai trò | Màn đầu tiên | Công cụ |
|---|---|---|
| support | Việc của tôi: khách mới, KYC chờ, khách lâu không giao dịch | Hồ sơ khách 360 (thông tin, KYC, tài khoản, lịch sử), ghi chú, lịch hẹn |
| risk | Tài khoản sắp margin call, mức độ tập trung theo mã, trạng thái nguồn giá | Đóng băng, đóng cưỡng bức (bắt buộc lý do), tạm dừng một mã, cảnh báo |
| manager | Nạp/rút chờ duyệt, nạp ròng, khối lượng, hiệu suất nhân viên và IB | Hàng đợi duyệt, phân công, báo cáo, xuất file |
| admin | Người dùng nhân viên, phiên đăng nhập, cấu hình | Tạo/khoá tài khoản, đặt vai trò, ngưỡng, danh mục hợp đồng, chính sách ký quỹ |
| ib | Khách của tôi, khối lượng, hoa hồng | Link giới thiệu, cây cấp dưới, sao kê hoa hồng |

## 4. Luật chung cho mọi thao tác nhạy cảm
1. Không tự duyệt yêu cầu do mình tạo.
2. Khoản lớn: hai người khác nhau.
3. Bắt buộc ghi lý do; audit không sửa, không xoá được.
4. Nút bị cấm thì hiện lý do; API vẫn phải chặn.

## 5. Thứ tự làm
1. KYC và chặn theo KYC.
2. Hai người duyệt cho khoản lớn.
3. Hồ sơ khách 360 + hàng đợi việc (trang người phỏng vấn sẽ mở nhiều nhất).
4. Trang rủi ro: danh sách nguy cơ, đóng băng, audit.
5. Chi hoa hồng, đối soát.
