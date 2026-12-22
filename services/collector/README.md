# Collector: tầng dữ liệu thị trường

Một nguồn sự thật: nến đã đóng nằm trong MySQL (`candles`), engine đọc qua `DbMarketData`.
Cấu hình kết nối bằng biến môi trường `DB_HOST DB_PORT DB_USER DB_PASSWORD DB_NAME` (không ghi mật khẩu vào mã).

```
pip install -r services/collector/requirements.txt
python -m db.migrate                              # baseline contracts/schema.sql + db/migrations/NNNN_*.sql
python -c "from db.migrate import connect; from services.collector.seed import seed_instruments as s; print(s(connect()))"
python -m services.collector.importer             # nhập user_data/data/okx/futures/*-futures.feather, tự đối chiếu số dòng + SHA-256
```

Mô-đun (đều nhận kết nối `db.migrate.connect()`):
- `importer.py` nhập feather. Chỉ nến đã đóng; dòng sai OHLC/trùng giờ bị loại và ghi `data_issues`; khung `1w` bị bỏ qua (không có trong ENUM).
- `incremental.collect(conn, CcxtOkxSource())` kéo nến mới từ OKX, tải lại nến cuối đã lưu để ghi đè bản dở. `FakeSource` dùng cho test.
- `scripts/candle_sync.py` (dịch vụ `candles` trong docker-compose.platform.yml): vòng lặp đồng bộ nến theo mốc đóng nến của từng khung, mỗi hợp đồng đúng một nguồn (`price_source`), FX mô phỏng bổ sung bằng `seed_fx.extend_fx_candles`. Không ghi `ingest_runs` cho lần thành công.
- `sources.BinanceSource`, `BybitSource`: nguồn ĐỌC để đối chiếu giá (`scripts/compare_exchanges.py`), không trộn vào chuỗi nến của hợp đồng OKX vì giá mỗi sàn lệch nhau.
- `quality.run_checks(conn, source=None)` kiểm gap, ohlc_invalid, stale, duplicate, mismatch_exchange (cần source). Chỉ ghi `data_issues`, không sửa dữ liệu, không nhân bản lỗi chưa xử lý.
- `marketdata.DbMarketData(conn).read_candles(symbol, tf, limit, as_of)` chỉ trả nến có `available_at <= as_of`.
- `indicators.fetch_fear_greed / fetch_stablecoin_mcap` vào `market_indicators`; nguồn lỗi thì `ingest_runs.status='failed'`, không ghi số.
- `seed.py` 24 coin OKX + 8 hợp đồng hàng hoá mô phỏng (thông số là giá trị mô phỏng).

Test (cần Docker, image `mysql:8.4`, không cần mạng): `python -m pytest tests/test_db_migrate.py tests/test_collector_data.py`.
Giới hạn: MySQL hợp với chuỗi nến 1h/4h cỡ triệu dòng, không phải lựa chọn tối ưu cho tick tần suất cao.
