# Báo cáo FX: ngoại hối MÔ PHỎNG neo tỷ giá ECB

Nhánh `platform-integration`, chỉ commit cục bộ (không push, không deploy, không Hetzner). Không đọc `.env`, không sửa `contracts/`, không sửa `web-v2/`, không đụng stack `webv2plat`.

**Sự thật cần ghi trên mọi màn hình:** giá FX là MÔ PHỎNG dao động quanh tỷ giá tham chiếu hằng ngày của ECB (một số mỗi ngày làm việc). Không phải giá liên ngân hàng thời gian thực. Nhãn "Mô phỏng" tự có vì `price_source='sim'` và `is_simulated=true` (đã kiểm qua API thật, mục 3).

## 1. Đã làm (5 commit cục bộ, `git log` từ `f97bb60` đến `0910bf7`)
| Việc | File |
|---|---|
| Tải neo ECB | `scripts/fx_anchor.py` ghi `services/gateway/fx_anchor.json` (ngày ECB, tỷ giá 10 cặp, spread, hệ số biến động, nguồn, thời điểm tải) |
| Nguồn giá gateway | `services/gateway/fxsim.go` (+ `fxsim_test.go`), nối vào `source.go`, `main.go`, `sources.go`, `Dockerfile`, `docker-compose.platform.yml` (mặc định `okx,scenario,fxsim`), `README.md` |
| Mô hình bản Python (cùng kết quả với Go) | `services/collector/fx_model.py` |
| Hợp đồng DB và nến lịch sử | `services/collector/seed_fx.py`, `db/migrations/0006_instruments_fx_group.sql`, `scripts/seed_demo.py` (gọi seed FX), `services/api/Dockerfile` (đưa file vào ảnh) |
| Quy đổi USD (CHƯA nối vào engine) | `libs/finance/fxconv.py`, `tests/test_finance_fxconv.py` |
| Test | `tests/test_fx_anchor.py`, `tests/test_fx_model.py`, `tests/test_finance_fxconv.py`, `services/gateway/fxsim_test.go` |

Nguồn neo: `https://api.frankfurter.dev/v2/rates?providers=ecb&base=EUR&quotes=...`. Phải có `providers=ecb`: mặc định Frankfurter v2 trộn nhiều ngân hàng trung ương (đã đọc trang methodology; gọi thử hai kiểu cho ngày khác nhau, 22/12 so với 21/12 của ECB). Một lần gọi, thử lại 3 lần (chờ 1 giây, 2 giây), timeout 15 giây, lỗi thì không ghi đè file cũ. Cặp tính từ bảng EUR-gốc: giá BASEQUOTE = r[QUOTE] / r[BASE]. Neo hiện tại (ECB 21/12/2026): EURUSD 1.07070, GBPUSD 1.27855, USDJPY 161.623, AUDUSD 0.64824, USDCAD 1.44121, USDCHF 0.86644, NZDUSD 0.53661, EURJPY 173.050, GBPJPY 206.644, EURGBP 0.83743.

### Mô hình giá
Giá là hàm TẤT ĐỊNH của (hạt giống, symbol, thời điểm ms): tổng 9 tầng nhiễu giá trị nội suy (chu kỳ 2 ngày đến 5 giây) quanh neo, toàn bằng số nguyên. Hệ quả:
- Biên cứng: tối đa 5570 ppm x hệ số cặp (tối đa 1,15) = 0,64% quanh neo (test chạy 90 ngày mỗi cặp). Không thể trôi quá biên.
- Khởi động lại gateway giá không nhảy; lịch sử trong DB và giá trực tiếp là cùng một hàm.
- Hạt giống: `GATEWAY_FX_SEED` (mặc định 20260101). Cùng hạt giống, cùng dãy.
- Đo trên EURUSD: biên độ ngày trung bình 30 pip (tối đa 59,5 pip trong 200 ngày), biên độ nến 1 phút trung bình 2,5 pip.
- Spread cố định (số điểm nguyên), `bid = mid - spread/2`, `ask = bid + spread`, `last = mid`. Đúng theo `docs/finance/instrument_specs.json`: EURUSD 1.0, GBPUSD 1.2, USDJPY 1.0, AUDUSD 1.2, USDCAD 1.5, USDCHF 1.5, NZDUSD 1.6, EURJPY 1.8, GBPJPY 2.5, EURGBP 1.5 pip (file này báo "ĐỀ XUẤT" nên tôi theo nó theo lệnh của bạn; các cặp lẻ điểm vẫn giữ `ask - bid` đúng bằng spread).
- Cuối tuần (thứ bảy, chủ nhật UTC): không phát tick; nến đã hết khung được đóng ngay khi sang thứ bảy. Producer tự phát tick `stale` khi im lặng, nên giao diện thấy giá cũ và API từ chối đặt lệnh (`is_fresh`).
- Sổ lệnh và khớp lệnh mô phỏng đi kèm như các nguồn sim khác (bước giá = spread, 25 mức, cỡ 1 đến 3 lot).

