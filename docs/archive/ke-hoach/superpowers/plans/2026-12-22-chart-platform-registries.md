# Nền tảng biểu đồ: chỉ báo, công cụ vẽ, xem lại nến (kiến trúc đăng ký module)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mở rộng biểu đồ web-v2 tới bộ chỉ báo và công cụ vẽ gần đủ như TradingView (tự viết, không sao chép), có thêm/sửa/xoá/hoàn tác/lưu, xem lại nến, mà mỗi chỉ báo hoặc công cụ mới chỉ là MỘT file module, không sửa file lõi.

**Architecture:** Ba registry độc lập trên cùng một lõi: `IndicatorRegistry` (tính toán thuần, nhân quả), `DrawingToolRegistry` (vẽ + chạm trúng), `ReplayCursor` (cắt nến theo con trỏ). Lõi (`price-chart.tsx`, lớp vẽ, bảng chỉ báo, thanh công cụ) chỉ lặp qua registry. Test tự sinh theo registry (nhân quả, đối chiếu, vẽ/chạm) nên thêm module là có test.

**Tech Stack:** Next.js 15, TypeScript strict, Lightweight Charts 5.4 (Apache-2.0) + primitives, vitest, Playwright, Python engine (`services/engine/analysis`), TA-Lib/`ta`/`technicalindicators`/`trading-signals` làm nguồn đối chiếu.

**Spec:** `docs/DAC_TA_BIEU_DO.md`, `docs/DAC_TA_TERMINAL_DEMO.md` (nguyên tắc DEMO), `docs/KIEM_CHUNG_CHI_BAO.md` (quy ước kiểm chứng), nghiên cứu Codex `C:\Users\HP\Documents\Codex\2026-12-22\new-chat\Finalbottrade.html` (tham khảo, chưa kiểm hết, mọi con số trong đó coi là "chưa kiểm" tới khi test).

## Global Constraints
- Tự viết. Không chép mã, biểu tượng, chữ hay giao diện của TradingView/OKX. Chỉ dùng công thức công khai và thư viện giấy phép MIT/Apache/BSD làm nguồn ĐỐI CHIẾU trong test (devDependency).
- Màu chỉ lấy từ token (`cssColors()`); không mã hex cứng (có test `tokens.test.ts`).
- Số tiền và giá giữ chuỗi/Decimal ở biên API; chỉ báo tính trên `number` ở web nhưng phải khớp engine Python tới 1e-9 tương đối trên 4 fixture.
- Mọi chỉ báo phải NHÂN QUẢ: `compute(bars[0..i])[i]` bằng `compute(bars)[i]` với mọi i. Chỉ báo cần xác nhận về sau (pivot, ZigZag, SMC) phải đánh dấu `confirmsLate: true` và chỉ phát giá trị sau khi đủ nến xác nhận.
- Nhãn "đã kiểm chứng" chỉ sinh từ `verification.generated.json`; không gán tay.
- Công cụ vẽ lưu neo theo (thời gian, giá), không theo pixel; đổi khung giờ vẫn đúng chỗ.
- DEMO: chế độ xem lại KHÔNG gửi lệnh; phiếu lệnh bị khoá khi đang xem lại.
- Không sửa `contracts/` (chỉ người nghiệm thu), không đụng Hetzner, không push.
- Sở hữu thư mục (tránh đụng nhau): `lib/charts/**` và `lib/charts/indicators/**` (gói I); `features/trade/chart/drawings/**` (gói D); `features/trade/terminal.tsx`, `info-bar.tsx`, `ticket.tsx` (T3); `features/analysis/**` (T4, xong).

