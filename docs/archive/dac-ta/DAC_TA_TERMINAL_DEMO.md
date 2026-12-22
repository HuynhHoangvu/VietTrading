# Đặc tả: Terminal giao dịch demo (đợt hiện tại)

> Ghi chú 22/12/2026: bot `okx_scalper` được nhắc trong tài liệu này đã bị gỡ khỏi repo và máy chủ. Phần nói về bot chỉ còn là lịch sử.

Cập nhật 21/12/2026. Thay thế thứ tự ưu tiên trước đó. CRM/IB, báo cáo, Telegram, lệnh nâng cao: để sau.
Tham chiếu luồng: OKX (thị trường -> terminal), giao diện riêng Finalbottrade. Trợ lý phân tích học cách mở panel từ một nút (kiểu MEXC). Không chép mã, logo, văn bản của bên nào.

## 1. Mục tiêu và vì sao

- Người dùng đăng nhập, nhận tiền ảo, chọn hợp đồng và kỳ hạn, xem biểu đồ, đặt lệnh Mua/Bán mô phỏng, theo dõi vị thế và P&L. Đó là "bảng giao dịch demo": vì chưa có kết nối hay quyền như một sàn thật, nên mọi thứ chạy trong môi trường mô phỏng.
- Trợ lý phân tích là chat đóng mặc định, đưa kịch bản có điều kiện từ engine kiểm thử được. Không tự đặt lệnh.
- Dùng cho CV (hướng A) và làm sổ giao dịch giấy dùng thật (hướng B).

Không làm: tiền thật, kết nối môi giới thật, tự đặt lệnh bởi trợ lý, xác suất thắng không có kiểm chứng, gửi tín hiệu vào Telegram đang chạy.

## 2. Các quyết định (do người nghiệm thu quyết, ghi để dễ phản biện)

1. Nền: terminal dựng trong web-v2/ (đã có lõi: client API, chỉ báo, quyền, màu). Tái dùng ý tưởng và mã đã chạy của web/ (WebSocket đúng giao thức gateway, biểu đồ, bản đồ lỗi Problem).
2. Một engine chính thức, bằng Python (services/engine/analysis/). Kịch bản và giá trị chỉ báo dùng cho kịch bản đều từ đây. Chỉ báo vẽ trên biểu đồ ở TypeScript phải khớp engine trên cùng fixture trong sai số ghi rõ (test đối chiếu hai bên).
3. Hợp đồng: một mặt hàng, hai kỳ hạn (dated). Hàng hóa dùng giá mô phỏng có nhãn, kèm một cặp kỳ hạn crypto thật của OKX (ví dụ BTC-USD-261225 và BTC-USD-270326) để đối chiếu số liệu thật. Kiểm thông số vàng của OKX (XAU-USDT-SWAP) khi làm, chưa kiểm.
4. Sổ lệnh và lịch sử khớp: lấy từ OKX thật cho hợp đồng OKX; hợp đồng mô phỏng sinh quanh giá kịch bản, simulated=true, hiện nhãn "Mô phỏng".
5. Ký quỹ theo tỷ lệ cố định của hợp đồng (margin_rate). Không có đòn bẩy chọn được, không chéo/cô lập, không funding.
6. Tài khoản demo: khách tự nhận tiền ảo, ghi bằng bút toán sổ kép từ một tài khoản hệ thống "quỹ demo" (không chèn số dư tay). Luồng nạp tiền có duyệt giữ nguyên, làm sau.
7. Màu trắng và đỏ đô, có chế độ tối. Điện thoại: biểu đồ ở trên, Sổ lệnh và Phiếu lệnh là tab hoặc ngăn kéo.

## 3. Màn hình

Thị trường (danh sách, thẻ, bảng có đường mini) -> Terminal:
đầu màn: mã/kỳ hạn, giá, biến động, cao/thấp 24h, nguồn giá ("Mô phỏng"/"OKX") và trạng thái dữ liệu;
giữa: biểu đồ nến, khung 1m đến 1d, chỉ báo (EMA, Volume, RSI, MACD), thông số hợp đồng; kế bên: Sổ lệnh, Lịch sử khớp; bên phải: Phiếu lệnh (Mua/Bán, Thị trường/Giới hạn, số lot theo bước, ký quỹ cần/khả dụng, phí ước tính, SL/TP, xác nhận); bên dưới: Lệnh chờ, Vị thế mở, Lịch sử lệnh, Lịch sử vị thế, Tài sản. Nút "Phân tích" mở chat.
Lệnh bị từ chối phải nói rõ lý do (sai bước giá, thiếu ký quỹ, giá cũ, hợp đồng tạm dừng).

