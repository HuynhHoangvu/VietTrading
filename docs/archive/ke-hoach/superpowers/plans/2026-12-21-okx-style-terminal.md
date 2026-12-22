# Terminal giao dịch demo kiểu OKX: Kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Màn `/trade/[symbol]` của web-v2 có bố cục, mật độ thông tin và cảm giác dùng như terminal hợp đồng của OKX, chạy bằng tiền ảo và giá thật chỉ đọc.

**Architecture:** Dựng lại bằng quan sát (ảnh chụp, số đo bố cục từ HTML người dùng dán, màu đo được), không sao chép mã, biểu tượng, logo hay chữ nhãn hiệu. Mọi kích thước nằm trong một file hằng số `layout-spec.ts`, có test hình học khóa số đo đó. Dữ liệu qua API và gateway của ta, trình duyệt không gọi OKX.

**Tech Stack:** Next.js 15, TypeScript strict, Tailwind v4, TanStack Query, KLineChart (đang đánh giá) hoặc Lightweight Charts 5, vitest, Playwright.

**Spec:** `docs/DAC_TA_TERMINAL_DEMO.md` (mục Pixel spec, Nguyên tắc DEMO, Hạn mức tiền ảo, Danh mục hợp đồng), `docs/DAC_TA_BIEU_DO.md`.

## Về câu hỏi "cào toàn bộ OKX rồi dựng lại"

Không làm. Mã nguồn OKX đã nén, biểu tượng và chữ là tài sản của họ, và cào cả trang vi phạm điều khoản. Cách hợp lệ và đủ tốt: đo bố cục, màu, cỡ chữ, khoảng cách từ trang công khai bằng ảnh chụp hoặc công cụ đo của Chrome, ghi thành số trong tài liệu, rồi tự viết. Phần "chuyên nghiệp" đến từ độ dày thông tin, trạng thái đủ (tải, lỗi, rỗng, stale) và độ mượt, không đến từ việc chép mã.

## Global Constraints

- Mọi thứ là DEMO: thanh "DEMO / MÔ PHỎNG" luôn hiện, không khóa API sàn, không gọi API đặt lệnh ra ngoài.
- Một bộ theme duy nhất, mặc định tối, màu chỉ từ token; thanh DEMO dùng màu cảnh báo vàng/cam, không trùng đỏ giảm.
- Tiền ảo nhận từ quỹ demo tối đa 10.000 USD mỗi tài khoản; thực thi ở server.
- Giá mock phải ghi "Dữ liệu mẫu"; nhãn "OKX" chỉ cho dữ liệu thật từ backend (`price_source=OKX`).
- Không có khung 1s (hợp đồng chỉ có 1m, 5m, 15m, 1h, 4h, 1d).
- Tiền và giá là chuỗi thập phân, không dùng float trong tính toán tiền.
- Altcoin chỉ có hợp đồng vĩnh cửu; chọn kỳ hạn chỉ cho BTC và ETH và vàng mô phỏng.
- contracts/ chỉ người nghiệm thu sửa; agent đề xuất trong báo cáo.

## Review Focus

- Chuỗi nến rỗng hoặc dưới 63 nến: chart hiện trạng thái rỗng có chữ, không lỗi trắng trang.
- Sổ lệnh mất kết nối giữa chừng: hiện cờ stale và giữ số cũ mờ đi, không xóa trắng.
- Tab trình duyệt ẩn rồi hiện lại: không dồn hàng nghìn tin, dựng lại snapshot.
- Màn hình hẹp (390 px) và 4K: không tràn, không vỡ lưới.
- Số lượng hợp đồng không chia hết lot size hoặc giá không chia hết tick: phiếu lệnh báo lỗi tại chỗ trước khi gửi.

---

## File structure

- `web-v2/src/features/trade/layout-spec.ts`: hằng số lưới và hàm `panelRects`.
- `web-v2/src/features/trade/terminal.tsx`: ghép các panel theo `panelRects`.
- `info-bar.tsx`, `orderbook.tsx`, `ticket.tsx`, `tables.tsx`, `spec-panel.tsx`, `chart/*`: đã có, chỉnh theo spec.
- `web-v2/e2e/terminal-geometry.spec.ts`, `web-v2/e2e/terminal-flow.spec.ts`: Playwright.

