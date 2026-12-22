# Chỉ báo của engine phân tích: công thức, khởi tạo, warm-up

Cài ở `indicators.py` (Decimal 40 chữ số, không phụ thuộc pandas). Giá trị kỳ vọng độc lập: `scripts/ref_indicators.py` (Fraction) -> `tests/fixtures/ohlcv/expected.json`. Quy ước chung:

- Chuỗi trả về cùng độ dài đầu vào, `None` ở nến CHƯA đủ dữ liệu. Thiếu dữ liệu không bao giờ được đoán hay lấp.
- Mọi chỉ báo của một nến t chỉ phụ thuộc nến 0..t (không nhìn trước).
- Làm tròn CHỈ khi hiển thị (kịch bản, bằng chứng): giá, EMA, SMA, Bollinger, ATR, MACD làm tròn nửa lên theo `price_decimals` của hợp đồng; RSI hai chữ số thập phân. Bên trong không làm tròn.
- Đầu vào giá là `close` trừ khi ghi khác. Nến phải đã đóng, liên tục, đúng thứ tự (module `validate.py`).

| Chỉ báo | Công thức | Tham số mặc định | Khởi tạo | Chỉ số nến đầu có giá trị (warm-up) |
|---|---|---|---|---|
| SMA | trung bình n giá đóng gần nhất | n = 20, 50 | không cần | n-1 (n nến) |
| EMA | `EMA_t = a*x_t + (1-a)*EMA_{t-1}`, a = 2/(n+1) | n = 20 và 50 (kịch bản); 12, 26 (MACD) | **SMA của n giá đầu**, đặt tại chỉ số n-1 | n-1 |
| Bollinger | giữa = SMA(n); trên/dưới = giữa ± k*sd, sd là độ lệch chuẩn **tổng thể** (chia n) | n = 20, k = 2 | không cần | n-1 |
| True Range | `TR_0 = H-L`; `TR_t = max(H-L, abs(H-C_{t-1}), abs(L-C_{t-1}))` | | | 0 |
| ATR (Wilder, RMA) | `ATR_t = (ATR_{t-1}*(n-1) + TR_t)/n` | n = 14 | **trung bình TR_0..TR_{n-1}** tại chỉ số n-1 | n-1 = 13 |
| RSI (Wilder) | `RSI = 100 - 100/(1+AG/AL)`, AG/AL là trung bình Wilder của lãi/lỗ đóng cửa theo biến động `C_t-C_{t-1}` | n = 14 | **trung bình thường của n biến động đầu** (chỉ số 1..n), RSI đầu ở chỉ số n | n = 14 |
| MACD | `line = EMA12 - EMA26`; `signal = EMA9(line)` (hạt giống SMA 9 giá trị line đầu); `hist = line - signal` | 12, 26, 9 | như EMA | line: 25; signal và hist: 33 |
| WMA | trọng số 1..n (nến mới nhất nặng n) chia n(n+1)/2 | n = 10, 20 | không cần | n-1 |
| VWMA | tổng(close*volume)/tổng(volume) trong n nến; tổng volume 0 thì None | n = 20 | không cần | n-1 |
| VWAP | tổng(hlc3*volume)/tổng(volume) từ đầu NGÀY UTC, reset 00:00 UTC; volume 0 thì None | | | 0 |
| Parabolic SAR | Wilder, thuật toán TA-Lib `ta_SAR.c`: hướng đầu theo -DM tại nến 1, SAR đầu = đáy/đỉnh nến 0, kẹp trong biên hai nến gần nhất | gia tốc 0.02, bước 0.02, tối đa 0.2 | như TA-Lib | 1 |
| Supertrend | hl2 ± k*ATR(RMA), kẹp dải theo đóng cửa trước (`ta.supertrend`); hướng Pine: -1 tăng, +1 giảm | n = 10, k = 3 | như ATR | n-1 |
| Stochastic | thô = 100*(C-LL)/(HH-LL); %K = SMA(làm mượt) của thô; %D = SMA(d) của %K; HH = LL thì None | 14, 3, 3 | không cần | thô: k-1; %K: k+smooth-2; %D: k+smooth+d-3 |
| OBV | tổng dồn sign(C_t-C_{t-1})*volume_t; nến 0 là None (như Pine; TA-Lib bắt đầu ở volume_0) | | | 1 |
| CCI | (TP-SMA(TP))/(0.015*độ lệch tuyệt đối trung bình quanh SMA), TP = hlc3; độ lệch 0 thì None | n = 20 | không cần | n-1 |
| Volume | `volume` của nến; `volume_value = volume * close` (xấp xỉ giá trị giao dịch, chưa nhân cỡ hợp đồng) | | | 0 |
| Pivot đỉnh/đáy | đỉnh i nếu `high_i >= mọi high trong [i-left, i+right]`; đáy i nếu `low_i <=` mọi low trong cùng cửa sổ (bằng nhau cũng tính, như `okx_scalper.find_pivots`) | left 10, right 3 | | pivot i chỉ BIẾT TỪ nến i+right (đủ right nến xác nhận); không có pivot ở i < left |
| Hỗ trợ/kháng cự theo pivot | tại nến t: giá pivot đáy/đỉnh mới nhất có `i + right <= t`; đường bậc thang | left 10, right 3 | | nến đầu có pivot xác nhận (i đầu + right) |

