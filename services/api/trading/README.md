# Giao dịch mô phỏng (services/api/trading)

Gói G. Danh mục hợp đồng, đặt lệnh, vị thế, giám sát ký quỹ. Cài đúng `contracts/openapi.yaml` (`/v1/instruments`, `/candles`, `/orders`, `/positions`). Tiền và giá chỉ dùng Decimal qua `libs/finance`; toàn bộ là MÔ PHỎNG, không gửi gì ra sàn.

| File | Việc |
|---|---|
| `router.py` | Route HTTP. `POST /orders` và `POST /positions/{id}/close` dùng `IdempotentRoute` (header `Idempotency-Key` bắt buộc). |
| `service.py` | `place_order`, `close_position`, `scan_pending_orders`, `monitor_account`. Mọi hàm ghi mở Session riêng mức READ COMMITTED và KHOÁ HÀNG `trading_accounts` trước mọi truy vấn khác, nên hai lệnh song song cùng tài khoản xếp hàng. |
| `prices.py` | Nguồn giá bid/ask: `RedisPriceProvider` đọc khoá `tick:last:{SYMBOL}` (JSON đúng `events.schema.json#tick`, gateway SET khoá này mỗi lần phát tick), `DbPriceProvider` dự phòng bằng nến mới nhất, `ChainPriceProvider`, `FakePriceProvider` (test). Giá "cũ" khi `stale=true`, bid > ask hoặc tuổi > `TICK_MAX_AGE_MS` (mặc định 10000). |
| `okx_feed.py` | Lớp dữ liệu OKX CÔNG KHAI (chỉ GET, whitelist đường dẫn, không khoá API): ticker/giá đánh dấu theo loại (một lời gọi cho cả trăm mã), nến, sổ lệnh, lịch sử khớp. Cache Redis TTL ngắn (ticker 1 giây, nến 2 giây, sổ lệnh/khớp `MARKET_CACHE_MS`=500), giới hạn `OKX_RATE_LIMIT`=20 lần/2 giây toàn tiến trình; OKX lỗi thì trả bản cache cũ kèm `stale` (tối đa `MARKET_STALE_MS`=30000) rồi 503, không bịa số. `build_provider` = chuỗi nguồn giá Redis (gateway, gồm kịch bản mô phỏng) -> OKX ticker -> nến DB. |
| `market.py` | `GET /market/orderbook`, `/market/trades` (OKX thật qua `okx_feed`; hợp đồng mô phỏng sinh TẤT ĐỊNH quanh bid/ask kịch bản, `simulated=true`), giá cho danh sách `/instruments`. |
| `sentiment.py` | `GET /market/sentiment`: chỉ số Sợ hãi và Tham lam của THỊ TRƯỜNG CRYPTO từ alternative.me (một giá trị cho cả thị trường), cache theo `time_until_update` (tối đa 6 giờ), lỗi thì bản cũ `stale=true`. |
| `demo.py` | Tiền ảo demo: `POST /demo/fund-account`, `GET /demo/fund-status`, `POST /demo/reset-account`. Bút toán kép từ tài khoản hệ thống quỹ demo (`ledger_accounts.kind='demo_fund'`), hạn mức tổng 10.000 USD tính từ sổ cái. |
| `monitor.py` | `monitor_all`, `run_once`, `run_loop`: quét lệnh chờ rồi giám sát từng tài khoản có vị thế mở. |
| `worker.py` | Tiến trình nền: `PYTHONPATH=. python -m services.api.trading.worker` (service `worker` trong `docker-compose.platform.yml`). Env: `DATABASE_URL`, `REDIS_URL`, `MONITOR_INTERVAL` (giây, mặc định 1). SIGTERM dừng gọn. |

## Quy tắc
- Mua khớp theo ask, bán theo bid; đóng buy theo bid, đóng sell theo ask. Ký quỹ = qty x contract_size x giá x margin_rate; phí = qty x commission_per_lot, thu chiều mở và chiều đóng.
- Không có giá mới thì lệnh thị trường bị từ chối `422 price_unavailable` (lệnh được lưu `rejected` kèm lý do) và vị thế không bị tự đóng bằng giá cũ.
- Đóng vị thế: ghi `pnl_settle` (gộp, `platform_pnl`) và `fee` (`platform_fees`) vào sổ cái trong cùng giao dịch DB, rồi `crm.ib.accrue_commissions(db, trade_id)` (một bản duy nhất, của gói CRM).
- `monitor_account`: SL/TP trước, rồi margin: `margin_level <= margin_call_level` thì trạng thái tài khoản `margin_call`; dưới `stop_out_level` đóng vị thế lỗ nhiều nhất cho tới khi hết stop_out (`close_reason=stop_out`, ghi `audit_log`). Chạy lại không đóng hai lần.
- Hết cảnh báo thì tài khoản về `active`; `suspended`/`closed` không bị worker ghi đè.