## 2. Test chạy và kết quả thật
| Lệnh | Kết quả |
|---|---|
| `sh services/gateway/run-tests.sh` (gofmt, vet, `go test -race`, Redis thật) | EXIT 0, 48 test mức đầu PASS, 0 FAIL (13 giây). `gofmt -l` chỉ liệt kê 4 file cũ không phải của tôi (`handlers.go`, `hub.go`, `okx.go`, `loadtest/main.go`) |
| `pytest tests/test_fx_anchor.py tests/test_fx_model.py tests/test_finance_fxconv.py` | 29 passed (75 giây; gồm MySQL 8.4 thật trong Docker) |
| Hồi quy `test_api_trading_terms, test_api_market_catalog, test_db_migrate` (chạy cuối) | 18 passed. Lần trước thêm `test_schema_mysql`, `test_contracts`: 40 passed |

Test tính tay (con số ghi ngay trong test):
- Pip và spread: EURUSD 1,0 pip = 10 điểm (0,00010): mid 1.07118 cho bid 1.07113, ask 1.07123. USDJPY 1,0 pip = 0,010: mid 161.623 cho 161.618 / 161.628. Spread lẻ 9 điểm: 161.619 / 161.628, `ask - bid` vẫn 9. Bảng spread từng cặp.
- Quy đổi ECB: eur_rates USD 1.1, GBP 0.8, JPY 160 cho GBPUSD 1.375, USDJPY 145.455, GBPJPY 200.000, EURGBP 0.80000...
- Đứng giá cuối tuần: nguồn Go với đồng hồ giả (thứ sáu 23:59:58, 23:59:59, thứ bảy 00:00, chủ nhật 12:00, thứ hai): không tick nào có thời gian trong [thứ bảy, thứ hai), nến 1 phút cuối thứ sáu được đóng.
- Tất định: cùng hạt giống cùng dãy, khác hạt giống khác dãy. 7 giá trị kiểm (độ lệch ppm và mid, gồm độ lệch âm) tính bằng Python, đúng y hệt trong Go (`TestFXModelMatchesPythonVectors`) và Python (`test_vectors_equal_go_side`): bằng chứng Go và Python cho cùng kết quả.
- Quy đổi USD: USDJPY mua 1 lot 160.00 đóng 160.50 lãi 50000 JPY = 50000 / 160.5 = 311.52647975 USD; ký quỹ 1 lot USDJPY với margin_rate 1% trong test = 100000 x 1% = 1000 USD (công thức cũ ra 160000); EURUSD không đổi.

