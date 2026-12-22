-- Chỉ mục cho báo cáo giao dịch theo khoảng thời gian (số đo trước/sau: docs/BAO_CAO_HIEU_NANG.md, scripts/perf_explain.py).
ALTER TABLE trades ADD INDEX ix_tr_created (created_at);
ALTER TABLE positions ADD INDEX ix_pos_status_closed (status, closed_at);
ALTER TABLE commissions ADD INDEX ix_com_created (created_at);
