# Báo cáo nghiệm thu terminal giao dịch demo

Cập nhật lần cuối: 2026-12-21. Người nghiệm thu: Claude (chạy lại lệnh, không tin báo cáo của agent). Kế hoạch: `docs/superpowers/plans/2026-12-21-okx-style-terminal.md`.

Quy ước: **Đã kiểm** = mình chạy lại và thấy kết quả. **Agent báo** = chỉ có báo cáo của agent. **Chưa kiểm** = chưa ai chạy.

## 1. Quyết định đã chốt

| Quyết định | Nội dung |
|---|---|
| Cách dựng | Tự viết, không cào hay sao chép mã, biểu tượng, nhãn hiệu của OKX. Dựng từ số đo bố cục và màu |
| Chế độ | Toàn bộ là DEMO: tiền ảo, lệnh khớp trong mô phỏng, giá thật chỉ đọc |
| Giao diện | Một theme, mặc định tối, màu từ token |
| Hạn mức tiền ảo | Tối đa 10.000 USD tổng mỗi tài khoản (hiểu là tổng, chưa xác nhận lại với người dùng) |
| Danh mục | BTC/ETH có kỳ hạn; 100 crypto vĩnh cửu doanh số cao nhất; hợp đồng hàng hóa của OKX; không cổ phiếu |
| Hợp đồng | Mô phỏng tuyến tính quy ra USD (đơn giản hóa so với hợp đồng ngược của OKX) |
| Chỉ số sợ hãi | Một chỉ số cho cả thị trường crypto (alternative.me), không gán cho từng coin |

## 2. Gói T2: engine chỉ báo và kịch bản (đã nghiệm thu)

| Kiểm tra | Lệnh | Kết quả | Mức |
|---|---|---|---|
| Test engine | `python -m pytest tests/test_analysis_indicators.py tests/test_analysis_scenario.py -q` | 62 đạt | Đã kiểm |
| Đối chiếu TypeScript với giá trị tính độc lập | `node scripts/compare_ts_indicators.mjs` | 54/54 đạt, sai số tối đa khoảng 1.4e-15 | Đã kiểm |
| Test API kịch bản + hợp đồng | `pytest tests/test_contracts.py tests/test_analysis_scenario.py tests/test_analysis_api.py tests/test_api_core_contract.py` | 68 đạt (có Docker) | Đã kiểm |
| Không dùng nến tương lai | `pytest tests/test_analysis_no_lookahead_accept.py` (mình viết) | 3 đạt: đổi hoặc cắt nến sau k không đổi kết quả tại k; `sr_lines` tại t chỉ phụ thuộc nến 0..t | Đã kiểm |
| Backtest quy tắc kịch bản | không có | không có số liệu thắng/lãi | Chưa kiểm |
| "KHÁNG CỰ(10)" của OKX | không có | engine dùng pivot có xác nhận riêng, có thể không trùng | Chưa kiểm |
| Giờ nghỉ phiên của hợp đồng | không có | chưa truyền vào engine; hợp đồng có giờ nghỉ bị cắt ở khoảng trống | Chưa kiểm |

Lỗi mình tự gây và đã sửa: lần đầu viết `idea` nullable sai chuẩn OpenAPI 3.0 làm hỏng 13 test, đã đổi thành `nullable: true` ở schema `ScenarioIdea`. Commit `0e5ac38`.

Đề nghị của T2 chưa nhận: thêm trạng thái "đã chạm mục tiêu"; cho phép `levels` rỗng khi đi ngang.

## 3. Gói T1: dữ liệu và API (đã nghiệm thu một phần)