Stack Docker riêng `fxsim` (mysql 3327, redis 6391, API 8110, gateway 8190; đã `down -v`, không còn container `fxsim*`):
- migrate áp `0000 ... 0006`; seed tạo 10 cặp và 60 bộ nến (10 cặp x 6 khung x 500 nến) trên Python 3.12 của ảnh API.
- `GET /v1/instruments`: 10 cặp `grp=fx`, `price_source=sim`, `is_simulated=true`, có bid/ask thật từ gateway (EURUSD 1.06901 / 1.06911 = đúng 10 điểm; USDJPY cách nhau 0.010; EURJPY 0.018).
- `GET /v1/candles` EURUSD 1m, 1h, 1d: mỗi khung 500 nến.
- Redis: `tick:last:EURUSD`, kênh `candle:EURUSD:1m`, `orderbook:EURUSD` có tin; WebSocket qua gateway nhận tick và nến EURUSD cùng BTC OKX trong chế độ `okx,scenario,fxsim` (OKX không bị đăng ký mã FX); chế độ riêng `fxsim` cũng chạy.
- Đặt lệnh: mua 0,10 lot EURUSD thành công, ký quỹ 356.3431032 = 0,1 x 100000 x 1.06904 x 0,033333 (khớp tính tay); lỗ chưa chốt -1.00 USD sau khi spread 1 pip (đúng 0,1 lot x 10 USD/pip). USDJPY bị từ chối `instrument_not_active` (halted, xem mục 4).

## 3. Hợp đồng trong DB
10 cặp, `grp='fx'`, `price_source='sim'`, `kind='perpetual'` (cột sinh tự động), `source_symbol` = symbol, tên "EUR/USD, ngoại hối (mô phỏng)", `contract_size` 100000, `tick_size` 0.00001 (0.001 cặp JPY), `price_decimals` 5 (3), `qty_step = min_qty = 0.01`, `max_qty` 100, `commission_per_lot` 0, `trading_hours` `{"tz":"UTC","sessions":"Thứ Hai đến thứ Sáu, nghỉ thứ Bảy và Chủ nhật","days":[1..5],"note":...}`. Seed idempotent (`ON DUPLICATE KEY UPDATE id=id`, test chạy lại trả 0).

Chỗ khác với yêu cầu ban đầu của bạn, có chủ ý:
- `margin_rate` / `maintenance_rate`: theo `docs/finance/instrument_specs.json` thay cho 1% / 0,5%: 0,033333 / 0,016667 (1:30) cho bảy cặp, AUDUSD và NZDUSD 0,05 / 0,025 (1:20). Muốn đòn bẩy 1:100 đổi hằng số trong `seed_fx.py` (chỉ có hiệu lực cho DB mới; seed không ghi đè dòng đã có).
- `trading_hours` dùng giờ UTC (thứ hai đến thứ sáu), khớp với gateway đang đóng cửa thứ bảy, chủ nhật UTC. File tài chính đề xuất "chủ nhật 17:00 đến thứ sáu 17:00 giờ New York" (thị trường thật); tôi không dùng vì gateway không làm vậy, nói một đằng làm một nẻo là sai.
- Symbol là `EURUSD` (không gạch) theo lệnh của bạn, file tài chính ghi `EUR-USD`. Giao diện nào đang dựa vào dạng có gạch cần chỉnh.
- Sáu cặp có tiền định giá khác USD (USDJPY, USDCAD, USDCHF, EURJPY, GBPJPY, EURGBP) được seed `status='halted'`: có giá, có biểu đồ, không đặt lệnh được. Lý do ở mục 4. Bật: `seed_fx_instruments(conn, non_usd_status='active')` cho DB mới, hoặc `UPDATE instruments SET status='active' WHERE grp='fx'`.

## 4. Lãi lỗ cặp có tiền định giá khác USD: ENGINE CHƯA HỖ TRỢ (Đã kiểm bằng đọc mã)
Đọc `libs/finance/pnl.py`, `libs/finance/margin.py`, `services/api/trading/service.py`:
- Lãi lỗ = (exit - entry) x qty x contract_size, ghi thẳng vào sổ cái USD. Với USDJPY đó là JPY nhưng bị coi là USD: lệch khoảng 160 lần.
- Ký quỹ = qty x contract_size x giá x margin_rate. Với USDJPY lấy giá yên (161) làm USD: phồng khoảng 161 lần (1 lot đòi khoảng 538.667 USD thay vì 3.333,33 USD ở 1:30; file tài chính cũng nêu đúng lỗi này). Cặp chéo cũng sai (EURJPY, GBPJPY, EURGBP).
- Cột `instruments.quote_currency` có nhưng engine không dùng nó khi tính tiền.
- Bốn cặp định giá USD (EURUSD, GBPUSD, AUDUSD, NZDUSD) đúng sẵn, không cần đổi.

