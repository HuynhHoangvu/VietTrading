# Rà soát tài chính: hợp đồng, phiếu lệnh, rủi ro

Ngày 2026-12-22. Nhánh platform-integration. Thông số đề xuất ở `docs/finance/instrument_specs.json` (chưa áp dụng vào seed.py/router.py).

## Kết luận
1. Ký quỹ 5% cố định cho mọi mã OKX là sai quy ước: OKX cho đòn bẩy tối đa từ 3x đến 100x theo mã. Đã kiểm trên API: 26 trong 173 mã (crypto 18, hàng hoá 2, chỉ số 2, cổ phiếu 4) đang cho 20x trong khi OKX chỉ cho 3x đến 10x; vàng, bạc, BTC, ETH thì ngược lại (OKX 100x, ta 20x).
2. `maintenance_rate` của hợp đồng và `leverage` của tài khoản KHÔNG được engine dùng. Rủi ro thật chỉ có stop-out 50% và margin call 100% trên tài khoản. Đang hiển thị "Ký quỹ duy trì" trên bảng thông số như thể có tác dụng.
3. Lỗi tên kỳ hạn: `XAU-USD-27M` ghi 03/2027 (expiry 2027-03-31) nhưng ký hiệu CME M là tháng 6, tháng 3 là H. `XAU-USD-26Z` đáo hạn 2026-12-31, tức 9 ngày nữa; sau đó engine từ chối lệnh mới.
4. Ngoại hối cần sửa engine (lãi lỗ và ký quỹ khi tiền định giá khác USD, và cặp có USD là đồng cơ sở). Phương án tối thiểu: làm 4 cặp định giá USD trước.
5. Đã sửa 1 lỗi thật ở `web-v2/src/lib/trading/units.ts` (commit dba5c3e): đổi đơn vị hoặc kéo thanh trượt ở chế độ USD có thể làm khối lượng rớt đúng một bước. Đã thêm test tính tay; tsc sạch, 24 test của thư mục lib/trading đạt.

Ký hiệu: Đã kiểm = đối chiếu API OKX gọi hôm nay, đọc mã, hoặc tài liệu công khai. Chưa kiểm = kiến thức chuẩn thị trường, chưa tải được nguồn (trang CME chặn tải trực tiếp).
Ưu tiên: P0 sai/gây hiểu nhầm trước buổi demo; P1 nên làm; P2 sau.

## Bảng đối chiếu