| Kiểm tra | Cách làm | Kết quả | Mức |
|---|---|---|---|
| Backend chạy thật | `fbtdemo-*` (api, worker, gateway, mysql, redis) đang chạy, đăng nhập bằng tài khoản seed | Đăng nhập được, `/v1/me` trả đúng | Đã kiểm |
| Giá thật so với OKX | 4 mẫu BTC-USDT-SWAP, gọi API của ta rồi gọi OKX ngay sau | 3/4 mẫu khớp tới 0,1 giá; mẫu còn lại lệch 4,1 USD (0,009%) do độ trễ khoảng 1 giây giữa hai lần gọi | Đã kiểm, mẫu nhỏ, một mã |
| Số hợp đồng | `GET /v1/instruments` | `X-Total-Count: 147`, lọc `category=alt` chạy, có `price`, `bid`, `ask`, `change_24h`, `volume_24h` | Đã kiểm |
| Hạn mức 10.000 USD | `GET /demo/fund-status`, nhận lần nữa | `received_total=10000, remaining=0`; nhận thêm bị 422 `demo_fund_limit_reached` | Đã kiểm |
| Lãi lỗ tính tay, SOL-USDT | mua 10 hợp đồng thị trường rồi đóng | vào 57,67, ra 57,68, kỳ vọng (57,68 - 57,67) x 10 x 1 = 0,10; hệ thống ghi `realized_pnl=0.10`, sổ cái `pnl_settle=0.10`, số dư 11000 thành 11000,10 | Đã kiểm |
| Ký quỹ và lãi lỗ chưa chốt, BTC-USDT-SWAP | vị thế sẵn có 1 hợp đồng, vào 45315,7, giá đánh dấu 45260,9 | ký quỹ 22,65785 = 45315,7 x 0,01 x 5%; lãi lỗ chưa chốt (45260,9 - 45315,7) x 0,01 = -0,548, khớp | Đã kiểm |
| Phí | `commission_per_lot=0` | kết quả trên là phí 0; chưa kiểm dòng có phí | Chưa kiểm |
| Test pytest của T1 | `pytest tests/test_contracts.py tests/test_api_core_contract.py tests/test_api_demo_fund.py tests/test_api_market_catalog.py` | 40 đạt | Đã kiểm. Các nhóm test khác (khoảng 194 theo báo cáo của T1) chưa chạy lại |

Hợp đồng đã cập nhật theo đề xuất của T1: `Instrument` có giá và nhóm, `/instruments` có lọc và `X-Total-Count`, thêm `/demo/fund-account`, `/demo/fund-status`, `/demo/reset-account`, `/market/sentiment`, mã lỗi mới.

Chưa kiểm hoặc còn rủi ro (theo T1, mình đồng ý): vị thế hợp đồng kỳ hạn khi đáo hạn không được thanh toán (BTC-USD-261225 hết hạn 25/12/2026, XAU-USD-26Z cuối năm); P&L tuyến tính cho kỳ hạn BTC-USD/ETH-USD là đơn giản hóa so với hợp đồng ngược; nến kỳ hạn và altcoin chỉ có qua cache OKX; tải nhiều người xem chưa đo. Báo cáo đầy đủ: `docs/reports/t1.md`.

## 4. Gói T3: terminal web-v2 (đang chạy)
Chưa có báo cáo. Mình đã thấy trên trình duyệt: trang `/trade/...` còn là chỗ giữ chỗ lúc kiểm; trang ví và thị trường còn nền sáng lệch theme; giá mock BTC 98.670 sai so với OKX 45.165 (đã giao sửa).

## 5. Gói T5: giá trực tiếp (đã nghiệm thu một phần)

| Kiểm tra | Lệnh | Kết quả | Mức |
|---|---|---|---|
| Test Go gateway (vet, race, Redis thật) | `sh services/gateway/run-tests.sh` | Lần 1: 1 fail (`TestProducerSetsTickLastKey`, lỗi DNS Docker `lookup gwtest-...-redis: i/o timeout`, nhiều agent dùng Docker cùng lúc). Lần 2: PASS, 36 test, 9.7 giây | Đã kiểm (có một lần chập chờn do môi trường) |
| Hook web `useLiveMarket` | `npx vitest run src/lib/live` | 9/9 đạt | Đã kiểm |
| Số đo OKX thật (3509 tin trong 40 giây, độ trễ books p50 73 ms, p95 112 ms, ngắt nối lại sau khoảng 1.3 giây) | `OKX_LIVE=1 go test -run TestOKXLive` | T5 báo, mình chưa chạy lại | Agent báo |
| Trình duyệt thật nối gateway thật | không có | chưa ai chạy | Chưa kiểm |
| Chạy ngâm nhiều giờ, giới hạn 480 lệnh đăng ký mỗi giờ, load test | không có | chưa chạy | Chưa kiểm |