Tôi KHÔNG sửa engine: thay đổi không nhỏ (5 chỗ tính tiền và phải luồn `provider`, `now` vào `_close_locked`) trên đường tiền của hệ thống người nghiệm thu đang chỉnh. Thay vào đó đã viết và test tay phần quy đổi đúng: `libs/finance/fxconv.py` với `usd_per(ccy, rate_of)`, `pnl_usd`, `initial_margin_usd`. Quy tắc: `lãi lỗ USD = gross x usd_per(tiền định giá)` (tại giá đóng); `ký quỹ USD = qty x contract_size x margin_rate x usd_per(tiền cơ sở)` (tại giá mở). `usd_per`: USD = 1; có XXXUSD thì lấy giá đó; có USDXXX thì 1 / giá. Cặp chéo cần giá của USDJPY hoặc GBPUSD, nên cần giá tươi của cặp thứ hai (không có thì từ chối như `price_unavailable`).

Chỗ cần nối (điều kiện `quote_currency != 'USD'`, nên mọi hợp đồng cũ không đổi):
1. `service.py` `_fill` (dòng `new_margin = fmargin.initial_margin(...)`): dùng `initial_margin_usd` với tiền cơ sở = `symbol[:3]` của nhóm `fx`.
2. `service.py` `account_state` (dòng `p['upnl'] = fpnl.gross_pnl(...)`) và `_open_positions` (thêm `i.quote_currency` vào SELECT).
3. `service.py` `_close_locked` (dòng `gross = fpnl.gross_pnl(...)`): cần thêm tham số provider và now, và gọi từ `close_position` và `monitor.py`.
4. `router.py` danh sách vị thế (`upnl = svc.fpnl.gross_pnl(...)`) và `services/api/crm/ledger.py` dòng 99.
5. Giao diện: `preview.ts` và `maxQty` của phiếu lệnh dùng cùng công thức sai (theo `finance_review.md`).
Rủi ro khi nối: lãi lỗ chưa chốt của vị thế USDJPY đổi theo tỷ giá mỗi tick (đúng bản chất); stop-out phụ thuộc giá cặp thứ hai nên cuối tuần hoặc khi cặp đó cũ thì không tính được (vị thế bị coi `complete=False`). Sau khi nối, thêm test tính tay như `tests/test_finance_fxconv.py` vào luồng API rồi mới bật `active` cho sáu cặp.

Engine cũng KHÔNG kiểm `trading_hours` (đã nêu trong `finance_review.md`): hiện chỉ cuối tuần mới từ chối đặt lệnh, và chỉ gián tiếp vì tick cũ.

## 5. Đề xuất đổi contract (người nghiệm thu sửa, tôi không đụng `contracts/`)
1. `contracts/schema.sql` dòng 77: `grp ENUM('metal','energy','agri','crypto','index','equity','fx')` (migration `0006` đã có, hai bên phải khớp; `tests/test_schema_mysql` và `db.migrate` baseline sẽ tạo lại cột này từ schema).
2. `contracts/openapi.yaml` dòng 713 (`Instrument.grp`): thêm `fx`.
3. `contracts/openapi.yaml` dòng 305 (tham số `category` của `/instruments`) và dòng 731 (`Instrument.category`): thêm `fx`.
4. `services/api/trading/router.py`: `CATEGORIES` (dòng 61), `category_of` (dòng 64 đến 72, thêm `if r['grp'] == 'fx': return 'fx'` trước nhánh `!= 'crypto'`) và `Literal[...]` của tham số `category` (dòng 76). Hiện FX rơi vào `commodity` (đã thấy trong lần chạy thật: `category: "commodity"`).
5. Web (`web-v2`): `src/features/market/filter.ts` (kiểu `Tab`, danh sách `TABS`, nhánh lọc `fx`: `i.grp === "fx"`), `src/features/market/stats.ts` (`GROUP_LABEL` thêm `fx: "Ngoại hối"`), và `src/lib/api/schema.d.ts` (sinh lại từ openapi). Spec panel đã đọc `trading_hours.sessions` và `tz`.
6. Gợi ý khác từ file tài chính: dải giá lệnh giới hạn riêng cho FX (±1% thay vì ±5%). `price_band_bps` là cấu hình chung, cần đổi contract.