Giá trị thiếu (None, NaN, vô cực) giữa chuỗi: nến đó là None và chỉ báo KHỞI ĐỘNG LẠI sau khoảng trống (cùng quy tắc với web-v2, test `test_missing_values_reset_indicator`). Chu kỳ phải là số nguyên >= 1, sai thì `ValueError` (web: `RangeError`). Chia cho 0 (giá phẳng ở Stochastic/CCI, volume 0 ở VWMA/VWAP) trả None, không đoán; RSI giữ quy ước 50/100 của dự án.

Đối chiếu độc lập (TA-Lib, ta, technicalindicators, trading-signals, Fraction), số đo và chỗ khác quy ước: `docs/KIEM_CHUNG_CHI_BAO.md`, `tests/test_analysis_vs_libs.py`, `web-v2/src/lib/charts/verification.test.ts`.

Dữ liệu ngắn hơn warm-up: trả `None` cho các nến đó, không có giá trị tạm. `validate`/`analyze` trả `insufficient_data` nếu số nến liên tục < `EMA chậm + left + right` (63 theo mặc định).

## Ghi chú về quy ước, so với thư viện khác

- EMA và RMA có hạt giống SMA như TradingView và `web-v2/src/lib/charts/indicators.ts`. pandas `ewm(adjust=False)` mặc định dùng giá đầu làm hạt giống nên **khác ở những nến đầu** (sai khác co về 0 theo cấp số nhân: sau 250 nến, EMA20 lệch dưới 1e-9 và EMA50 dưới 3e-5 so với giá, đo trên ba fixture). Khớp tuyệt đối khi đặt hạt giống SMA (xem `test_against_pandas`).
- bot `okx_scalper` cũ (đã gỡ) dùng ATR trung bình trượt đơn giản (`rolling(14).mean()`) trong `calculate_indicators` và RMA hạt giống giá đầu trong `tv_indicators`; engine mới dùng RMA hạt giống SMA như TradingView. Không thay đổi `okx_scalper`.
- ATR: TradingView đặt `TR_0 = H-L` rồi RMA, hạt giống SMA của n TR đầu; engine làm y như vậy (khác bản Wilder gốc bắt đầu TR ở nến thứ hai).
- RSI giá phẳng (không lãi không lỗ) = 50; chỉ có lãi = 100 (cùng quy ước với web-v2).
- Bollinger dùng độ lệch chuẩn tổng thể (chia n), không phải mẫu (n-1).

## Chỉ báo dùng trong quy tắc kịch bản (đợt đầu)

Chỉ dùng chỉ báo đã đối chiếu (bảng ở README.md, mục Kiểm chứng): EMA20 và EMA50 (xu hướng, lọc nến vượt vùng), ATR14 (bề rộng vùng, mốc vô hiệu), pivot đỉnh/đáy có xác nhận (vùng A). RSI, MACD, Bollinger, SMA, Volume đã đối chiếu và cung cấp cho giao diện nhưng CHƯA nằm trong quy tắc kịch bản.

## Thuật toán hỗ trợ/kháng cự của OKX ("KHÁNG CỰ(10)")

Thuật toán nội bộ của OKX **chưa kiểm**. Engine dùng pivot có xác nhận ở trên; con số 10 của OKX có thể là cửa sổ trái nhưng chưa xác nhận, và OKX có thể không dùng cửa sổ phải. Đường của engine không đảm bảo trùng đường vẽ của OKX.
