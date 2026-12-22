# Kiểm chứng chỉ báo và cách đối chiếu với TradingView

Kết luận: 15 chỉ báo của terminal đã đối chiếu độc lập đạt (SMA, EMA, WMA, VWMA, Bollinger, VWAP, SAR, Supertrend, Volume, RSI, MACD, ATR, Stochastic, OBV, CCI). Hỗ trợ/kháng cự (pivot) chưa có nhãn. Nhãn "chưa kiểm chứng" trên giao diện giờ đọc từ kết quả test, không gán tay. Chưa có con số nào được so với giá trị hiển thị thật của TradingView (mục 7).

## 1. Điều đối chiếu được và không

Đối chiếu được: công thức của ta so với ba nguồn độc lập trên CÙNG nến (mục 4).

Không đối chiếu được bằng cách mở biểu đồ: TradingView lấy nến BITSTAMP:BTCUSD, ta lấy nến OKX. Giá, volume và cả giờ mở nến đều khác nên mọi chỉ báo sẽ lệch dù công thức đúng. Một biểu đồ BTC trên TradingView chỉ cho thấy hình dáng giống, không phải kiểm chứng.

Cách công bằng: đưa đúng 30 nến OKX đã lưu vào TradingView (Pine, mục 5) hoặc bảng tính, rồi so với bảng ở mục 4. Không cào dữ liệu của TradingView.

## 2. Quy trình của dự án

| Việc | Lệnh | Kết quả đã chạy |
|---|---|---|
| Sinh nến OKX thật khung 15m (đã đóng) | `python scripts/fetch_okx_fixture.py BTC-USDT 15m 300 real_btc_15m` | 300 nến, đều cách 900 giây |
| Sinh giá trị Fraction | `python scripts/ref_indicators.py` | `tests/fixtures/ohlcv/expected.json` (4 fixture) |
| Sinh giá trị TA-Lib và `ta` (venv riêng) | `<venv>/Scripts/python scripts/gen_ref_libs.py` | `tests/fixtures/ohlcv/ref_libs.json` |
| Test engine Python | `python -m pytest tests/test_analysis_vs_libs.py tests/test_analysis_indicators.py` | xem docs/reports/t6.md |
| Test web (đối chiếu live với npm) | `cd web-v2; npx vitest run src/lib/charts` | xem docs/reports/t6.md |
| Cập nhật registry nhãn sau khi đổi chỉ báo | `cd web-v2; UPDATE_VERIFICATION=1 npx vitest run src/lib/charts/verification` | ghi `verification.generated.json` |

Nhãn: `CATALOG[k].verified` đọc từ `web-v2/src/lib/charts/verified.ts`, lấy từ `verification.generated.json` do `verification.test.ts` sinh. Quy tắc: đúng khi và chỉ khi có ít nhất hai nguồn độc lập đạt dung sai trên cả bốn fixture. Test so lại số đo thật mỗi lần chạy nên sửa tay JSON sẽ làm test đỏ. Thêm chỉ báo mới mà chưa viết đối chiếu thì nhãn tự là "chưa kiểm chứng".

Dung sai: sai số tương đối tối đa 1e-9, tính theo max(1, |giá trị|) để MACD gần 0 không làm số tương đối phình. Chỗ phụ thuộc quy ước hạt giống thì so từ nến 3x đến 14x chu kỳ và ghi độ lệch khởi động ở mục 6.

Thư viện (phiên bản và giấy phép đọc thật từ package):

| Thư viện | Phiên bản | Giấy phép | Dùng ở |
|---|---|---|---|
| TA-Lib (Python, bản C đi kèm cùng số 0.8.4) | 0.8.4 | BSD-2-Clause | `ref_libs.json`, venv ngoài repo |
| ta (Python) | 0.11.0 | MIT | `ref_libs.json` |
| technicalindicators (npm) | 3.1.0 | MIT | devDependency, chỉ test |
| trading-signals (npm) | 8.4.1 | MIT | devDependency, chỉ test |