## Review Focus
- Chỉ báo "vẽ lại" (pivot, ZigZag, SMC): khi xem lại phải không lộ tương lai. Test nhân quả bắt được.
- Đổi khung giờ hoặc đổi mã khi đang có hình vẽ: hình giữ đúng (time, price), không vẽ ngoài khung, không văng lỗi.
- Tham số sai (chu kỳ 0, âm, số lẻ, chuỗi nến ngắn hơn chu kỳ): trả rỗng hoặc lỗi rõ, không làm sập biểu đồ.
- Xem lại ở nến đầu (0 lịch sử), nến cuối, và khi nến trực tiếp vẫn về: xem lại phải đóng băng, thoát xem lại quay về trực tiếp đúng nến mới nhất.
- Hình vẽ lưu cũ không hợp lệ (công cụ đã bị gỡ, số neo sai): bỏ qua từng hình, không làm hỏng cả danh sách.

---

## Cấu trúc thư mục đích

```
web-v2/src/lib/charts/
  registry/types.ts          # IndicatorModule, PlotSpec, ParamField, IndicatorOutput
  registry/index.ts          # đăng ký + tra cứu theo id/nhóm
  indicators/<id>.ts         # 1 chỉ báo = 1 file (sma.ts, rsi.ts, ichimoku.ts ...)
  indicators.ts              # giữ làm lõi toán dùng chung (sma, ema, tr...) — không thêm chỉ báo vào đây
  replay.ts                  # ReplayCursor thuần
  verification.test.ts       # lặp qua registry
web-v2/src/features/trade/chart/drawings/
  types.ts                   # Drawing, DrawingToolModule, Anchor, DrawingStyle
  registry.ts                # đăng ký công cụ
  tools/<id>.ts              # 1 công cụ = 1 file
  store.ts                   # lịch sử hoàn tác, DrawingRepository (localStorage → API sau)
  interaction.ts             # tạo, chọn, kéo neo, xoá
  layer.ts                   # MỘT primitive lặp qua registry
  style-dialog.tsx, toolbar.tsx   # sinh từ registry
docs/CATALOG_CHI_BAO_VA_CONG_CU_VE.md   # SINH từ registry bằng scripts/gen_catalog_doc.mjs (không sửa tay)
```

---

### Task 0: Lên khung registry, di chuyển 15 chỉ báo hiện có (không đổi hành vi)

**Files:** Create `lib/charts/registry/{types,index}.ts`, `lib/charts/indicators/*.ts` (15 file); Modify `lib/charts/config.ts` (CATALOG, IndKind, dispatch suy ra từ registry), `features/trade/chart/{indicator-panel,legend,price-chart}.tsx` (đọc registry); Test `lib/charts/registry.test.ts`.

**Interfaces:**
- Produces `interface IndicatorModule { id: string; label: string; group: "trend"|"momentum"|"volatility"|"volume"|"levels"; overlay: boolean; defaults: Record<string,number>; fields: ParamField[]; compute(bars: Bar[], p: Record<string,number>): IndicatorOutput; plots: PlotSpec[]; confirmsLate?: boolean; python?: string }`.
- `PlotSpec = { key: string; kind: "line"|"histogram"|"dots"|"band"|"line-by-direction"; colorToken?: string }`.
- `registerIndicator(m: IndicatorModule): void`, `getIndicator(id): IndicatorModule | undefined`, `listIndicators(): IndicatorModule[]`.

- [ ] Step 1: Viết `registry.test.ts`: (a) mọi module có id duy nhất, nhãn không rỗng, `defaults` nằm trong `[min,max]` của `fields`; (b) **nhân quả**: với 4 fixture, `compute(bars.slice(0,i+1))` cuối chuỗi bằng `compute(bars)[i]` (dung sai 1e-12) với i lấy mẫu mỗi 7 nến, bỏ qua module `confirmsLate`; (c) tham số sai (0, -1, 2.5, NaN) trả rỗng hoặc ném `RangeError`, không trả giá trị rác.
- [ ] Step 2: Chạy, thấy đỏ (chưa có registry).
- [ ] Step 3: Tạo types + index; chuyển từng chỉ báo thành module gọi lại hàm lõi cũ trong `indicators.ts` (không viết lại công thức). `config.ts` suy `CATALOG`/`IndKind` từ registry; `verified` vẫn từ `isVerified(id)`.
- [ ] Step 4: Cổng hồi quy, tất cả phải bằng như trước: `npx vitest run src/lib/charts` (114 đạt trở lên), `node scripts/compare_ts_indicators.mjs` (72/72), `npx tsc --noEmit`, `npx vitest run` toàn bộ chỉ còn lỗi đã biết. Ảnh chụp terminal trước/sau giống nhau về chỉ báo.
- [ ] Step 5: Commit.

