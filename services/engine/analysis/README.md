# services/engine/analysis: engine kịch bản có điều kiện

Hàm thuần, tất định, bằng Python (Decimal), không phụ thuộc pandas. Từ nến ĐÃ ĐÓNG của MỘT mã và MỘT khung, sinh kịch bản đúng schema `Scenario` của `contracts/openapi.yaml`. Giao diện và chat dùng đúng kết quả này; không có đường tính khác. Công thức chỉ báo: `INDICATORS.md`.

```
nến (Bar) ──> validate ──lỗi──> insufficient_data (lý do cụ thể, không lấp nến)
                 │ ok (đoạn liên tục mới nhất)
                 ├── đủ min_bars? không ──> insufficient_data
                 ├── feed cũ? có ──> stale_feed (không idea)
                 v
   indicators: EMA20/EMA50, ATR14, pivot đỉnh/đáy (chỉ pivot i+right <= t)
                 v
   theo dõi tối đa 3 vùng pivot mỗi phía: waiting -> armed -> triggered -> (expired | invalidated)
                 v
   chọn kịch bản ưu tiên ──> Scenario {status, bias, context, reason, evidence, levels, path, idea?, engine_version, input_hash}
```

File: `validate.py` (kiểm tra đầu vào), `indicators.py`, `scenario.py` (`analyze`, `replay`, `Params`), `INDICATORS.md`. API: `services/api/analysis/router.py` (`GET /v1/analysis/scenario`).

## Quy tắc kịch bản (bộ nhỏ, dựa trên pivot, S/R flip và EMA của okx_scalper)

Tại nến đóng cuối t, mỗi pivot đỉnh (vùng kháng cự, phía MUA) hoặc pivot đáy (hỗ trợ, phía BÁN) ĐÃ xác nhận (chỉ số `i + right <= t`, mặc định left 10, right 3) trong 3 pivot gần nhất mỗi phía là một "vùng A". Mọi mốc cố định từ nến xác nhận `c = i + right`, nên chạy lại ở nến sau cho cùng mốc:

- Vùng A (phía mua): `zone_high = đỉnh pivot` (cũng là `trigger`), `zone_low = zone_high - 0.6*ATR14(c)`. Mốc vô hiệu C = `zone_low - 0.25*ATR14(c)`. Phía bán đối xứng (vùng nằm trên đáy pivot).
- Mục tiêu B: mốc cấu trúc gần nhất (pivot cùng phía đã biết tại c, chưa bị đóng cửa phá, cách trigger >= 1R) và mốc 2R; sắp gần trước. R = khoảng trigger tới C.
- `waiting`: chưa nến nào đóng vượt trigger (hoặc có nến đóng vượt nhưng EMA20 không cùng chiều EMA50: reason ghi "EMA không cùng chiều", chưa tính là vượt). Chỉ hiện vùng cùng chiều EMA, hoặc vùng vừa bị đóng vượt nhưng EMA ngược chiều (để giải thích).
- `armed`: một nến đã ĐÓNG vượt trigger khi EMA20 > EMA50 (mua) hoặc EMA20 < EMA50 (bán). Chờ nhịp kiểm tra lại.
- `triggered`: nến sau đó chạm lại mép vùng (low <= trigger khi mua) và ĐÓNG trên trigger (giữ vùng). Theo dõi mục tiêu đầu.
- `invalidated`: nến đóng dưới C (mua) hoặc trên C (bán). Kiểm tra trước mục tiêu trong cùng nến (bi quan như backtest).
- `expired`: chạm mục tiêu đầu; hoặc quá 12 nến sau nến vượt mà không có nhịp kiểm tra lại; hoặc quá 30 nến sau triggered.
- `insufficient_data`, `stale_feed`: xem sơ đồ. Kịch bản đã kết thúc vẫn được báo 3 nến, sau đó chuyển sang vùng kế.
- Không có vùng đáng theo dõi: `waiting` với bias theo EMA (`range` nếu EMA20 = EMA50) và `levels` rỗng hoặc chỉ biên đi ngang.
- `idea` CHỈ khi status là armed/triggered, có mục tiêu, và R:R sau phí >= 1.0. Vào tại vùng `[zone_low, zone_high]`, R:R tính tại mép gần (bất lợi nhất) tới mục tiêu ĐẦU, đã trừ phí `fee_rate` (0.05%/chiều, tham số) trên giá trị danh nghĩa; chưa tính trượt giá và funding; câu giả định nằm trong `fee_assumption`. KHÔNG có xác suất thắng. Mọi giá (levels, path, idea) là bội của `tick_size`: vùng làm tròn ra ngoài, stop ra ngoài, mục tiêu vào trong.
- `path`: mốc đầu là giá đóng cửa gần nhất (dữ liệu); các mốc sau là đúng `trigger` và `targets`, thời gian là ước lượng (`as_of + k*khung`), nhãn ghi "thời gian ước lượng".
- `as_of` trong kết quả là GIỜ MỞ (giây Unix) của nến đóng cuối cùng được dùng (cùng quy ước `Candle.time`).

## Chạy replay một đoạn

```python
import csv
from services.engine.analysis import Bar, replay, analyze

rows = csv.DictReader(open('tests/fixtures/ohlcv/synthetic_scenarios_1h.csv'))
bars = [Bar.of(r['time'], r['open'], r['high'], r['low'], r['close'], r['volume']) for r in rows]
kw = dict(symbol='SYN', timeframe='1h', tick_size='0.01', price_decimals=2)
for k, row in enumerate(replay(bars, **kw)):          # (as_of, status, reason) tại từng nến đóng
    if k in (61, 62, 74, 83, 84, 117, 123, 125):
        print(k, row.status, row.reason[:90])
print(analyze(bars[:84], **kw)['idea'])               # kịch bản tại nến 83
```