Quyết định của T5: dùng kênh `books` (không có checksum nên kiểm liên tục bằng `seqId`), mỗi tin gửi xuống là ảnh chụp đầy đủ top-25, gộp tối đa 10 tin/giây, đăng ký OKX theo nhu cầu có chờ 20 giây, cổng 443 thay cho 8443. Báo cáo đầy đủ: `docs/reports/t5.md`.

Đề nghị hợp đồng của T5 chưa nhận: thêm kiểu tin `orderbook` và `trades` vào `events.schema.json`, tham số `book=1`, `trades=1`, trường `id` cho `TradePrint`.

### T5, vòng 2: gateway hỗn hợp (đã nghiệm thu)

| Kiểm tra | Kết quả | Mức |
|---|---|---|
| Test Go (`run-tests.sh`, vet, race, Redis thật) | 40 PASS (T5 báo 40 PASS, 3 SKIP) | Đã kiểm |
| Build lại image và khởi động `webv2plat-gateway-1` | chạy với `GATEWAY_SOURCE=okx,scenario`, log "nguồn=okx,scenario" | Đã kiểm |
| Đường WebSocket thật qua gateway, 10 giây, mã BTC-USDT-SWAP và XAU-USD | 65 tick BTC (khoảng 6,5 tick/giây), 85 tin sổ lệnh BTC, 46 gói giao dịch BTC; XAU mô phỏng 10 tick, 11 sổ lệnh; tick BTC đầu tiên sau 129 ms | Đã kiểm, mẫu một lần |
| Giá BTC từ gateway so với OKX ngay sau đó | 45438,9 và 45438,9 | Đã kiểm, một mẫu |
| Độ trễ OKX đến client p50 119 đến 126 ms, p95 168 đến 175 ms | T5 báo | Agent báo |
| Đếm lệnh đăng ký trên OKX thật, chạy ngâm 1 giờ | chưa làm | Chưa kiểm |

### 5b. Gói T6: kiểm chứng chỉ báo (đã nghiệm thu một phần)
| Mục | Kết quả | Mức chắc chắn |
|---|---|---|
| `pytest` test_analysis_vs_libs, indicators, scenario, no_lookahead | 96 đạt | Đã kiểm, tôi chạy lại |
| `vitest src/lib/charts` | 114 đạt | Đã kiểm |
| `compare_ts_indicators.mjs` (web so với engine) | 72/72 đạt | Đã kiểm |
| `tsc --noEmit` | sạch | Đã kiểm |
| `verification.generated.json` có nguồn, số điểm, sai số tối đa từng chỉ báo | đọc đầu file, đúng cấu trúc | Đã kiểm một phần |
| 15 chỉ báo đạt từ 2 nguồn độc lập trở lên, sai số ≤ 1,6e-11 | T6 báo | Agent báo |
| So với số hiển thị thật của TradingView | chưa làm (trang dựng bằng JS) | Chưa kiểm |
| Pivot hỗ trợ kháng cự vẫn "chưa kiểm chứng" | đúng thực tế | Đã kiểm theo báo cáo |
| Vẽ SAR (chấm), Supertrend (đổi màu), ATR/CCI/OBV/Stochastic ngoài khung giá bằng mắt | chưa xem | Chưa kiểm |

Lưu ý: Supertrend, VWMA, Volume chỉ có 2 nguồn; nguồn Fraction của Supertrend cùng tác giả với mã của ta. `tokens.test.ts` bắt mã hex cứng `#4c9fba` ở `drawing-layer.ts:11` (file của T3), cần T3 sửa.