| Hạng mục | Hiện tại | Đúng quy ước | Nguồn | Mức chắc chắn | Ưu tiên |
|---|---|---|---|---|---|
| Ký quỹ ban đầu mã OKX | 5% cố định (seed.py `catalog_rows`) | 1/min(lever OKX, trần nhóm). Trần: crypto, kim loại, năng lượng 50x; cổ phiếu, chỉ số 20x. BTC: 2%, mã lever 10: 10%, H100 lever 3: 33.33% | OKX /public/instruments trường `lever` (gọi 2026-12-22) | Đã kiểm (lever); trần nhóm là đề xuất | P0 |
| Ký quỹ duy trì | 2.5% cố định, engine không dùng | = margin_rate / 2 cho khớp stop-out 50%; hoặc bỏ dòng khỏi bảng thông số | libs/finance/margin.py, service.py (đọc mã) | Đã kiểm | P0 |
| Đòn bẩy tài khoản | `trading_accounts.leverage` mặc định 20, mock hiển thị 100, không dùng trong tính toán | Hiện "đòn bẩy tối đa" = 1/margin_rate theo từng hợp đồng; bỏ hoặc không hiện trường tài khoản | schema.sql, grep services | Đã kiểm | P1 |
| Margin call / stop-out | 100% / 50% equity trên ký quỹ đã dùng; đóng vị thế lỗ lớn nhất trước | Đúng kiểu broker CFD (ESMA close-out 50%). Nhãn "Mức ký quỹ" đúng | margin.py; ESMA qua tìm kiếm | Đã kiểm mã; ESMA một phần | Giữ |
| contract_size, tick, lot, min của OKX | Lấy đúng từ API (snapshot) | Đúng. min_size = lot_size ở cả 173 mã perp (đã tính) | OKX API | Đã kiểm | Giữ |
| Giá trị tối thiểu / tối đa một lệnh | min_qty và max_qty = minSz, maxMktSz của OKX | Đúng. Lưu ý chỉ số nhỏ: JP225 tối đa 0.14 HĐ (khoảng 8.5 nghìn USD), H100 khoảng 1.1 nghìn USD | OKX API + tickers | Đã kiểm | P2 |
| Kỳ hạn BTC-USD, ETH-USD | contract_size 1, step 0.01: tối thiểu 0.01 BTC (khoảng 456 USD); OKX thật là hợp đồng ngược 100 USD | Đề xuất BTC contract_size 0.01, ETH 0.1 (như perp): tối thiểu khoảng 4.6 USD. Ghi rõ "mô phỏng tuyến tính" ở bảng thông số | OKX API (ctVal=100 USD, ctType=inverse) | Đã kiểm (số); lever futures chưa đọc | P1 |
| Phí giao dịch OKX | commission_per_lot = 0 | Perp USDT tính theo % giá trị danh nghĩa, regular maker 0.02% / taker 0.05%. Engine chỉ có phí cố định mỗi lot nên cần trường `commission_rate`. Nếu chưa làm: ghi "chưa tính phí" | OKX help (phí tính trên danh nghĩa); số 0.02/0.05 từ nguồn thứ ba | Trung bình | P1 |
| Funding perp | Không có | OKX funding mỗi 8 giờ (một số mã 4h, 1h). Bản demo: ghi rõ "chưa tính funding"; giai đoạn 2 đọc /public/funding-rate | OKX | Trung bình | P1 |
| Giờ giao dịch | OKX: `always_open`; engine KHÔNG kiểm trading_hours | Crypto 24/7 đúng. Hàng hoá, cổ phiếu, chỉ số OKX cuối tuần: chưa kiểm. FX phải 24/5 và cần engine từ chối ngoài giờ | service.py (không có kiểm giờ) | Đã kiểm (mã); Chưa kiểm (OKX cuối tuần) | P1 |
| Nhóm H100 | `_COMMODITY_GRP` không có H100, rơi vào nhóm `index` | Có vẻ là chỉ số giá GPU H100 (chưa kiểm), lever 3: cần nhãn riêng hoặc ẩn khỏi demo; đang mặc định đơn vị USD như chỉ số | seed.py, okx_catalog.json | Đã kiểm | P2 |
| Hàng hoá mô phỏng (8 mã) | XAU 100 oz, XAG 5000 oz, XPT 50 oz, XPD 100 oz, WTI/Brent 1000 thùng, đồng 25000 lb, khí 10000 mmBtu; tick 0.01/0.001/0.0005 | Cỡ HĐ khớp CME/ICE: GC, SI, HG, NG, CL đã kiểm; PL, PA, Brent chưa kiểm | CME qua tìm kiếm | Đã kiểm 5/8; Chưa kiểm 3 | Giữ |
| Ký quỹ hàng hoá mô phỏng | Vàng 5%, bạc/bạch kim 8%, paladi 10%, dầu và đồng 6%, khí 10% | Vàng 5% (20:1), nhóm còn lại 10% (10:1) theo ESMA. Đề xuất đồng nhất 10% | ESMA (một phần) | Trung bình | P1 |
| Phí hàng hoá mô phỏng | 3.00 USD/lot/chiều | Hợp lý cho mô phỏng; ghi "phí mô phỏng" | - | Chưa kiểm | P2 |
| Vàng kịch bản (XAU-USD, 26Z, 27M) | Giá 2000 đến 1850, OKX XAU thật hôm nay khoảng 3604; tên "Vàng (mô phỏng)" | Đổi tên hiển thị "Vàng thử nghiệm (kịch bản kiểm thử)". Ghi chú ở bảng thông số: giá do kịch bản sinh ra, không phản ánh thị trường. Không sửa kịch bản | gold-term.json, OKX tickers | Đã kiểm | P0 |
| 27M ký hiệu tháng | Tên "03/2027", expiry 2027-03-31 | M = tháng 6: sửa expiry_date 2027-06-30, tên "06/2027". Giữ ký hiệu vì test dùng | Ký hiệu tháng CME F,G,H,J,K,M,N,Q,U,V,X,Z | Cao (chuẩn thị trường, chưa tải trang CME) | P0 |
| 26Z đáo hạn 2026-12-31 | Sau ngày đó từ chối lệnh | Quyết định: gia hạn expiry hay để làm ví dụ "đã đáo hạn" | service.py `_inactive_reason` | Đã kiểm | P0 |
| Giá đánh dấu | Trung điểm bid/ask | Chấp nhận cho demo. OKX thật dùng giá đánh dấu theo chỉ số; ghi rõ ở bảng thông số | service.py | Đã kiểm | Giữ |
| Dải giá lệnh giới hạn | ±5% mọi nhóm | Crypto, hàng hoá: ±5% chấp nhận. FX: ±1% (EURUSD biến động ngày khoảng 0.5%). Cần cấu hình theo nhóm (đổi contract). OKX có `floatPxLmtPct` 0.5% đến 2%, `maxPxLmtPct` tối đa lệch so với giá chỉ số | OKX docs (mô tả trường đã đọc, cách dùng chưa kiểm sâu) | Trung bình | P1 |
| Đóng vị thế | Đóng toàn bộ tại bid (mua) hoặc ask (bán) | Đúng. Không đóng một phần: chấp nhận cho demo | service.py | Đã kiểm | P2 |
| Giá cháy trên phiếu | Giải đúng công thức stop-out cho vị thế mới, tính ở giá phía đóng; bỏ qua phí đóng | Đúng, ghi "ước tính". Đã đối chiếu tay mua và bán | preview.ts | Đã kiểm | Giữ |
| Làm tròn khối lượng USD sang HĐ | Làm tròn xuống theo bước (đúng, không vượt số tiền) | Đúng | units.ts | Đã kiểm | Giữ |
| Khứ hồi USD, base (lỗi đã sửa) | `fromContracts` làm tròn USD half-even 2 số lẻ: 0.07 HĐ BTC ở 43000.37 hiện 30.10, nhập lại ra 0.06 | Làm tròn LÊN xu; base không làm tròn. Ví dụ tính tay: 0.07 x 0.01 x 43000.37 = 30.100259, hiện 30.11, ra lại 0.07 | units.test.ts | Đã kiểm (test) | Xong |
| Số tiền nhỏ hơn 1 bước | toContracts ra "0.00", phiếu báo "Nhập khối lượng." | Nên báo "Tối thiểu khoảng X USD" (tính min_qty x contract_size x giá). Cần sửa ticket.ts (ngoài phạm vi) | ticket.ts | Đã kiểm | P1 |
| Đơn vị "USD" ở phiếu | Hợp đồng thanh toán USDT, tiền ảo tính USD | Gọi "USD (mô phỏng)"; ghi "USDT" ở bảng thông số cho mã OKX | catalog_rows | Đã kiểm | P2 |