## 6. Lịch sử nến cho engine phân tích
`seed_fx_candles(conn, anchor, count=500, now, seed)` nạp 500 nến đã đóng mỗi khung 1m, 5m, 15m, 1h, 4h, 1d cho từng cặp (30.000 dòng), ghi `available_at = open_time + khung` (qua `upsert_candles`), bỏ qua (cặp, khung) đã đủ nên chạy lại trả 0 và rất nhanh. Lần nạp đầu mất khoảng 30 giây. Mỗi nến lấy 61 mẫu giá cách đều: open = giá đầu, close = giá cuối (= open nến kế), high và low là cực trị mẫu. Nến mở cửa thứ bảy, chủ nhật bị bỏ. Volume = số giây của khung (tương đương 1 tick mỗi giây). `seed_demo.py` đã gọi hàm này. Test đọc lại một nến từ MySQL và so với mô hình.

## 7. Chưa kiểm
- Chạy qua trình duyệt web (`web-v2`): chưa chạm, chưa nhìn thấy nhãn "Mô phỏng" trên giao diện (chỉ kiểm dữ liệu API và nguồn).
- Stack `webv2plat` đang chạy: không đụng; gateway của nó vẫn chạy bản cũ, chưa có FX. Muốn thấy FX phải dựng lại gateway, api và seed (ảnh cần build lại vì `Dockerfile` đổi) và chạy migration 0006 trước seed.
- Gateway Go chạy thật vào thứ bảy, chủ nhật: chỉ kiểm bằng đồng hồ giả trong test (hôm nay thứ ba).
- Hiệu năng nhiều khách xem FX cùng lúc: chưa đo (mỗi cặp phát 1 tick và 6 nến mỗi giây, 10 cặp = 70 tin mỗi giây qua Redis, cộng sổ lệnh và khớp lệnh mô phỏng).
- Gateway chỉ đọc `fx_anchor.json` lúc khởi động: neo ECB mới chỉ có hiệu lực sau khi chạy `scripts/fx_anchor.py`, build lại ảnh gateway rồi khởi động lại. Chưa làm lịch cập nhật hằng ngày. Khi neo đổi, giá nhảy đúng bằng mức ECB đổi trong ngày.
- Frankfurter: một cuộc gọi, ngày hiện tại 21/12/2026 là kết quả thật của ECB trả về lúc chạy; điều kiện sử dụng và giới hạn tần suất không tìm thấy trên trang docs (không yêu cầu khoá); chưa kiểm hành vi khi ECB nghỉ lễ (API trả ngày gần nhất).

## 8. Rủi ro
- **Lệch giá trị tiền nếu bật cặp non-USD khi chưa nối quy đổi (mục 4).** Đã chặn bằng `halted` mặc định; ai chạy `UPDATE ... status='active'` trước khi nối sẽ có lãi lỗ sai hàng trăm lần.
- Lịch sử 500 ngày của khung 1d chỉ dao động trong biên 0,64% quanh neo hiện tại, không phải lịch sử ECB thật (một năm thật EURUSD đi xa hơn nhiều). Trung thực: đây là mô phỏng; nếu muốn đẹp hơn có thể kéo chuỗi ECB hằng ngày (Frankfurter có `from=`) làm neo từng ngày.
- Khung cao không khớp tuyệt đối với khung thấp: high của nến 1h lấy từ 61 mẫu cách phút, nên có thể nhỏ hơn high lớn nhất của 60 nến 1m bên trong (không bao giờ lớn hơn). Chưa kiểm ảnh hưởng đến chỉ báo.
- Lệnh vẫn khớp tại tick mô phỏng của chính hệ thống; khách có thể thấy giá khác thị trường thật tới vài chục pip. Phải giữ nhãn "Mô phỏng" và dòng chú thích ECB trong giao diện.
- Trộn nguồn trong một Hub dùng chung tiến trình: lỗi file neo trong chế độ hỗn hợp chỉ tắt `fxsim` (ghi log), không sập gateway; chế độ riêng `fxsim` thì dừng hẳn.