## Giá thật, danh mục, demo (đợt terminal)
- **Danh mục**: `services/collector/okx_catalog.json` do `python scripts/okx_catalog.py` sinh từ API công khai OKX (100 crypto vĩnh cửu USDT theo doanh số 24h, 9 hàng hoá `instCategory=4`, kỳ hạn BTC-USD/ETH-USD; bỏ cổ phiếu). `seed_okx_catalog` đọc snapshot (offline). Hai kỳ hạn vàng MÔ PHỎNG `XAU-USD-26Z`/`XAU-USD-27M` (`seed_term_contracts`) lệch cố định 6.00 theo `gateway/scenarios/gold-term.json`.
- **Quy cách và P&L**: hợp đồng vĩnh cửu OKX là tuyến tính USDT: `qty` tính bằng hợp đồng OKX, `contract_size = ctVal`, lãi lỗ = chênh giá x qty x ctVal (USD), giống OKX. Kỳ hạn BTC-USD/ETH-USD của OKX là hợp đồng NGƯỢC (ctVal tính bằng USD): terminal ĐƠN GIẢN HOÁ thành tuyến tính, 1 lot = 1 coin (`qty_step` 0.01), lãi lỗ bằng USD; `tickSz` và ngày đáo hạn lấy đúng của OKX. Sổ lệnh OKX hiện size theo hợp đồng OKX, không phải lot của ta. Ký quỹ cố định 5% (duy trì 2.5%), phí 0, không đòn bẩy chọn được.
- **`GET /instruments`**: thêm `category` (major|alt|commodity|dated), `underlying`, `kind`, `price`, `bid`, `ask`, `change_24h` (%), `high_24h`, `low_24h`, `volume_24h` (volCcy24h của OKX), `exchange_mark_price` (markPx của OKX), `mark_price`/`price_band_min`/`price_band_max`, `price_ts`, `price_stale`. Lọc `?category=`, tìm `?q=`, phân trang `?limit=&offset=` (tổng ở header `X-Total-Count`). Hợp đồng mô phỏng: `is_simulated=true`, không có số 24h.
- **Giá đánh dấu** (`mark_price`) = trung điểm (bid+ask)/2 làm tròn theo tick, tách khỏi giá khớp gần nhất; dải lệnh limit mặc định ±5% (`PRICE_BAND_BPS`=500) quanh giá đó, ngoài dải bị từ chối `invalid_price_band`. Chỉ áp cho limit.
- **Kiểm lệnh**: giá limit/stop và sl/tp phải là bội của `tick_size` (`invalid_price_tick`), qty theo `min_qty/max_qty/qty_step` (`invalid_qty`), lệnh chờ đúng phía giá (`invalid_price_side`), hợp đồng tạm dừng hoặc quá `expiry_date` bị từ chối `instrument_not_active`. Thông báo nêu rõ bước hợp lệ. `sl/tp` của tín hiệu (`/signals`) chưa làm tròn theo tick: giao diện phải làm tròn trước khi gửi.
- **Hủy lệnh**: `POST /orders/{id}/cancel`: chỉ lệnh chờ của chính chủ (hoặc admin/manager), idempotent; đã khớp/đã hủy/bị từ chối 409 `order_not_cancellable`, không có 404 `order_not_found`. Lệnh chờ KHÔNG giữ ký quỹ (ký quỹ kiểm và tính lúc khớp) nên hủy không có bút toán.
- **Tiền ảo**: tổng nhận từ quỹ demo mỗi tài khoản demo tối đa `DEMO_FUND_MAX_TOTAL`=10000 USD, mỗi lần `DEMO_FUND_AMOUNT`=10000 (lần cuối bị cắt bằng phần còn lại), cách nhau `DEMO_FUND_MIN_INTERVAL`=30 giây. Tổng đã nhận tính từ sổ cái (khoá `demo-fund:<tk>:*` và `demo-reset:<tk>:*:grant`, từ bút toán đặt lại gần nhất), không có bộ đếm riêng; lãi giao dịch không tính. Khoá hàng tài khoản tuần tự hoá nên gọi song song không vượt trần. `reset-account` xoá lệnh/vị thế/giao dịch khớp/hoa hồng đã tính, hoàn số dư về quỹ demo rồi cấp lại một khoản; bút toán cấp lại là MỐC kỳ nhận mới (sổ cái chỉ thêm, không xoá). Chỉ `trading_accounts.mode='demo'`.

## Test
`python -m pytest tests/test_api_trading_*.py tests/test_api_market_*.py tests/test_api_demo_fund.py` (Docker, MySQL 8.4 + Redis 7 tự dựng và dọn; không gọi mạng: OKX là fixture trong `tests/fixtures/okx/`). Gồm: khớp lệnh, từ chối, idempotency, phạm vi truy cập, giá Redis/DB/stale, lệnh chờ, hoa hồng IB, stop_out, worker nền, `unrealized_pnl` của `/ledger/balance`.

## Giới hạn đã biết
- Chỉ một vị thế mỗi lệnh (không khớp một phần, không nhập/tách vị thế). Lệnh chờ khớp khi giá chạm (không mô phỏng trượt giá).
- Phí qua đêm, đáo hạn và phiên giao dịch (`trading_hours`) chưa được dùng khi đặt lệnh.
- `/signals` chưa có trong API (gói J).