### 5c. Gói T4: chat phân tích (đã nghiệm thu một phần)
| Mục | Kết quả | Mức chắc chắn |
|---|---|---|
| `vitest src/features/analysis` | 75 đạt | Đã kiểm, tôi chạy lại |
| `tsc --noEmit` | sạch | Đã kiểm |
| Từ cấm ("nên mua", "chắc chắn", "sẽ tăng"...) | chỉ nằm trong danh sách lọc `BANNED`, không có trong câu trả lời; test quét mọi mẫu | Đã kiểm (grep) |
| Ảnh `analysis-1920-dark.png`: câu điều kiện, khối "Gợi ý tham khảo", dòng chân đúng nguyên văn, đường kịch bản nét đứt | đúng | Đã kiểm bằng mắt |
| Playwright mock 5/5, panel đóng thì 0 request | T4 báo | Agent báo |
| Chạy với backend thật (bị khoá tài khoản nên chưa chạy) | chưa | Chưa kiểm |
| Ghép vào terminal thật (state tf, nút ở info bar, điền phiếu lệnh) | giao T3 | Chưa làm |

Lưu ý: ảnh dùng kịch bản mẫu trên nến giả. Ngưỡng 1,5% khi điền phiếu lệnh do T4 tự đặt, chưa có căn cứ thống kê.

### 5d. Gói T3: terminal web-v2 (đã nghiệm thu một phần)
| Mục | Kết quả | Mức chắc chắn |
|---|---|---|
| `tsc --noEmit` | sạch | Đã kiểm |
| `vitest run` toàn bộ | 556 đạt | Đã kiểm |
| Ảnh terminal BTC-USDT 1920x1080 nền tối, đăng nhập client2, cổng 3100 | giá 45.621,6 đang chạy, chấm xanh cạnh giá, sổ lệnh, phiếu lệnh, nút "Phân tích", tài sản (đã nhận 10.000/10.000) | Đã xem bằng mắt |
| Chữ "Giá chậm / lệch lúc khớp" | không còn ở giao diện giá; còn nhãn "Dữ liệu cũ" trong khung phân tích khi engine trả `stale_feed` | Đã kiểm bằng grep |
| Playwright 27 đạt, 2 lỗi (chart-workspace của gói vẽ đang dở; hình học 390 lặt vặt) | T3 báo | Agent báo |
| Lệch cạnh panel so với bảng spec ≤ 1 px; chia dọc lệch ảnh OKX khoảng 93 px | T3 báo | Agent báo |
| Lighthouse mobile /markets 76 (CLS 0,15 chưa hết) | T3 báo, 1 lần đo bản mock | Agent báo |
| Backend thật: lệnh thị trường, lệnh chờ, huỷ, đóng vị thế, 0 lỗi HTTP | T3 báo | Agent báo (T1 đã kiểm tay P&L riêng) |
| Chớp giá bằng mắt, máy chủ trả `price_unavailable` khi giá cũ | chưa | Chưa kiểm |

Vấn đề: mật khẩu `@demo.test` trên webv2plat bị đổi giữa phiên (không rõ ai); mình đặt lại 12345678 (5 tài khoản). Ngăn giá bị ép còn khoảng 15% khi bật 5 ngăn chỉ báo (đề xuất giới hạn 3 ngăn). Các file `terminal.tsx`, `chart-panel.tsx`, `price-chart.tsx`, `drawing-layer.ts` và 3 file vẽ chưa commit vì còn dính công việc dở của gói vẽ.

## 6. Việc chưa làm
Chat phân tích (T4), công cụ vẽ, CRM/IB, báo cáo ECharts, đồng bộ tin, bảo mật B1 đến B6, CI trên GitHub, Nginx và SSL, kiểm Python 3.12, kiểm clone sạch rồi build compose.

## 7. Mẫu báo cáo mỗi gói phải nộp
Mỗi gói ghi vào `docs/reports/<gói>.md`: danh sách commit; bảng lệnh đã chạy và kết quả thật (số test, thời gian); số đo (độ trễ, lệch giá, KB bundle, độ lệch pixel); việc chưa kiểm; đề xuất thay đổi contract; quyết định tự chọn và lý do.