## Ngoại hối (quy ước để agent khác triển khai)
- Cặp: EUR-USD, GBP-USD, USD-JPY, AUD-USD, USD-CAD, USD-CHF, NZD-USD, EUR-JPY, GBP-JPY, EUR-GBP. Ký hiệu BASE-QUOTE như XAU-USD, price_source `sim`. Cần thêm `fx` vào enum `instruments.grp` (contracts/schema.sql, openapi.yaml, migration): ĐỀ XUẤT cho người nghiệm thu, tôi không sửa contracts.
- Lot chuẩn 100.000 đơn vị cơ sở; min 0.01, step 0.01, max 100 lot. Pip 0.0001 (JPY: 0.01); tick 0.00001 (JPY: 0.001).
- Đòn bẩy: cặp chính 30:1 (margin 3.333%, quy ước ESMA/FCA), AUD-USD và NZD-USD 20:1 (5%). Phí 0, thu bằng spread.
- Spread mô phỏng (pip, điển hình tài khoản standard, Trung bình): EUR-USD 1.0, GBP-USD 1.2, USD-JPY 1.0, AUD-USD 1.2, USD-CAD 1.5, USD-CHF 1.5, NZD-USD 1.6, EUR-JPY 1.8, GBP-JPY 2.5, EUR-GBP 1.5.
- Giá trị 1 pip, 1 lot: cặp định giá USD = 10 USD. USD-JPY = 1000 JPY / USDJPY (khoảng 6.45 USD ở 155). USD-CAD = 10 CAD / USDCAD. USD-CHF = 10 CHF / USDCHF. EUR-JPY, GBP-JPY = 1000 JPY / USDJPY. EUR-GBP = 10 GBP x GBPUSD.
- Lãi lỗ ra USD: lãi lỗ theo tiền định giá rồi quy đổi tại giá lúc đóng (JPY, CAD, CHF: chia USDJPY, USDCAD, USDCHF; GBP: nhân GBPUSD).
- Ký quỹ USD = qty x 100000 x (giá đồng cơ sở quy ra USD) x margin_rate. USD-JPY, USD-CAD, USD-CHF: không nhân giá (đồng cơ sở là USD). EUR-xxx nhân EURUSD; GBP-xxx nhân GBPUSD.
- Engine hiện tính `qty x contract_size x giá` theo tiền định giá nên SAI cho 6 cặp không định giá USD (ký quỹ USD-JPY phồng khoảng 155 lần). Phải sửa libs/finance và preview.ts/maxQty cùng lúc. Nếu thiếu thời gian: làm 4 cặp định giá USD trước.
- Swap qua đêm: bản đầu bỏ, ghi "chưa tính swap". Giờ: 24/5, Chủ nhật 17:00 đến thứ Sáu 17:00 giờ New York; engine chưa kiểm giờ nên phải thêm.
- Phiếu lệnh (đã làm trong units.ts): nhóm `fx` mặc định theo lot, chỉ một đơn vị "lot"; giá trị danh nghĩa USD tính được cho USD-xxx và xxx-USD, cặp chéo trả "chưa tính".