### Task 1: Lõi công cụ vẽ theo registry, chuyển 8 công cụ hiện có

**Files:** Create `features/trade/chart/drawings/{types,registry,store,interaction,layer}.ts`, `tools/{horizontal,vertical,trend,rectangle,fibonacci,measure,channel,text}.ts`; Modify `price-chart.tsx` (dùng `createDrawingLayer` mới), xoá `drawing-layer.ts`, `drawings-store.ts`, `drawing-tools.tsx` cũ sau khi chuyển; Test `drawings/*.test.ts`.

**Interfaces:**
- `interface Anchor { time: number; price: number }`; `interface Drawing { id: string; tool: string; anchors: Anchor[]; style: DrawingStyle; locked?: boolean; hidden?: boolean; text?: string }`.
- `interface DrawingToolModule { id: string; label: string; group: "line"|"fib"|"shape"|"annotation"|"measure"|"position"; points: number; defaultStyle: DrawingStyle; draw(g: DrawGeometry, d: Drawing, ctx: CanvasRenderingContext2D): void; hit(g: DrawGeometry, d: Drawing, p: {x:number;y:number}): {kind:"anchor";index:number}|{kind:"body"}|null }`.
- `DrawGeometry = { toX(time:number): number|null; toY(price:number): number|null; width: number; height: number; formatPrice(p:number): string }`.
- `interface DrawingRepository { load(key:string): Drawing[]; save(key:string, items: Drawing[]): void }` (bản localStorage; lọc từng hình không hợp lệ, không bỏ cả danh sách).

- [ ] Step 1: Test vẽ/chạm theo registry: với mỗi module, tạo bản vẽ mẫu, `draw` vào canvas giả không ném lỗi và có gọi vẽ; `hit` tại từng neo trả `anchor`, tại giữa thân trả `body`, ngoài xa trả `null`.
- [ ] Step 2: Test store: thêm, sửa neo, xoá, hoàn tác, làm lại, lưu rồi nạp lại bằng nhau; bản nạp có 1 hình hỏng thì giữ các hình còn lại.
- [ ] Step 3: Chuyển 8 công cụ cũ; giữ nguyên hành vi hiện có (T3 có e2e vẽ). Layer chỉ lặp registry.
- [ ] Step 4: `npx vitest run src/features/trade/chart`, Playwright vẽ/chọn/kéo/xoá/hoàn tác/tải lại vẫn còn (cổng 3102, tài khoản `client2@demo.test`).
- [ ] Step 5: Commit.

### Task 2: Thêm sửa xoá đầy đủ (chọn, kéo neo, hộp thuộc tính, phím tắt)

**Files:** Create `drawings/{style-dialog.tsx,toolbar.tsx}`; Modify `interaction.ts`; Test `drawings/interaction.test.ts`, `web-v2/e2e/drawings.spec.ts`.

- [ ] Step 1: Test tương tác: nhấp vào hình thì chọn; kéo neo đổi đúng (time,price) theo toạ độ; kéo thân dời cả hình; phím `Delete` xoá hình đang chọn; `Ctrl+Z`/`Ctrl+Shift+Z`; `Esc` huỷ khi đang vẽ; hình `locked` không kéo được; hình `hidden` không vẽ và không chạm được.
- [ ] Step 2: Hộp thuộc tính: màu (chọn trong token), độ dày, kiểu nét (liền/đứt), nhãn, khoá, ẩn, nhân bản, xoá. Thanh công cụ sinh theo `group` của registry.
- [ ] Step 3: Playwright: vẽ, đổi màu và độ dày, khoá, nhân bản, xoá, hoàn tác, tải lại. Chụp 1920 và 390, sáng và tối.
- [ ] Step 4: Commit.