Kết quả kỳ vọng trên bộ nến tổng hợp (test: `tests/test_analysis_scenario.py`):

| Nến | Trạng thái | Vì sao |
|---|---|---|
| 0..61 | insufficient_data | chưa đủ 63 nến liên tục (EMA50 + pivot) |
| 62..73 | waiting | đủ dữ liệu, giá còn dưới kháng cự 117.31 (đỉnh nến 56) |
| 74 | armed | nến đầu tiên ĐÓNG trên 117.31, EMA20 > EMA50 |
| 83 | triggered | low 117.25 chạm lại, đóng 118.0 > 117.31: giữ vùng; có idea mua |
| 84 | expired | high chạm mục tiêu đầu 118.49 |
| 117 -> 123 -> 125 | armed -> triggered -> invalidated | vượt 129.26, giữ lại, rồi nến 125 đóng dưới C 128.47 |
| 195 | waiting | đóng trên đỉnh 115.26 nhưng EMA20 < EMA50 nên chưa tính là vượt |

## Chỗ kiểm: nến nào, chỉ báo ở đâu, quy tắc nào, vì sao cùng dữ liệu cùng kết quả

- Nến nào được dùng: `evidence` mục "Nến dùng" (số nến, giờ mở đầu/cuối, ghi chú nếu đã bỏ nến cũ trước một khoảng trống). Chỉ nến ĐÃ ĐÓNG: API chỉ đọc `available_at <= bây giờ` và `giờ mở + khung <= bây giờ`; engine từ chối nến `closed=False` hoặc chưa đóng theo `now`.
- Giá trị chỉ báo: `evidence` (Giá đóng cửa, EMA20, EMA50, ATR14, Pivot neo kèm giờ nến pivot và nến xác nhận, nến vượt, nến kiểm tra lại), làm tròn theo `price_decimals`. Đối chiếu độc lập: `tests/fixtures/ohlcv/expected.json`.
- Quy tắc nào tạo kịch bản: `reason` (câu nói trạng thái và nến gây ra) và `context` (vùng, pivot neo, xu hướng EMA); mã ở `scenario.py::_setup` (máy trạng thái, 30 dòng) và `analyze` (chọn ưu tiên).
- Cùng dữ liệu cho cùng kết quả: không có số ngẫu nhiên, không đọc đồng hồ (chỉ nhận `now` truyền vào), không cache; mọi phép tính bằng Decimal cố định 40 chữ số; `input_hash` = SHA-256 của {phiên bản engine, mã, khung, tick, price_decimals, tham số, các nến đã dùng (chuẩn hoá số), cờ feed cũ}. Chạy lại: cùng hash, cùng nội dung. Đổi một nến hoặc một tham số: hash đổi. Nến sau `as_of` không nằm trong hash.
- Không nhìn trước: tại t chỉ thấy pivot có `i + right <= t`; test đổi toàn bộ nến sau t thành giá cực đoan mà kết quả tại t không đổi.
- Dữ liệu xấu: nến trùng, sai thứ tự, lệch lưới thời gian khung, OHLC sai, lẫn mã/khung (qua nhãn của nến), nến chưa đóng -> `insufficient_data` kèm lý do; khoảng trống -> không lấp, chỉ dùng đoạn liên tục mới nhất (ghi trong bằng chứng), còn quá ngắn thì `insufficient_data`. Phiên nghỉ khai báo qua `Params.session_breaks` (mặc định không có).

## Kiểm chứng

| Việc | Lệnh | Kết quả (21/12/2026) |
|---|---|---|
| Chỉ báo và kịch bản (không Docker) | `python -m pytest tests/test_analysis_indicators.py tests/test_analysis_scenario.py -q` | 62 đạt |
| API với MySQL + Redis thật | `python -m pytest tests/test_analysis_api.py -q` | 9 đạt |
| Đối chiếu TypeScript | `node scripts/compare_ts_indicators.mjs` | 54/54 đạt (lệch <= 1e-15 so với giá) |
| Đối chiếu độc lập TA-Lib, ta, Fraction; chỉ báo P2; bài toán biên (gói T6) | `python -m pytest tests/test_analysis_vs_libs.py -q` | 25 đạt |
| Sinh lại giá trị kỳ vọng | `python scripts/ref_indicators.py` | ghi `tests/fixtures/ohlcv/expected.json` |

## Giới hạn đã biết

- Bộ quy tắc nhỏ, CHƯA backtest: không có số liệu lãi/thắng nào. R:R là hình học của kịch bản, không phải kỳ vọng lợi nhuận.
- Pivot cần right nến xác nhận nên vùng mới đến trễ right nến. Hợp đồng có giờ giao dịch (`trading_hours`) chưa được truyền vào `session_breaks`: chuỗi có phiên nghỉ sẽ bị cắt ở khoảng trống cho tới khi nối. Chưa kiểm trên hợp đồng mô phỏng thật.
- Feed cũ: so nến đóng cuối với `now` theo bội khung (mặc định 2 khung); chưa tính ngày nghỉ cuối tuần.
- Engine dùng tối đa 500 nến cuối do API cung cấp; EMA có hạt giống ở đầu cửa sổ nên giá trị phụ thuộc cửa sổ (đã ghi trong hash vì nến là đầu vào).