## Nhãn và thuật ngữ hiển thị
| Chỗ | Vấn đề | Đề xuất |
|---|---|---|
| Spec panel, dòng "Ký quỹ duy trì (maintenance_rate)" | Engine không dùng; khách hiểu là ngưỡng thanh lý | Bỏ dòng, hoặc đổi thành "Mức stop-out: 50% ký quỹ đã dùng" |
| Spec panel, tên trường tiếng Anh trong ngoặc (contract_size, tick_size...) | Lẫn tiếng Anh kỹ thuật vào giao diện khách | Bỏ phần trong ngoặc, giữ ở trang tài liệu |
| Spec panel, thiếu "Đòn bẩy tối đa", "Funding", "Phí" | Hồ sơ hợp đồng chuyên nghiệp phải có | Thêm đòn bẩy = 1/margin_rate; funding "chưa tính" |
| "Giá cháy ước tính" | Tiếng lóng crypto; không hợp với vàng, FX | "Giá thanh lý ước tính (stop-out)" |
| "Chi phí (ký quỹ)" | Dễ hiểu là phí | "Ký quỹ cần" |
| "giá trị thật ... USD" ở gợi ý khối lượng | "Thật" dễ hiểu là tiền thật | "giá trị danh nghĩa" |
| "HĐ" cho dầu, vàng OKX | HĐ OKX nhỏ (1 HĐ vàng = 0.001 oz, dầu WTI = 0.1 thùng), khác lot CME | Giữ "HĐ", luôn kèm "1 HĐ = ... đơn vị" (đã có). Không dùng chữ "lot" cho mã OKX. FX dùng "lot" |
| Spec panel, câu "Giá lấy từ dữ liệu công khai của sàn" | Nêu sàn OKX là thông tin hiển nhiên đã quyết định bỏ | Giữ gọn: "Giá tham chiếu từ thị trường, lệnh khớp trong mô phỏng" |
| Câu "không phải giá CME/ICE/LME hay sàn nào" | Nhắc tên sàn thật trong câu phủ định, vô hại nhưng thừa | Đổi: "Giá do kịch bản kiểm thử sinh ra, không phản ánh thị trường" |
| Biểu ngữ DEMO / MÔ PHỎNG, nhãn "Tiền ảo" | Rõ ràng, không giả làm sàn thật | Giữ |

## Việc phải sửa (theo thứ tự)
1. P0: áp dụng margin_rate theo `per_symbol_okx` (maintenance = margin/2). Seed dùng ON DUPLICATE KEY `id=id` nên không cập nhật dòng đã có: cần migration UPDATE hoặc xoá và seed lại.
2. P0: sửa expiry 27M sang 2027-06-30 và tên "06/2027"; quyết định xử lý đáo hạn 26Z; đổi tên và ghi chú vàng kịch bản.
3. P0: bỏ/đổi dòng "Ký quỹ duy trì" ở spec panel; đổi "Giá cháy", "Chi phí (ký quỹ)", "giá trị thật".
4. P1: `fx` vào enum grp (contracts), engine quy đổi lãi lỗ và ký quỹ, kiểm giờ giao dịch; phương án nhanh: 4 cặp định giá USD.
5. P1: `commission_rate` theo % danh nghĩa; ghi "chưa tính funding".
6. P1: dải giá theo nhóm; thông báo "tối thiểu khoảng X USD" khi số tiền nhỏ hơn một bước (ticket.ts).
7. P1: kỳ hạn BTC/ETH đổi contract_size về 0.01 / 0.1 (cần migration và đổi fixture units.test.ts dùng cỡ 1).
8. P2: nhãn H100, đơn vị USDT, trần đòn bẩy cân nhắc lại nếu muốn bám sát OKX (100x).

## Chưa kiểm và rủi ro
- Chưa kiểm: tick/cỡ của PL, PA, Brent, SI tick 0.005 (không dùng trong seed), giờ giao dịch cuối tuần của hàng hoá/cổ phiếu/chỉ số trên OKX, lever của kỳ hạn FUTURES, cách OKX áp dụng `floatPxLmtPct`, spread FX từ nguồn công khai.
- Số phí 0.02%/0.05% chỉ từ nguồn thứ ba (trang phí chính thức của OKX không hiện số trong lần tải).
- Rủi ro: hạ trần xuống 1/margin_rate thấp (2% cho BTC) làm stop-out chạm sớm với giá đóng theo bid/ask; nếu thấy gắt có thể giữ trần 20x cho mọi mã crypto (5%) và chỉ sửa 26 mã vượt lever OKX.
- Tôi không đổi seed.py, router.py, contracts, ticket.ts, preview.ts.