### Task 3: Công cụ vẽ đợt 1 (mỗi cái một file, theo nhóm)

Mỗi công cụ: `tools/<id>.ts` + dòng đăng ký; test vẽ/chạm tự có từ Task 1.
- Đường: `ray`, `extended-line`, `horizontal-ray`, `cross-line`, `info-line`.
- Kênh/phân nhánh: `pitchfork`, `regression-trend` (có công thức riêng, đối chiếu bằng hồi quy tuyến tính tự tính).
- Fibonacci: `fib-extension`, `fib-channel`, `fib-time-zones`, `fib-circle` (mức mặc định công khai: 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618).
- Hình: `ellipse`, `triangle`, `arrow`, `brush`.
- Đo: `price-range`, `date-range`, `date-price-range`.
- Vị thế: `long-position`, `short-position` (vào, cắt lỗ, chốt lời, tỷ lệ R:R hình học; chỉ hiển thị, KHÔNG gửi lệnh).
- Ghi chú: `text`, `callout`, `note`.

- [ ] Làm theo từng nhóm, mỗi nhóm một commit, chạy lại `vitest` và Playwright nhóm đó. Dừng ở mốc 12 công cụ để đo chi phí (thời gian, kích thước bundle). Nếu mỗi công cụ vượt ngân sách (hơn nửa ngày hoặc thêm hơn 5 KB gzip), đánh giá lại KLineChart theo `/dev/chart-klc` trước khi làm tiếp.

### Task 4: Xem lại nến (bar replay)

**Files:** Create `lib/charts/replay.ts`, `features/trade/chart/replay-bar.tsx`; Modify `chart-panel.tsx`, `terminal.tsx` (T3 gắn); Test `lib/charts/replay.test.ts`, `e2e/replay.spec.ts`.

**Interfaces:** `createReplay(bars: Bar[]): { index: number; visible(): Bar[]; step(n?: number): void; seek(time: number): void; atEnd(): boolean }` thuần, không biết gì về đồ thị.

- [ ] Step 1: Test: `visible()` luôn là `bars.slice(0, index+1)`; `seek` chọn nến có thời gian gần nhất không vượt; bước qua cuối thì dừng; mọi chỉ báo trên `visible()` bằng cắt từ toàn chuỗi (dùng lại test nhân quả).
- [ ] Step 2: UI: nút "Xem lại", chọn điểm bắt đầu trên đồ thị, chạy/dừng, bước 1 nến, tốc độ (1x, 2x, 5x, 10x), thoát để về trực tiếp. Trong lúc xem lại: ngừng áp nến trực tiếp vào đồ thị, khoá phiếu lệnh, hiện nhãn "Đang xem lại".
- [ ] Step 3: Playwright: bắt đầu xem lại, chạy 5 nến, kiểm đếm nến hiển thị tăng đúng 5, thoát thì nến cuối là nến trực tiếp mới nhất, phiếu lệnh bị khoá đúng lúc.
- [ ] Step 4: Commit.

### Task 5: Chỉ báo đợt A (mỗi cái một module + đối chiếu độc lập)

Danh sách theo thứ tự dùng nhiều: `ichimoku`, `keltner`, `donchian`, `adx-dmi`, `aroon`, `mfi`, `cmf`, `williams-r`, `roc`, `momentum`, `trix`, `hma`, `pivot-points-standard`, `envelope`, `awesome-oscillator`.