## 4. Thứ tự nghiệm thu (bắt buộc theo A, B, C)

A. Tắt chat. Đăng nhập -> nhận tiền ảo -> chọn hợp đồng và đổi kỳ hạn (biểu đồ, thông số, phiếu lệnh cùng chuyển mã) -> Mua/Bán mô phỏng -> thấy lệnh/vị thế -> hủy lệnh chờ hoặc đóng vị thế. P&L và ký quỹ đúng quy cách hợp đồng, tính tay đối chiếu.
B. Chỉ báo khớp fixture OHLCV (độc lập hoặc thư viện tham chiếu, ghi sai số). Test bắt được: lệch một nến, dùng nến chưa đóng, thiếu lịch sử, lẫn kỳ hạn. Replay cùng bộ nến qua ba tình huống (kích hoạt, vô hiệu, chưa đủ điều kiện), giải thích được nến nào đổi trạng thái và vì sao, không dùng dữ liệu tương lai. Pivot chỉ hợp lệ sau khi đủ nến xác nhận bên phải.
C. Mở chat: ảnh chụp ngữ cảnh (mã, kỳ hạn, timeframe, nến đóng gần nhất, trạng thái dữ liệu), phân tích lần đầu, hỏi tiếp hoặc "Phân tích lại". Chat đóng thì không có request phân tích nào. Đổi mã hoặc timeframe khi chat mở: câu trả lời cũ ghi rõ thuộc mã nào. "Hiện trên biểu đồ" vẽ nét đứt có nhãn "Kịch bản có điều kiện" đúng các mốc engine trả về, tắt được. "Điền phiếu lệnh" chỉ điền, người dùng tự xác nhận, hệ thống kiểm lại trạng thái kịch bản, mã và giá trước khi nhận lệnh.

Chỉ nối C khi A và B chạy được.

Vừa xem biểu đồ vừa đặt giá: vẽ Vị thế Mua/Bán rồi bấm "Đặt theo hình" để điền phiếu lệnh (giới hạn, giá, SL, TP, không khối lượng, không gửi), hoặc kéo ba đường nháp Vào/SL/TP trên biểu đồ để sửa ô trong phiếu. Xem `docs/DAC_TA_BIEU_DO.md` mục 4b.

## 5. Chia gói (chủ sở hữu file)

| Gói | Việc | Sở hữu |
|---|---|---|
| T1 Dữ liệu và API | Hai kỳ hạn (underlying, kind, expiry_date) trong seed và API; sổ lệnh, lịch sử khớp (OKX thật qua gateway hoặc API, mô phỏng sinh có nhãn); POST /orders/{id}/cancel; kiểm bước giá và bước lot (invalid_price_tick, invalid_qty); nhận tiền ảo demo bằng bút toán; kịch bản giá lặp lại được cho hai kỳ hạn | services/api/trading, services/api/crm (chỉ phần nhận tiền demo), services/gateway, services/collector, db/migrations, scripts/seed_demo.py, tests/test_api_*, tests/test_market_* |
| T2 Engine chỉ báo và kịch bản | Python: chỉ báo (EMA, RSI Wilder, MACD, ATR nếu cần), pivot có xác nhận, kịch bản có điều kiện, replay từng nến, input_hash, fixture và đối chiếu, GET /analysis/scenario | services/engine/analysis, services/api/analysis, tests/test_analysis_*, tests/fixtures/ohlcv |
| T3 Terminal web | web-v2: đăng nhập, nhận tiền ảo, Thị trường, Terminal, phiếu lệnh, vị thế, hủy/đóng, Playwright 4 kích thước, Lighthouse | web-v2/ |
| T4 Chat phân tích (sau khi T2 xong) | Panel chat, ngữ cảnh, lớp kịch bản trên biểu đồ, điền phiếu | web-v2/ (sau T3) |

Hợp đồng (contracts/) chỉ người nghiệm thu sửa. Đề nghị đổi thì ghi báo cáo.

## 6. Kiểm chứng

Mỗi gói báo lệnh và kết quả thật. Người nghiệm thu tự chạy lại, tự tính tay P&L và ký quỹ, tự viết test lệch nến, tự xem ảnh chụp 4 kích thước.

## Nguyên tắc DEMO (chốt ngày 2026-12-21, bắt buộc)

Mọi thứ là tài khoản demo. Không ảnh hưởng gì đến tiền, tài khoản, bot hay máy chủ thật.