### Task 1: Hằng số lưới và test hình học

**Files:**
- Create: `web-v2/src/features/trade/layout-spec.ts`, `web-v2/src/features/trade/layout-spec.test.ts`

**Interfaces:**
- Produces: `type PanelId = "info" | "chart" | "book" | "bottom" | "ticket" | "assets"`, `type Rect = { x: number; y: number; w: number; h: number }`, `function panelRects(width: number, height: number): Record<PanelId, Rect>`, `const REF = { w: 2186, h: 1220 }`.

- [ ] **Step 1: Viết test hỏng** `layout-spec.test.ts`: `panelRects(2186, 1220)` bằng đúng bảng: info {0,0,1746,42}, chart {0,45,1351,563}, book {1354,45,392,563}, bottom {0,611,1746,608}, ticket {1749,0,437,608}, assets {1749,611,437,608}, sai số 0. Thêm: ở 1920x1080 và 1366x768 các panel không chồng nhau, phủ kín khung trừ khe 3 px, thanh info luôn cao 42.
- [ ] **Step 2: Chạy** `pnpm vitest run layout-spec` kỳ vọng FAIL (chưa có hàm).
- [ ] **Step 3: Cài `panelRects`**: nhân chiều rộng với `width/2186`, chiều cao với `height/1220`, riêng info cố định 42; khe 3 px.
- [ ] **Step 4: Chạy lại**, kỳ vọng PASS.
- [ ] **Step 5: Commit** `layout-spec.ts` và test.

### Task 2: Khung terminal

**Files:**
- Modify: `web-v2/src/features/trade/terminal.tsx`
- Create: `web-v2/e2e/terminal-geometry.spec.ts`

**Interfaces:**
- Consumes: `panelRects` từ Task 1; các component panel đã có (`info-bar.tsx`, `chart/chart-panel.tsx`, `orderbook.tsx`, `ticket.tsx`, `tables.tsx`).
- Produces: mỗi panel có `data-panel="info|chart|book|bottom|ticket|assets"`.

- [ ] **Step 1: Viết test Playwright hỏng**: mở `/trade/BTC-USD-261225` ở 1920x1080 với `NEXT_PUBLIC_API_MOCK=1`, lấy `boundingBox` của từng `data-panel`, so với `panelRects` trừ phần thanh DEMO và thanh nav, lệch tối đa 8 px; `document.scrollingElement.scrollHeight <= innerHeight`.
- [ ] **Step 2: Chạy**, kỳ vọng FAIL.
- [ ] **Step 3: Ghép `Terminal`**: CSS grid theo `panelRects`, mỗi vùng có thanh tab cao 40 và nội dung cuộn riêng; dưới 768 px xếp dọc theo thứ tự info, chart, ticket, book, bottom.
- [ ] **Step 4: Chạy**, kỳ vọng PASS ở 1920x1080 và 1366x768; ở 390x844 không có cuộn ngang.
- [ ] **Step 5: Commit.**

### Task 3: Thanh thông tin hợp đồng

**Files:**
- Modify: `web-v2/src/features/trade/info-bar.tsx`; Test: `info-bar.test.tsx`

**Interfaces:**
- Consumes: dữ liệu instrument (`mark_price`, `change_24h`, `high_24h`, `low_24h`, `volume_24h`, `expiry_date`, `kind`, `price_source`, `stale`).
- Produces: `function formatCountdown(expiryIso: string, nowMs: number): string` trả "5 ngày 3 giờ" hoặc "Vĩnh cửu" khi `kind` là perpetual.