- [ ] Với mỗi chỉ báo: (1) viết công thức bằng Fraction trong `scripts/ref_indicators.py`; (2) module TS; (3) bản Python tương ứng trong `services/engine/analysis/indicators.py` khi cần cho engine, còn không thì để `python` bỏ trống và ghi rõ; (4) cập nhật `ref_libs.json` bằng `scripts/gen_ref_libs.py` (cần `venv_ref`, chỉ dùng TA-Lib và `ta` làm nguồn đối chiếu); (5) chạy `UPDATE_VERIFICATION=1 npx vitest run src/lib/charts/verification`.
- Quy tắc nhãn: chỉ có 1 nguồn ngoài thì ghi "1 nguồn", không bật "đã kiểm chứng" (cần ít nhất 2 nguồn đạt 1e-9).
- Chỉ báo không có nguồn ngoài (ví dụ vài biến thể) ghi trong catalog là "định nghĩa của dự án".
- Mỗi lô 5 chỉ báo một commit, kèm ảnh chụp vẽ đúng kiểu (dải, histogram, chấm).

### Task 5b: Chỉ báo cộng đồng phổ biến (dựng lại từ ý tưởng/công thức công khai, KHÔNG chép mã tác giả)

Nguồn: danh sách "Hàng đầu" của TradingView do người dùng gửi (2026-12-22). Mã gốc thuộc tác giả (nhiều bài MPL-2.0 nhưng chưa kiểm từng bài); ta viết lại độc lập, đặt tên mô tả (ví dụ "Squeeze Momentum (TTM)"), không dùng tên tác giả làm thương hiệu. Quy tắc người dùng: chỉ hiện chỉ báo đã kiểm chứng (>= 2 nguồn độc lập đạt 1e-9); chưa đủ thì ẩn (`isListed`).

| Nhóm | Chỉ báo | Việc | Nguồn đối chiếu có thể có (CHƯA KIỂM từng thư viện) |
|---|---|---|---|
| Đã có hoặc đã nằm trong Task 5 | SuperTrend (đã có, đã kiểm chứng), ADX và DI | `adx-dmi` ở Task 5 | TA-Lib, `ta`, technicalindicators |
| Công thức công khai | Squeeze Momentum (Bollinger trong Keltner, động lượng hồi quy tuyến tính), WaveTrend Oscillator, Williams VIX Fix, UT Bot (ATR trailing stop) | Mỗi cái một module, định nghĩa viết trong `docs/KIEM_CHUNG_CHI_BAO.md` | pandas-ta có `squeeze`; các cái còn lại có thể chỉ có định nghĩa Fraction nên có thể chưa đủ 2 nguồn |
| Đa khung giờ | MACD nhiều khung (MACD ở khung lớn hơn) | Cần gộp nến lên khung lớn, chỉ dùng nến khung lớn ĐÃ ĐÓNG (không nhìn trước) | như MACD hiện có |
| Cấu trúc/ICT (Task 6) | Market Structure Break và Order Block, Order Block Finder, ICT Killzones + Pivots, Swing High/Low S/R, Support Resistance Channels, High Volume S/R boxes | Đặc tả định nghĩa của dự án trước, người dùng duyệt | không có nguồn chuẩn nên mặc định ẨN cho tới khi người dùng chấp nhận định nghĩa |
| Chiến lược | Bollinger + RSI Double Strategy | Cần máy backtest và ghi tín hiệu theo luật; ngoài phạm vi hiện tại | |

- [ ] Mỗi module vẫn qua test nhân quả và test tham số sai của registry.
- [ ] Chỉ báo "tín hiệu" (UT Bot, Squeeze) chỉ vẽ điều kiện đã thoả trên nến đã đóng, không gắn nhãn Mua/Bán khuyên nhủ, không nói lợi nhuận.

### Task 6: Nhóm cấu trúc thị trường (Fibonacci tự động, FVG, Order Block, CHoCH) — đặc tả trước, mã sau

**Files:** Create `docs/DAC_TA_SMC.md`, sau đó `indicators/{fvg,order-block,structure}.ts`.