| Quy tắc | Nội dung |
|---|---|
| Tiền | Chỉ tiền ảo, cấp từ "quỹ demo" bằng bút toán kép. Không nạp, không rút thật. |
| Lệnh | Chỉ khớp trong mô phỏng của ta. Không gọi API đặt lệnh của OKX hay sàn nào. |
| Khóa API | Không nhập, không lưu khóa sàn thật. Chỉ dùng dữ liệu công khai, chỉ đọc. |
| Nhãn | Thanh "DEMO / MÔ PHỎNG" luôn hiện trên mọi trang, không tắt được. |
| Giá | Giá thật của OKX chỉ để xem. Giá mô phỏng ghi `simulated=true`. Không phải CME/ICE/LME. |
| Bot thật | `okx-scalper` trên Hetzner không bị đụng. Terminal chỉ đọc tín hiệu đã ghi, không ghi ngược. |
| Telegram | Terminal demo không gửi tín hiệu hay tin nhắn nào ra ngoài. |
| Đặt lại | Có nút "Đặt lại tài khoản demo" (xóa lệnh, vị thế, cấp lại số dư). |
| Kiểm thử | Có test: không có đường code nào từ lệnh demo ra ngoài mạng ngoài việc đọc giá. |

## Bố cục tham chiếu từ OKX (đọc từ HTML đã dán, chưa đăng nhập nên chưa thấy bảng sau đăng nhập)

Thiết kế riêng, không chép mã hay nhãn hiệu.

| Vùng | Có trong OKX | Ta làm (P1) |
|---|---|---|
| Thanh trên cùng | Cặp + nhãn Vĩnh cửu, giá, thay đổi 24h, Chỉ số, Giá đánh dấu, Funding + đếm ngược, Thấp/Cao 24h, Hợp đồng mở, KL 24h, Giá trị 24h | Hợp đồng + kỳ hạn, giá, thay đổi 24h, Giá đánh dấu, Thấp/Cao 24h, KL 24h, ngày đáo hạn + đếm ngược. Funding chỉ cho hợp đồng vĩnh cửu |
| Dải tin | Một dòng tin chạy phía trên biểu đồ | P2 (cần job đồng bộ tin) |
| Biểu đồ | Tab Biểu đồ / Thông tin / Dữ liệu giao dịch / Hoạt động | P1 chỉ Biểu đồ và Thông tin (quy cách hợp đồng) |
| Sổ lệnh | Giá, Số, Tổng; chọn vị trí giữa/trên/dưới; bước gộp giá +/-; thanh tỷ lệ mua/bán (B 61%, S 39%) | Làm đủ; thanh tỷ lệ mua/bán tính từ sổ lệnh |
| Lịch sử giao dịch | Tab cạnh Sổ lệnh | Làm (từ /market/trades) |
| Phiếu lệnh | Mở/Đóng; Cô lập; đòn bẩy; Giới hạn / Thị trường / TP/SL; số lượng theo hợp đồng + thanh trượt 0-25-50-75-100%; Khả dụng; Vị thế mua/bán tối đa; Chi phí; Giá tối đa/tối thiểu | Mở/Đóng, Giới hạn / Thị trường, thanh trượt %, Khả dụng, Tối đa mua/bán, Chi phí, Giá tối đa/tối thiểu. TP/SL và đòn bẩy chỉnh được ở P2 |
| Tab dưới | Lệnh chờ khớp, Lịch sử lệnh, Vị thế mở, Lịch sử vị thế, Tài sản, Giao dịch bot | Cùng bộ đó. "Giao dịch bot" nối với tín hiệu bot ở vòng sau |
| Khối tài sản | "Tài sản USDT" với mức ký quỹ | Có margin level, margin call, stop-out |
| Chân trang | Thanh mục yêu thích | Làm (lưu localStorage) |
| Cột phải | Workspace 1, 2, thêm tiện ích, đặt lại | P3. Bố cục cố định, tách panel kéo thả sau |

Điểm cần thêm vào hợp đồng mô phỏng (từ OKX): dải giá cho phép (Giá tối đa/tối thiểu quanh giá đánh dấu, lệnh ngoài dải bị từ chối `invalid_price_band`), giá đánh dấu tách khỏi giá khớp gần nhất, cột "Khoảng" và "Thay đổi" trong chú giải nến.

## Pixel spec màn giao dịch (chốt 2026-12-21, thay mọi quy ước "light mặc định" cho màn này)

Nguồn: HTML OKX đã dán (số đo thật của vùng bố cục) và ảnh chụp màn hình trang `trade-swap/btc-usdt-swap`. Thiết kế riêng, không chép mã, logo hay chữ nhãn hiệu. Ảnh tham chiếu: `C:\Users\HP\AppData\Local\Temp\claude\c39d6b7cf5f74b72\3663b29c-8eea-41c5-ac21-8d6f5bff1595\images\7.png` (không đưa vào git).

