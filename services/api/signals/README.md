# Tín hiệu (services/api/signals)

`GET /v1/signals?status=open|tp|sl|expired&page=&page_size=` (hợp đồng `contracts/openapi.yaml`, schema `SignalPage`). Chỉ đọc. Mọi người dùng đã đăng nhập đều xem được vì tín hiệu là dữ liệu chung, không phải dữ liệu khách; chưa đăng nhập thì 401. Sắp xếp mới nhất trước. Giá là chuỗi thập phân. Bảng `signals` hiện chưa có nguồn ghi: bot tín hiệu bên ngoài và bộ nạp của nó đã gỡ (22/12/2026), nên API trả danh sách rỗng cho tới khi có nguồn mới.

Đặt lệnh từ tín hiệu: `POST /v1/orders` nhận `signal_id`; API chỉ lưu liên kết (`orders.signal_id`, `positions.signal_id`) và từ chối `422 signal_not_found` nếu không có tín hiệu. Entry/SL/TP của tín hiệu chỉ là gợi ý cho giao diện điền sẵn, hệ thống không tự đặt lệnh.

## Luồng dữ liệu

```
(nguồn tín hiệu: chưa có)  ->  MySQL bảng signals  ->  GET /v1/signals  ->  khách bấm đặt lệnh mô phỏng (POST /orders kèm signal_id)
```

Test chèn thẳng vào bảng `signals` (`tests/test_api_signals_flow.py`).

## Giới hạn trung thực
- Đây là SỔ GIAO DỊCH GIẤY để theo dõi và học, KHÔNG phải khuyến nghị đầu tư. Không có tiền thật.
- Kết quả TP/SL là mô phỏng (không trượt giá, funding, khớp đúng giá SL/TP), không phải kết quả khớp lệnh thật.
- Không có số liệu hiệu quả nào cho tín hiệu trong repo này.