- [ ] Step 1: Viết đặc tả định nghĩa của dự án (không bảo là giống chỉ báo của ai): FVG = khoảng trống giữa high nến i-2 và low nến i (và ngược lại); Order Block, CHoCH/BOS dựa trên pivot đã xác nhận (10 trái, 3 phải như engine). Ghi rõ nhược điểm và `confirmsLate`.
- [ ] Step 2: Tự kiểm bằng tay trên 3 đoạn nến mẫu viết sẵn (đáp án tính tay), thêm test nhân quả.
- [ ] Step 3: Gắn nhãn catalog "định nghĩa của dự án, chưa có nguồn đối chiếu ngoài".
- [ ] Step 4: Chỉ sau khi người dùng duyệt đặc tả mới viết mã.

### Task 7: Lưu hình vẽ ở máy chủ (để dùng nhiều thiết bị)

**Cần thay đổi `contracts/` (chỉ người nghiệm thu sửa):** `GET/PUT /v1/chart/drawings?symbol=` lưu JSON theo tài khoản và mã; giới hạn kích thước; bảng `chart_drawings`.
- [ ] Giao T1: API + test (quyền, kích thước, 1 người không đọc được của người khác). Giao T3/D: `ApiDrawingRepository` thay `localStorage` sau cùng interface `DrawingRepository`; giữ localStorage làm bộ đệm ngoại tuyến.

### Task 9: Đường lệnh nháp kéo được (vừa xem biểu đồ vừa chỉnh giá mua)

**Files:** Modify `features/trade/ticket.tsx`, `terminal.tsx`, `chart/price-chart.tsx`; Create `features/trade/chart/draft-order-lines.ts`; Test `draft-order-lines.test.ts`, `e2e/draft-lines.spec.ts`.

- [ ] Ticket phát `draft = { side, type, price, sl, tp }` lên terminal; PriceChart vẽ 3 đường (Vào, Cắt lỗ, Chốt lời) từ `draft`. Kéo đường trên biểu đồ thì gọi `onDraftChange` và ô giá trong phiếu lệnh đổi theo (và ngược lại). Làm tròn theo `tick_size`, giới hạn theo dải giá và quy tắc phía lệnh (`invalid_price_side`, `invalid_price_band`), không cho kéo qua rào.
- [ ] Đã làm trước (không đợi gói này): nút "Ghim" biểu đồ ở màn hẹp (<1024 px) trong `terminal.tsx`, biểu đồ dính ở đầu trang khi cuộn xuống phiếu lệnh.
- [ ] Phụ thuộc: chờ gói vẽ (Task 1) xong để tránh sửa chung `price-chart.tsx`.

### Task 10: Bản vẽ của người dùng làm đầu vào cho chat phân tích (điểm khác biệt, làm sau Task 1 và 2)

**Cần đổi contract (người nghiệm thu):** `GET /analysis/scenario` nhận thêm `user_levels` (danh sách vùng/đường do khách vẽ: loại, giá thấp, giá cao, mốc thời gian), hoặc endpoint POST riêng. Engine (`services/engine/analysis`) coi chúng là mức tham chiếu thêm, ghi vào `evidence` với nhãn "do bạn vẽ", vẫn nhân quả và không đưa lời khuyên.

- [ ] Chỉ dùng hình loại ngang/vùng/xu hướng đã lưu; mỗi hình có `id`, `anchors` (time, price). Giới hạn tối đa 20 hình mỗi lần hỏi.
- [ ] Chat trả lời dạng điều kiện: điều kiện xác nhận retest, mức kích hoạt, mức vô hiệu, dữ liệu còn thiếu, vì sao kịch bản chưa đủ điều kiện. Dùng lại bộ lọc từ cấm và dòng chân "Gợi ý mang tính tham khảo" của `features/analysis`.
- [ ] Test: hình ở tương lai so với `as_of` bị loại, kết quả không đổi khi thêm nến sau thời điểm; vùng vẽ ngược (giá cao ghi trước giá thấp) vẫn đọc đúng.

### Task 8: Nghiệm thu và tài liệu