**Quyết định:** màn `/trade/[symbol]` mặc định NỀN TỐI, dày thông tin, đủ trong một màn hình trên máy tính, không cuộn trang. Các trang khác (đăng nhập, ví, tài khoản) giữ giao diện hiện tại. Có công tắc sáng/tối.

### Lưới (đo từ HTML, khung làm việc 2186 x 1220, đơn vị px, khe giữa các panel 3)

| Panel | x | y | Rộng | Cao |
|---|---|---|---|---|
| Thanh thông tin hợp đồng | 0 | 0 | 1746 | 42 |
| Biểu đồ (tab Biểu đồ/Thông tin/Dữ liệu giao dịch/Hoạt động) | 0 | 45 | 1351 | 563 |
| Sổ lệnh (tab Sổ lệnh/Lịch sử giao dịch) | 1354 | 45 | 392 | 563 |
| Tab dưới (6 tab) | 0 | 611 | 1746 | 608 |
| Phiếu lệnh (tab Giao dịch/Công cụ) | 1749 | 0 | 437 | 608 |
| Tài sản USDT | 1749 | 611 | 437 | 608 |

Tỷ lệ cần giữ khi co giãn: cột phải 437/2186 = 20%, sổ lệnh 392/2186 = 18%, biểu đồ 62%. Hàng trên cao 563/1220 = 46%, hàng dưới 50%. Thanh tab cao 40. Chân trang (thanh yêu thích) cao khoảng 28. Mọi panel có tay kéo đổi kích thước ở P2.

### Bên trong biểu đồ (đo từ HTML)
- Thanh khung giờ: 1s* 1m 5m 15m 1h 4h 1d (*1s bỏ), nút kiểu nến, Chỉ báo, Hiển thị, Nâng cao, công cụ thời gian, cài đặt, hoàn tác, làm lại, chọn loại giá "Giá gần nhất", nút Gốc/Độ sâu, toàn màn hình.
- Thanh vẽ dọc bên trái, nút 32x32, biểu tượng 28.
- Vùng nến cao khoảng 299, vùng khối lượng khoảng 116, trục thời gian cao 32, trục giá rộng 71. Có nút % và L trên trục giá.
- Chú giải: ngày giờ, O H L C, Thay đổi (số và %), Khoảng (%); dòng chỉ báo EMA(20), EMA(30); dòng "KHÁNG CỰ(10)" với Đường hỗ trợ, Đường kháng cự; ngăn khối lượng "VOL(Số lượng hợp đồng)" và "VOL(USDT)". Mỗi dòng có nút ẩn, cài đặt, xóa.
- Đường giá cuối cùng ngang biểu đồ, nhãn giá + đếm ngược nến trên trục giá.

### Màu (đã có trong HTML: chắc chắn; còn lại: chưa đo, lấy bằng công cụ chấm màu trên ảnh rồi ghi vào tokens)
| Thành phần | Giá trị | Nguồn |
|---|---|---|
| Nền biểu đồ, nền ngăn | #000000 | HTML |
| Viền biểu đồ | #d7d7d8 độ trong suốt 24% | HTML |
| Nến giảm / chữ giảm | rgb(202,63,100) | HTML |
| EMA(20) | rgb(39,198,218) | HTML |
| EMA(30) | rgb(230,80,0) | HTML |
| Đường hỗ trợ | rgb(255,167,38) | HTML |
| Đường kháng cự | rgb(236,64,122) | HTML |
| Nến tăng, nút Mở/Mua xanh | xanh lá (chưa đo) | ảnh |
| Nền ngoài panel, chữ phụ, đường kẻ | chưa đo | ảnh |

### Chấp nhận (T3 phải tự chụp và so)
1. Chụp trang ở 1920x1080 và đặt cạnh ảnh tham chiếu; bốn mép panel lệch không quá 8 px.
2. Không cuộn trang; mọi vùng bảng cuộn riêng bên trong.
3. Sổ lệnh: giá bán đỏ trên, giá mua xanh dưới, dòng giữa là giá gần nhất + giá đánh dấu, thanh tỷ lệ mua/bán ở đáy.
4. Dưới 768 px: xếp dọc (thông tin, biểu đồ, phiếu lệnh, sổ lệnh, tab dưới) và có thanh chuyển nhanh.
5. Tương phản chữ chuẩn AA trong nền tối (đã có test contrast).