- [ ] **Step 1: Test hỏng**: `formatCountdown("2026-12-25T08:00:00Z", Date.parse("2026-12-21T05:00:00Z"))` bằng "4 ngày 3 giờ"; hợp đồng vĩnh cửu hiện nhãn "Vĩnh cửu"; `stale=true` hiện cờ "Dữ liệu cũ"; `price_source` hiện đúng nhãn OKX, Mô phỏng, hoặc Dữ liệu mẫu.
- [ ] **Step 2: Chạy**, FAIL.
- [ ] **Step 3: Cài** thanh: giá, thay đổi 24h, giá đánh dấu, cao/thấp, khối lượng, đáo hạn đếm ngược; funding chỉ cho hợp đồng vĩnh cửu có dữ liệu.
- [ ] **Step 4: Chạy**, PASS. **Step 5: Commit.**

### Task 4: Cổng quyết định thư viện biểu đồ

**Files:**
- Create: `docs/superpowers/plans/chart-library-decision.md`; route thử `web-v2/src/app/dev/chart-klc/page.tsx`

**Interfaces:**
- Produces: quyết định bằng số đo: giấy phép thật trong `node_modules`, lệch chỉ báo mặc định so với `tests/fixtures/ohlcv/expected.json`, KB thêm vào bundle, độ mượt 2000 nến.

- [ ] **Step 1:** cài KLineChart ở nhánh thử, ghi giấy phép và phiên bản.
- [ ] **Step 2:** đăng ký chỉ báo tùy biến dùng công thức đã kiểm (`web-v2/src/lib/charts/indicators.ts`); test: EMA 20, BOLL 20/2, RSI 14, MACD 12-26-9 trên fixture `real_btc_1h.csv` khớp `expected.json` với sai số tương đối tối đa 1e-12.
- [ ] **Step 3:** đo bundle và FPS cuộn 2000 nến; ghi kết quả.
- [ ] **Step 4:** chọn một thư viện, ghi lý do vào file quyết định; người nghiệm thu duyệt rồi mới đi tiếp. **Step 5: Commit.**

### Task 5: Biểu đồ trong terminal (sau Task 4)

**Files:**
- Modify: `web-v2/src/features/trade/chart/chart-panel.tsx`, `legend.tsx`, `indicator-panel.tsx`

**Interfaces:**
- Consumes: `GET /v1/market/candles`, thư viện đã chọn ở Task 4.
- Produces: `ChartPanel({ symbol, timeframe })` hiện nến, volume, chú giải O H L C, Thay đổi, Khoảng, chỉ báo đang bật; khung 1m đến 1d, không có 1s.

- [ ] **Step 1: Test hỏng**: dựng với chuỗi nến cố định, kiểm legend hiện giá trị đúng tại nến con trỏ; chuỗi rỗng hiện trạng thái rỗng có chữ.
- [ ] **Step 2: Chạy**, FAIL. **Step 3: Cài.** **Step 4: Chạy**, PASS. **Step 5: Commit.**

### Task 6: Sổ lệnh trực tiếp

**Files:**
- Modify: `web-v2/src/features/trade/orderbook.tsx`; dùng `web-v2/src/lib/live/` của T5

**Interfaces:**
- Consumes: `useLiveMarket(symbol, { book: true })` trả `{ bids, asks, stale, connected }`, mỗi mức `{ price: string; size: string }`.
- Produces: `function aggregateLevels(levels: Level[], step: string, side: "bid" | "ask"): Level[]` và `function buyRatio(bids: Level[], asks: Level[]): number`.

- [ ] **Step 1: Test hỏng**: `aggregateLevels` với step "0.5" làm tròn giá mua xuống, giá bán lên, cộng dồn số lượng bằng Decimal; `buyRatio` bằng tổng mua chia tổng mua và bán, 0.5 khi cả hai rỗng.
- [ ] **Step 2: Chạy**, FAIL. **Step 3: Cài**, thêm cờ stale làm mờ. **Step 4: PASS.** **Step 5: Commit.**

### Task 7: Phiếu lệnh

**Files:**
- Modify: `web-v2/src/features/trade/ticket.tsx`; Test: `ticket.test.tsx`