Không dùng pandas-ta (chưa thử cài). Không chép mã của thư viện nào vào dự án.

## 3. Định nghĩa và quy ước từng chỉ báo

Nguồn định nghĩa: tài liệu Pine Script v5 (hàm `ta.*`, https://www.tradingview.com/pine-script-reference/v5/) và tài liệu TA-Lib (https://ta-lib.org/functions/, mã gốc https://github.com/TA-Lib/ta-lib/tree/main/src/ta_func). Lưu ý trung thực: trang tham chiếu Pine dựng bằng JavaScript nên công cụ tải trang không đọc được nội dung; công thức Pine dưới đây là kiến thức của người viết, chưa đối chiếu từng chữ với trang. Phần TA-Lib thì đối chiếu bằng cách chạy thật thư viện.

| Chỉ báo | Công thức | Quy ước đã chốt |
|---|---|---|
| SMA | trung bình n đóng cửa | |
| EMA | `a*x + (1-a)*EMA`, a = 2/(n+1) | hạt giống = SMA của n giá đầu (TradingView, TA-Lib) |
| WMA | trọng số 1..n, nến mới nhất nặng n, chia n(n+1)/2 | |
| VWMA | tổng(close*volume)/tổng(volume) trong n nến | tổng volume 0 thì null |
| Bollinger | SMA(n) ± k*sd | sd tổng thể (chia n) như `ta.bb`, TA-Lib; không phải mẫu (n-1) |
| RSI | Wilder: RMA của lãi và lỗ | hạt giống = trung bình thường của n biến động đầu; giá phẳng 50, chỉ tăng 100 (quy ước dự án) |
| MACD | EMA(nhanh) - EMA(chậm); tín hiệu = EMA của đường MACD | hạt giống SMA ở cả ba EMA |
| ATR | RMA của True Range, TR[0] = H-L | hạt giống = trung bình TR[0..n-1] (Pine) |
| VWAP | tổng(hlc3*volume)/tổng(volume) từ đầu ngày | reset 00:00 UTC; volume 0 thì null |
| Parabolic SAR | Wilder, gia tốc đầu 0.02, bước 0.02, tối đa 0.2 | thuật toán TA-Lib `ta_SAR.c` |
| Supertrend | hl2 ± hệ số*ATR, kẹp theo đóng cửa trước (`ta.supertrend`) | ATR là RMA; hướng theo Pine: -1 tăng, +1 giảm |
| Stochastic | 100*(C - thấp nhất n)/(cao nhất n - thấp nhất n); %K = SMA(làm mượt) của giá trị thô; %D = SMA của %K | làm mượt 1 là Fast; cao = thấp thì null |
| OBV | tổng dồn sign(đổi giá đóng)*volume | nến 0 là null, nến 1 là ±volume (Pine); TA-Lib bắt đầu ở volume nến 0 |
| CCI | (TP - SMA(TP))/(0.015*độ lệch tuyệt đối trung bình quanh SMA), TP = hlc3 | độ lệch 0 thì null |

KDJ chưa làm: chưa có hai nguồn độc lập cho công thức K/D đệ quy hạt giống 50, nên không đưa vào danh mục.

## 4. Giá trị kỳ vọng để tự kiểm

<!-- BANG:BAT_DAU -->
### Dữ liệu: 30 nến OKX BTC-USDT 15 phút đã đóng (`tests/fixtures/ohlcv/kiem_chung_30_nen.csv`)

| # | Giờ UTC | Mở | Cao | Thấp | Đóng | Volume |
|---|---|---|---|---|---|---|
| 1 | 2026-12-19 21:00 | 46993.5 | 47334.4 | 46964.2 | 47206.2 | 108.40510962 |
| 2 | 2026-12-19 21:15 | 47205.4 | 47313.6 | 47181.9 | 47198.8 | 39.01110649 |
| 3 | 2026-12-19 21:30 | 47198.9 | 47248.4 | 47171.2 | 47227.4 | 21.87816707 |
| 4 | 2026-12-19 21:45 | 47227.3 | 47315 | 47205.9 | 47223.6 | 38.61764112 |
| 5 | 2026-12-19 22:00 | 47223.9 | 47224.5 | 47003 | 47070.5 | 52.39215535 |
| 6 | 2026-12-19 22:15 | 47071.5 | 47180.8 | 47061.4 | 47146 | 21.69837022 |
| 7 | 2026-12-19 22:30 | 47146.4 | 47217.8 | 47066.5 | 47217.8 | 21.60601976 |
| 8 | 2026-12-19 22:45 | 47219.4 | 47263.6 | 47136.4 | 47167.2 | 28.47417749 |
| 9 | 2026-12-19 23:00 | 47165 | 47210.3 | 47096.1 | 47123.9 | 13.30099993 |
| 10 | 2026-12-19 23:15 | 47123.9 | 47184.4 | 47056.5 | 47122.7 | 45.18980411 |
| 11 | 2026-12-19 23:30 | 47123.2 | 47160 | 47088 | 47124.5 | 13.03266997 |
| 12 | 2026-12-19 23:45 | 47124.6 | 47124.7 | 47070 | 47075.1 | 10.89289464 |
| 13 | 2026-12-20 00:00 | 47075.2 | 47078.7 | 46813.4 | 46931.2 | 56.87653317 |
| 14 | 2026-12-20 00:15 | 46928.3 | 46942.2 | 46866.5 | 46910.3 | 17.62863063 |
| 15 | 2026-12-20 00:30 | 46910.2 | 47022.7 | 46893.7 | 47000.2 | 15.49696272 |
| 16 | 2026-12-20 00:45 | 47000.1 | 47035.9 | 46917.1 | 46978.1 | 6.36059506 |
| 17 | 2026-12-20 01:00 | 46978.1 | 47048.4 | 46950.1 | 47042 | 19.48953629 |
| 18 | 2026-12-20 01:15 | 47041.9 | 47041.9 | 46932.1 | 46956.4 | 11.50236914 |
| 19 | 2026-12-20 01:30 | 46959.9 | 47077.4 | 46938.5 | 46951.3 | 17.32173053 |
| 20 | 2026-12-20 01:45 | 46949.1 | 47063.4 | 46909 | 47009.5 | 15.89218121 |
| 21 | 2026-12-20 02:00 | 47011.1 | 47011.1 | 46764 | 46805.6 | 40.19138745 |
| 22 | 2026-12-20 02:15 | 46807.8 | 46819.6 | 46681.9 | 46715.4 | 58.96962546 |
| 23 | 2026-12-20 02:30 | 46717.9 | 46772.6 | 46650 | 46728.6 | 75.3655907 |
| 24 | 2026-12-20 02:45 | 46728.6 | 46740.6 | 46535.8 | 46666.1 | 61.14107095 |
| 25 | 2026-12-20 03:00 | 46666.2 | 46670.6 | 46140 | 46354.5 | 263.81759729 |
| 26 | 2026-12-20 03:15 | 46354.4 | 46430.9 | 46290.2 | 46428.4 | 59.85779398 |
| 27 | 2026-12-20 03:30 | 46428.4 | 46514.4 | 46403.4 | 46403.4 | 58.63588863 |
| 28 | 2026-12-20 03:45 | 46403.3 | 46516 | 46366.8 | 46499.9 | 30.25644733 |
| 29 | 2026-12-20 04:00 | 46499.9 | 46511.6 | 46412.4 | 46445.1 | 42.79020266 |
| 30 | 2026-12-20 04:15 | 46448.4 | 46532.6 | 46385.7 | 46427.2 | 23.97029438 |

### Giá trị kỳ vọng tại các nến #13, #17, #21, #26, #30

Mỗi ô: Dự án (Fraction) / TA-Lib / technicalindicators / trading-signals. Dấu — là chưa đủ dữ liệu hoặc thư viện đó không có chỉ báo này.

| Chỉ báo | #13 | #17 | #21 | #26 | #30 |
|---|---|---|---|---|---|
| SMA(10) | 47120.25 / 47120.25 / 47120.25 / 47120.25 | 47047.52 / 47047.52 / 47047.52 / 47047.52 | 46965.97 / 46965.97 / 46965.97 / 46965.97 | 46765.78 / 46765.78 / 46765.78 / 46765.78 | 46547.42 / 46547.42 / 46547.42 / 46547.42 |
| EMA(10) | 47107.151082 / 47107.151082 / 47107.151082 / — | 47043.48732 / 47043.48732 / 47043.48732 / — | 46975.286272 / 46975.286272 / 46975.286272 / — | 46700.131366 / 46700.131366 / 46700.131366 / — | 46558.648664 / 46558.648664 / 46558.648664 / — |
| WMA(10) | 47092.654545 / 47092.654545 / 47092.654545 / 47092.654545 | 47015.28 / 47015.28 / 47015.28 / 47015.28 | 46950.152727 / 46950.152727 / 46950.152727 / 46950.152727 | 46655.829091 / 46655.829091 / 46655.829091 / 46655.829091 | 46482.370909 / 46482.370909 / 46482.370909 / 46482.370909 |
| VWMA(10) | 47101.573622 / — / — / 47101.573622 | 47042.260474 / — / — / 47042.260474 | 46938.572631 / — / — / 46938.572631 | 46566.433839 / — / — / 46566.433839 | 46499.91035 / — / — / 46499.91035 |
| Bollinger(10,2) dải trên | 47279.442293 / 47279.442293 / 47279.442293 / 47279.442293 | 47217.159943 / 47217.159943 / 47217.159943 / 47217.159943 | 47109.130108 / 47109.130108 / 47109.130108 / 47109.130108 | 47215.165944 / 47215.165944 / 47215.165944 / 47215.165944 | 46857.962336 / 46857.962336 / 46857.962336 / 46857.962336 |
| Bollinger(10,2) dải dưới | 46961.057707 / 46961.057707 / 46961.057707 / 46961.057707 | 46877.880057 / 46877.880057 / 46877.880057 / 46877.880057 | 46822.809892 / 46822.809892 / 46822.809892 / 46822.809892 | 46316.394056 / 46316.394056 / 46316.394056 / 46316.394056 | 46236.877664 / 46236.877664 / 46236.877664 / 46236.877664 |
| RSI(7) | 21.071232 / 21.071232 / 21.07 / 21.071232 | 46.692557 / 46.692557 / 46.69 / 46.692557 | 28.079949 / 28.079949 / 28.08 / 28.079949 | 21.852022 / 21.852022 / 21.85 / 21.852022 | 29.128966 / 29.128966 / 29.13 / 29.128966 |
| MACD(6,13,4) đường MACD | -71.233261 / -71.233261 / -71.233261 / — | -55.038091 / -55.038091 / -55.038091 / — | -63.897787 / -63.897787 / -63.897787 / — | -163.735159 / -163.735159 / -163.735159 / — | -131.327218 / -131.327218 / -131.327218 / — |
| MACD(6,13,4) tín hiệu | — / — / — / — | -67.104559 / -67.104559 / -67.104559 / — | -57.359799 / -57.359799 / -57.359799 / — | -134.36483 / -134.36483 / -134.36483 / — | -139.648154 / -139.648154 / -139.648154 / — |
| ATR(7) | 147.747275 / 147.747275 / 134.424429 / 147.747275 | 128.689616 / 128.689616 / 121.498276 / 128.689616 | 148.134878 / 148.134878 / 144.253172 / 148.134878 | 196.750753 / 196.750753 / 194.954826 / 196.750753 | 164.979124 / 164.979124 / 164.009727 / 164.979124 |
| CCI(10) | -244.789936 / -244.789936 / -244.789936 / -244.789936 | -26.65993 / -26.65993 / -26.65993 / -26.65993 | -178.810419 / -178.810419 / -178.810419 / -178.810419 | -131.970612 / -131.970612 / -131.970612 / -131.970612 | -47.131288 / -47.131288 / -47.131288 / -47.131288 |
| Stochastic(7,3,3) %K | 27.256831 / 27.256831 / 27.256831 / 27.256831 | 52.471091 / 52.471091 / 52.471091 / 52.471091 | 44.352437 / 44.352437 / 44.352437 / 44.352437 | 26.057729 / 26.057729 / 26.057729 / 26.057729 | 49.668666 / 49.668666 / 49.668666 / 49.668666 |
| Stochastic(7,3,3) %D | 33.275421 / 33.275421 / — / 33.275421 | 40.572221 / 40.572221 / — / 40.572221 | 51.40528 / 51.40528 / — / 51.40528 | 21.602572 / 21.602572 / — / 21.602572 | 43.873159 / 43.873159 / — / 43.873159 |
| Parabolic SAR(0.02, 0.02, 0.2) | 47315 / 47315 / 47334.4 / 47315 | 47276.059869 / 47276.059869 / 47293.953811 / 47276.059869 | 47240.142732 / 47240.142732 / 47256.647535 / 47240.142732 | 46971.301704 / 46971.301704 / 46982.15402 / 46971.301704 | 46638.527774 / 46638.527774 / 46645.035858 / 46638.527774 |
| OBV | -206.540085 / -206.540085 / -206.540085 / -206.540085 | -195.542812 / -195.542812 / -195.542812 / -195.542812 | -248.666118 / -248.666118 / -248.666118 / -248.666118 | -497.371027 / -497.371027 / -497.371027 / -497.371027 | -592.510965 / -592.510965 / -592.510965 / -592.510965 |
| VWAP (reset 00:00 UTC) | 46941.1 / — / 46941.1 / 46941.1 | 46954.122333 / — / 46954.122333 / 46954.122333 | 46942.794511 / — / 46942.794511 / 46942.794511 | 46627.68319 / — / 46627.68319 / 46627.68319 | 46596.099535 / — / 46596.099535 / 46596.099535 |
| Supertrend(5, 2) | 47236.612693 / — / — / 47236.612693 | 47167.080154 / — / — / 47167.080154 | 47167.080154 / — / — / 47167.080154 | 46787.19194 / — / — / 46787.19194 | 46785.334539 / — / — / 46785.334539 |
<!-- BANG:KET_THUC -->

Cột đọc: các chỉ báo đủ dữ liệu ở cả bốn ô đều trùng đến ít nhất 6 chữ số thập phân giữa dự án, TA-Lib và hai thư viện npm, TRỪ các chỗ sau (đều do khác quy ước, không phải lỗi, giải thích ở mục 6): technicalindicators cho ATR và SAR khác trên cửa sổ ngắn 30 nến; technicalindicators làm tròn RSI về 2 chữ số; technicalindicators không có %D thứ hai (ô %K của nó là %K đã làm mượt).

## 5. Tự kiểm bằng Pine hoặc bảng tính

Pine: dán `docs/kiem_chung_30_nen.pine` (sinh từ 30 nến, chưa chạy thử trên TradingView) vào Pine Editor, cuộn biểu đồ tới 30 nến cũ nhất và đọc Data Window ở nến thứ 13, 17, 21, 26, 30. Dữ liệu nằm trong mảng nên không phụ thuộc nguồn nến của biểu đồ. `ta.sar` và `ta.supertrend` chỉ đọc nến của biểu đồ nên hai chỉ báo này phải kiểm bằng bảng tính.

Bảng tính (Excel, Google Sheets), cột A đến F là Giờ, Mở, Cao, Thấp, Đóng, Volume từ hàng 2:
- SMA(10) tại hàng n: `=AVERAGE(E{n-9}:E{n})`
- WMA(10): `=SUMPRODUCT(E{n-9}:E{n}, {1;2;3;4;5;6;7;8;9;10})/55`
- Bollinger: `=AVERAGE(...) ± 2*STDEV.P(...)` (STDEV.P là tổng thể; STDEV.S sẽ lệch)
- EMA(10): hàng thứ 10 là SMA, các hàng sau `=2/11*E{n}+9/11*{ô EMA trên}`
- CCI(10): TP = (C+D+E)/3 mỗi hàng; `=(TP-AVERAGE(TP10))/(0.015*SUMPRODUCT(ABS(TP10-AVERAGE(TP10)))/10)`
- OBV: hàng 3 trở đi `={OBV trên}+SIGN(E{n}-E{n-1})*F{n}`, hàng 2 để trống

Chọn nến theo bảng ở mục 4. Sai khác dưới 1e-6 là do làm tròn hiển thị.

## 6. Chỗ khác quy ước (cả hai đúng, định nghĩa khác) và độ lệch khởi động

Số đo thật lấy từ `verification.generated.json` (mục `conventions`) và các test Python.

| Chỉ báo | Nguồn khác | Khác ở đâu | Độ lệch đo được | Kết luận |
|---|---|---|---|---|
| ATR | TA-Lib gốc, technicalindicators | hạt giống TR[1..n] thay vì TR[0..n-1] | nến 14: tới 3.0e-2 (tương đối theo max(1,x)), từ nến 196: 2.3e-7 | khác quy ước; ta theo Pine. TA-Lib khớp đến 1e-14 khi thêm một nến giả phía trước |
| EMA | trading-signals | hạt giống là giá đầu | từ nến 200 (chu kỳ 20): 6.2e-11 | khác quy ước, co về 0 |
| MACD | TA-Lib MACD gốc | EMA nhanh gieo ở nến slow-1 | từ nến 260: 3.9e-12; ở nến 26: tới 4.8e-2 | khác quy ước; TA-Lib ghép từ EMA khớp 1e-11 |
| SAR | technicalindicators, trading-signals | chọn hướng ban đầu khác TA-Lib | 60 nến đầu tới 1.5e-3; từ nến 60 trùng tuyệt đối (0) | khác quy ước ở khởi động; các lần đảo chiều sau trùng |
| OBV | TA-Lib | bắt đầu ở volume nến 0 | hằng số = volume nến 0 | khác quy ước; trừ hằng số thì khớp 3e-13 |
| OBV | ta (Python) | cộng +volume khi giá đóng BẰNG nến trước | chỉ khác ở nến giá không đổi | thư viện đó sai so với Pine và TA-Lib; ta không theo |
| RSI | technicalindicators | làm tròn kết quả về 2 chữ số | tối đa 0.005 | do làm tròn, dùng ngưỡng 0.005 |
| Stochastic | TA-Lib | %K và %D căn cùng điểm bắt đầu (nến 17) | từ nến 17 trùng 2.4e-14 | chỉ khác chỗ bắt đầu |
| Stochastic, CCI, VWMA, VWAP | TA-Lib | chia cho 0 (giá phẳng, volume 0): TA-Lib trả 0, Pine trả na | không có trong dữ liệu thật | ta trả null (không đoán), có test |

Các nguồn dùng để so khi hạt giống khác (ATR, EMA, MACD) chỉ là "khác quy ước có giải thích" và KHÔNG tính vào hai nguồn bắt buộc của nhãn.

## 7. Việc chưa kiểm

- Chưa so với số hiển thị thật của TradingView (không cào, nến khác nguồn). Bảng mục 4 là phương tiện để bạn tự làm.
- Supertrend: nguồn thư viện chỉ có trading-signals; nguồn thứ hai là Fraction viết theo `ta.supertrend` của Pine (cùng một tác giả với mã của ta, chỉ khác ở cách viết). Mức chắc chắn thấp hơn các chỉ báo còn lại.
- Parabolic SAR dựng sẵn của TradingView có thể thiếu một bước kẹp của Wilder (một script cộng đồng nêu điều này); ta theo TA-Lib. Chưa kiểm số của TradingView.
- Hỗ trợ/kháng cự (pivot): engine Python có, web chưa có phép tính; thuật toán "KHÁNG CỰ(10)" của OKX chưa kiểm.
- KDJ chưa làm.
- Fixture khung 1m, 5m, 1d và hợp đồng khác BTC/DOGE chưa có.