## Chốt giao diện thống nhất (2026-12-21, thay câu "các trang khác giữ nguyên" ở mục Pixel spec)

Cả web-v2 dùng MỘT bộ theme, không có trang nào lệch. Người dùng thấy đăng nhập sáng, vào trong tối, đó là lỗi.

| Quy tắc | Nội dung |
|---|---|
| Mặc định | Tối cho mọi trang: đăng nhập, đăng xuất, tổng quan, thị trường, giao dịch, ví, tài khoản, staff |
| Công tắc | Một công tắc sáng/tối ở thanh trên, nhớ lựa chọn, áp cho mọi trang, không nháy màu khi tải |
| Nguồn màu | Chỉ từ token (`tokens.dark.css`, `tokens.light.css`). Không còn mã màu hay lớp màu cứng trong component |
| Màu tăng/giảm | Xanh/đỏ dùng chung ở nến, sổ lệnh, P&L, nút Mua/Bán |
| Màu thương hiệu | Một màu nhấn duy nhất cho logo, tab đang chọn, liên kết. Không dùng màu đỏ của thanh DEMO trùng với màu giảm: thanh DEMO dùng màu cảnh báo vàng/cam |
| Thành phần | Nút, ô nhập, thẻ, bảng, tab, thanh trên dùng chung một bộ, cùng bán kính, cùng cỡ chữ, cùng khoảng cách |
| Chấp nhận | Chụp mọi trang ở 1920x1080 và 390x844, cả sáng lẫn tối, kiểm không còn mảng lệch; có test quét mã màu cứng ngoài token; tương phản AA cả hai theme |

## Hạn mức tiền ảo (người dùng chốt 2026-12-21: "nhận tiền tối đa 10000$")

| Quy tắc | Nội dung |
|---|---|
| Trần | Tổng tiền ảo nhận từ quỹ demo tối đa 10.000 USD mỗi tài khoản demo (mình hiểu là tổng cộng, không phải mỗi lần; chưa hỏi lại) |
| Nhận lần cuối | Số nhận không vượt phần còn lại (còn 4.000 thì chỉ nhận được tối đa 4.000) |
| Chạm trần | Nút "Nhận tiền ảo" khóa, hiện "Đã nhận 10.000 / 10.000 USD". Server trả lỗi `demo_fund_limit_reached` (422) |
| Lãi giao dịch | Lãi mô phỏng có thể làm số dư vượt 10.000, không bị cắt. Trần chỉ áp cho tiền NHẬN từ quỹ |
| Đặt lại | "Đặt lại tài khoản demo" xóa lệnh, vị thế, và cho nhận lại từ đầu |
| Thực thi | Ở server (bút toán kép + kiểm tổng đã nhận từ sổ cái), không chỉ ở giao diện; có test không vượt trần dù gọi lặp hay gọi song song |

## Danh mục hợp đồng (người dùng yêu cầu thêm đủ altcoin, 2026-12-21)

Đã kiểm trên API công khai của OKX lúc 2026-12-21:

| Loại | Số lượng | Ghi chú |
|---|---|---|
| Hợp đồng kỳ hạn có ngày đáo hạn | Chỉ BTC-USD (6 kỳ hạn) và ETH-USD. Altcoin KHÔNG có kỳ hạn trên OKX | Giữ chọn kỳ hạn cho BTC, ETH |
| Hợp đồng vĩnh cửu USDT (SWAP) | 558 tổng; 288 crypto (instCategory=1), 261 cổ phiếu (3), 9 hàng hóa/khác (4: BZ, CL, NG, XAG...) | Altcoin chỉ có dạng vĩnh cửu, không có kỳ hạn |

Phạm vi demo: BTC/ETH có kỳ hạn; 100 crypto vĩnh cửu có doanh số 24h cao nhất (SOL, XRP, DOGE, HYPE, PEPE, ENA, SUI, NEAR, LINK, ADA, AVAX, ... lấy từ dữ liệu, không gõ tay); các hợp đồng hàng hóa của OKX (instCategory=4). Không đưa cổ phiếu và mã rất ít thanh khoản. Giá hàng hóa của OKX là hợp đồng riêng của OKX, KHÔNG phải CME/ICE: ghi rõ nguồn trên giao diện.
Đơn giản hóa của bản demo (phải ghi trong tài liệu): coi mọi hợp đồng là tuyến tính, lãi lỗ = (giá ra - giá vào) x giá trị hợp đồng x số hợp đồng, quy ra USD. OKX thật có hợp đồng ngược (tính bằng coin) nhưng demo không mô phỏng.