**Interfaces:**
- Produces: `function validateOrder(i: { side: "buy" | "sell"; type: "limit" | "market"; qty: string; price?: string; tick: string; lot: string; bandMin: string; bandMax: string; available: string }): { ok: true } | { ok: false; code: "invalid_lot" | "invalid_price_tick" | "invalid_price_band" | "insufficient_margin"; message: string }`.

- [ ] **Step 1: Test hỏng**: qty "1.5" với lot "1" trả `invalid_lot`; giá 100.03 với tick "0.05" trả `invalid_price_tick`; giá ngoài dải trả `invalid_price_band`; thanh trượt 50% đặt qty bằng nửa số tối đa.
- [ ] **Step 2: Chạy**, FAIL. **Step 3: Cài** bằng Decimal. **Step 4: PASS.** **Step 5: Commit.**

### Task 8: Tab dưới và khối tài sản

**Files:**
- Modify: `web-v2/src/features/trade/tables.tsx`

**Interfaces:**
- Consumes: `/v1/orders`, `/v1/positions`, `/v1/accounts/{id}`.
- Produces: 6 tab (Lệnh chờ khớp, Lịch sử lệnh, Vị thế mở, Lịch sử vị thế, Tài sản, Giao dịch bot), hủy lệnh và đóng vị thế tại chỗ.

- [ ] **Step 1: Test e2e `terminal-flow.spec.ts` hỏng**: đăng nhập demo, nhận tiền ảo, mua 1 hợp đồng thị trường, thấy vị thế, hủy một lệnh giới hạn, đóng vị thế, số dư khớp tính tay.
- [ ] **Step 2: Chạy**, FAIL. **Step 3: Cài.** **Step 4: PASS.** **Step 5: Commit.**

### Task 9: Công cụ vẽ (P2, sau Task 5)

**Files:**
- Modify: `web-v2/src/features/trade/chart/chart-panel.tsx`; Create: `web-v2/src/features/trade/chart/drawings-store.ts`

**Interfaces:**
- Produces: `saveDrawings(symbol: string, timeframe: string, drawings: Drawing[]): void` và `loadDrawings(symbol: string, timeframe: string): Drawing[]` qua localStorage; công cụ: đường xu hướng, đường ngang, chữ nhật, Fibonacci, đo lường, văn bản, kênh song song; hoàn tác và làm lại.

- [ ] **Step 1: Test hỏng**: lưu rồi nạp trả đúng; bản vẽ của BTC không hiện ở ETH. **Step 2–5:** chạy FAIL, cài, PASS, commit.

### Task 10: Nghiệm thu độ giống và hiệu năng

**Files:**
- Create: `docs/superpowers/plans/okx-fidelity-report.md`

- [ ] **Step 1:** Playwright chụp 1920x1080 và 390x844, sáng và tối, đặt cạnh ảnh tham chiếu; báo mép panel lệch bao nhiêu px.
- [ ] **Step 2:** Lighthouse trang `/trade/BTC-USD-261225`; ghi Performance, Accessibility, và độ trễ tick đến màn hình đo bằng thời gian server gửi so với lúc vẽ.
- [ ] **Step 3:** chạy cả chuỗi với giá thật; ghi lệch giá BTC giữa API của ta và OKX cùng thời điểm.
- [ ] **Step 4:** ghi rõ chưa kiểm (ví dụ giờ cao điểm, mất mạng kéo dài).

## Self-review

- Phủ spec: lưới (Task 1, 2), thanh thông tin (3), biểu đồ và chỉ báo (4, 5), sổ lệnh trực tiếp (6), phiếu lệnh, dải giá, tick, lot (7), tab và tài sản, hạn mức 10.000 USD qua luồng e2e (8), công cụ vẽ (9), nghiệm thu (10). Altcoin, tìm kiếm, chỉ số sợ hãi nằm ở trang Thị trường, ngoài kế hoạch này.
- Nhất quán kiểu: `PanelId`, `Rect`, `panelRects` dùng thống nhất; `Level` của Task 6 trùng giao thức live của T5.
- Tỷ lệ: kế hoạch ngắn hơn mã nó mô tả.