- [ ] `scripts/gen_catalog_doc.mjs` sinh `docs/CATALOG_CHI_BAO_VA_CONG_CU_VE.md` từ hai registry (tên, nhóm, tham số, trạng thái kiểm chứng, nguồn). Test CI: chạy script rồi `git diff --exit-code` để tài liệu không lệch mã.
- [ ] Playwright toàn luồng: mở terminal, thêm 5 chỉ báo mới, vẽ 5 công cụ, sửa, khoá, xoá, hoàn tác, đổi khung giờ, tải lại, xem lại 20 nến, chụp 1920 và 390 sáng tối.
- [ ] Ghi `docs/reports/<gói>.md` theo mẫu mục 7 của `docs/BAO_CAO_NGHIEM_THU.md`; người nghiệm thu chạy lại số liệu.

## Thứ tự, phụ thuộc, người làm

| Giai đoạn | Việc | Chạy song song được? | Gói |
|---|---|---|---|
| 0 | Task 0 (chỉ báo) và Task 1 (vẽ) | Có, hai thư mục tách biệt | I và D |
| 1 | Task 2, Task 4 | Có | D, R |
| 2 | Task 3 (vẽ đợt 1), Task 5 (chỉ báo đợt A) | Có | D, I |
| 3 | Task 6 (đặc tả SMC, cần người dùng duyệt) | Không | tôi và người dùng |
| 4 | Task 7 (cần đổi contract) | Sau Task 2 | T1 và D |
| 5 | Task 8 | Cuối | tôi |

T3 ghép các nút vào terminal (`info-bar`, `terminal.tsx`) sau khi hai gói hoàn tất mỗi giai đoạn; gói I/D/R không sửa file của T3.

## Không làm (ghi rõ để khỏi hiểu nhầm)
- Không chạy script Pine, không chép script cộng đồng. Nếu sau này cần: xét từng script theo giấy phép (nhiều bài ghi MPL-2.0 nhưng chưa kiểm), và cần trình thông dịch Pine (chưa đánh giá).
- Không có Volume Profile, Delta, CVD, Footprint: cần dữ liệu giao dịch theo giá/phía chủ động; hiện chỉ có OHLCV. Sẽ làm ở kế hoạch khác nếu có nguồn dữ liệu.
- Không đổi sang KLineChart ngay (lý do trong báo cáo kèm theo kế hoạch).
- Không tuyên bố khớp số TradingView từng chữ số: khác nguồn nến (Bitstamp so với OKX) và khác quy ước khởi động.

## Tự rà soát
- Bao phủ yêu cầu: chỉ báo đầy đủ (Task 0, 5, 6), cách vẽ (1, 2, 3), thêm sửa xoá (2), xem lại (4), đồng bộ (registry + catalog sinh tự động + test sinh theo registry), hạn chế chồng mã (mỗi mục một file, lõi không sửa).
- Điểm yếu đã biết: số chỉ báo/công cụ "đầy đủ như TradingView" chưa đếm được thật (chưa có danh sách chính thức đã tải); catalog sinh ra sẽ cho số thật sau Task 8.

## Ghi chú về thư viện (2026-12-22)
Báo cáo của Codex nói trang DDP Invest nhúng biểu đồ TradingView (có logo, hơn 100 chỉ báo, 80 công cụ vẽ). Điều đó **chưa kiểm** (mình chưa xác minh phiên bản và giấy phép; chính Codex cũng ghi vậy). Quyết định giữ nguyên: Lightweight Charts (Apache-2.0) + registry tự viết, vì (1) Advanced Charts chỉ cấp cho pháp nhân có sản phẩm web công khai, không cấp cho dự án cá nhân (đã kiểm ở tài liệu TradingView lần trước); (2) gói Advanced Charts vẫn thiếu Pine Script, Strategy Tester và Bar Replay, mà kế hoạch này tự làm Bar Replay; (3) phần đáng đầu tư là bộ máy chiến lược, giao dịch mô phỏng và chat phân tích đọc bản vẽ (Task 10), thứ mà gói nhúng không có. Nếu sau này thành sản phẩm thương mại thì xin cấp phép Advanced Charts và dùng lại lớp dữ liệu/phân tích hiện có.
