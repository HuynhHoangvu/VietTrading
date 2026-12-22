# Báo cáo hiệu năng MySQL

Đo bằng `scripts/perf_explain.py` trên MySQL 8.4.13 riêng (container Docker, không phải DB thật), dữ liệu giả sinh bằng SQL, nạp mất 68 giây.
Số dòng: positions 1,000,000, trades 990,000, commissions 490,000, ledger_entries 1,000,000, news_items 200,000.
Mỗi truy vấn chạy 5 lần, lấy trung vị (ms). "Dòng quét ước lượng" lấy từ EXPLAIN của bảng quét nhiều nhất. Máy dev, một lần đo: dùng để so sánh trước/sau, không phải số cam kết trên production.

| Truy vấn | Trước (ms) | Sau (ms) | Cải thiện | Chỉ mục sau | Dòng quét ước lượng trước → sau |
|---|---|---|---|---|---|
| Báo cáo: phí và khối lượng theo ngày, 1 tháng, tài khoản live | 1427.7 | 1322.5 | 1.1x | (không dùng chỉ mục) | 985,200 → 985,200 |
| Báo cáo: vị thế đã đóng trong 1 tháng | 605.0 | 813.7 | 0.7x | (không dùng chỉ mục) | 992,640 → 992,640 |
| Báo cáo: hoa hồng theo ngày, 1 tháng | 82.3 | 89.8 | 0.9x | (không dùng chỉ mục) | 487,475 → 487,475 |
| Sao kê: 50 bút toán mới nhất của một tài khoản | 1.3 | 1.4 | 1.0x | ix_le_acct | 250 → 250 |
| Số dư: tổng bút toán của một tài khoản | 1.0 | 1.1 | 1.0x | ix_le_acct | 250 → 250 |
| Danh sách vị thế đang mở của một tài khoản | 0.6 | 0.9 | 0.7x | ix_pos_acct | 1 → 1 |
| Hoa hồng IB chưa chi trả | 0.7 | 0.6 | 1.3x | ix_com_ib | 1 → 1 |
| Tin mới nhất | 0.6 | 0.6 | 1.0x | ix_news_kind_pub | 99,278 → 99,278 |

Chỉ mục thêm ở migration `0016_report_indexes.sql`: `trades.ix_tr_created (created_at)`, `positions.ix_pos_status_closed (status, closed_at)`, `commissions.ix_com_created (created_at)`.
Các truy vấn sao kê, số dư, vị thế đang mở, hoa hồng IB, tin mới đã dùng chỉ mục có sẵn từ trước nên không đổi.

## Kết luận thật

- Ba chỉ mục mới của 0016 **không cải thiện** ba truy vấn báo cáo ở lần đo 1 triệu dòng. Dữ liệu giả trải đúng trong khoảng 1 tháng nên cửa sổ "1 tháng" chứa gần hết bảng, MySQL chọn quét toàn bảng (đúng), chênh lệch 0.7x đến 1.1x là nhiễu đo.
- Chỉ mục chỉ có lợi khi cửa sổ thời gian hẹp so với tổng dữ liệu (ví dụ báo cáo 1 ngày trên bảng nhiều tháng). Chưa đo trường hợp đó ở quy mô 1 triệu dòng (chưa kiểm). Bản chạy thử 100 nghìn dòng trước đó cho 1.2x đến 2.0x, một lần đo, độ tin cậy thấp.
- Các truy vấn nóng của người dùng (sao kê, số dư, vị thế mở, hoa hồng IB, tin mới) đã dùng chỉ mục từ trước, dưới 2 ms ở 1 triệu dòng.
