# Báo cáo tổng hợp: toàn bộ hệ thống từ đầu

Ngày 22/12/2026 (cập nhật lần 3, chiều 22/12: đổi tên thành VietTrading, làm giao diện khu nhân viên CRM, ẩn khối lượng giả của mã mô phỏng, thêm chân trang báo mô phỏng. Lần 2: đăng nhập, đăng ký, Google, kế hoạch mới). Viết cho người chưa biết gì về dự án. Ảnh nằm ở `docs/screenshots/tong-quan/`, chụp từ bản demo đang chạy trên máy này.

Mức chắc chắn dùng trong file:
- **Đã kiểm**: tôi tự chạy lại hoặc tự nhìn thấy trong phiên làm việc này.
- **Agent báo**: chỉ có báo cáo của agent phụ, tôi chưa chạy lại.
- **Chưa kiểm**: chưa ai kiểm.

## 1. Đây là gì

Một nền tảng môi giới giao dịch phái sinh **mô phỏng**, giao diện kiểu OKX (nền tối, dày thông tin). Dùng cho hai việc: hồ sơ xin việc (khớp mô tả Fullstack của Đông Đô Partners) và công cụ cá nhân.

Tên sản phẩm: **VietTrading** (đổi từ "Đông Phương Demo" ngày 22/12 theo yêu cầu của bạn; một hằng số `APP_NAME` trong `web-v2/src/lib/config.ts`). Tên mới không còn chữ "Demo", nên mọi trang (trừ terminal toàn màn hình) có thêm chân trang "VietTrading · Nền tảng mô phỏng: tiền ảo, ... không phải sàn hay công ty môi giới thật".

Sự thật cần nhớ:
- Tiền là tiền ảo. Lệnh chỉ khớp trong mô phỏng của chúng tôi. Không phải môi giới thật, không giấy phép, không đưa lệnh ra thị trường.
- Giá lấy từ OKX (chỉ đọc) hoặc do chúng tôi mô phỏng. Không phải giá CME, ICE, LME hay NASDAQ.
- Cổ phiếu, chỉ số, vàng, dầu trên nền tảng là **hợp đồng vĩnh cửu của OKX** bám theo tài sản gốc. Một số cổ phiếu trong danh sách là token trước IPO (ANTHROPIC, MINIMAX, ZHIPU, UNITREE...), chưa được lọc.
- Hiệu quả của bot tín hiệu mới là giả thuyết, chưa chứng minh.

## 2. Kiến trúc: ai làm gì

```
 OKX (giá công khai, chỉ đọc)       Kịch bản mô phỏng (vàng kỳ hạn)      FX mô phỏng neo ECB
            \                                  |                                /
             \                                 |                               /
              +------------------  GATEWAY (Go, cổng 8180)  -----------------+
                                    |  ghi tick/nến/sổ lệnh vào Redis
                                    |  đẩy WebSocket cho trình duyệt
                                    v
   Trình duyệt  <--  WEB (Next.js, cổng 3100)  <--REST-->  API (FastAPI, cổng 8100)
                                                              |        |
                                                           MySQL     Redis
                                                  (sổ cái, lệnh,    (giá mới nhất,
                                                   vị thế, nến)      phiên đăng nhập)
                                                              ^
                                         WORKER (theo dõi rủi ro: margin call, stop-out, TP/SL)
```

| Thành phần | Công nghệ | Việc làm |
|---|---|---|
| web-v2 | Next.js 15, TypeScript, Tailwind v4, Lightweight Charts | Giao diện khách hàng: thị trường, terminal, ví, tài khoản |
| api | FastAPI, SQLAlchemy | Đăng nhập, danh mục, đặt lệnh, sổ cái, nạp tiền, phân tích |
| worker | cùng ảnh với api | Quét vị thế liên tục để xử lý margin call, stop-out, chốt lời cắt lỗ |
| gateway | Go | Lấy giá từ nhiều nguồn, phát qua WebSocket, ghi Redis |
| mysql 8.4 | | Sổ cái kép, lệnh, vị thế, nến lịch sử, danh mục hợp đồng |
| redis 7 | | Giá mới nhất, phiên đăng nhập, kênh nến |
| engine phân tích | Python | Tính EMA, pivot, vùng hỗ trợ kháng cự, kịch bản (chờ, kích hoạt, vô hiệu) |
| (đã gỡ) okx_scalper | Python | Bot tín hiệu cũ: đã xóa khỏi repo và khỏi Hetzner ngày 22/12/2026 |

Trạng thái hiện tại (Đã kiểm): 5 container `webv2plat-*` đang chạy (api, worker, gateway, mysql, redis), cổng 8100, 8180, 3317, 6390. Web chạy bằng dev server ở cổng 3100, **chưa đóng gói Docker**.

## 3. Luồng dữ liệu giá

1. Gateway mở kết nối tới OKX, chỉ khi có người xem mã đó (tối đa 64 mã).
2. Mỗi tick ghi vào Redis (`tick:last:<mã>`), nến phát qua kênh Redis, sổ lệnh cũng vậy.
3. Trình duyệt nối WebSocket vào gateway, nhận tick và nến để vẽ biểu đồ.
4. API **không tin giá do trình duyệt gửi**. Khi khớp lệnh, API đọc giá từ Redis và từ chối nếu tick quá cũ (mặc định 10 giây).
5. Nến lịch sử nằm trong MySQL. Dịch vụ **`candles`** (container riêng, `scripts/candle_sync.py`) tự đồng bộ: mỗi khi một khung vừa đóng nến thì cập nhật khung đó cho mọi hợp đồng OKX đang hoạt động (1m mỗi phút, 5m mỗi 5 phút, ...), và bổ sung nến FX mô phỏng. **Mỗi hợp đồng chỉ lấy nến từ đúng nguồn của nó, không trộn sàn** (xem 14.1). Lần chạy đầu nạp bù khoảng 390.000 nến cho 208 hợp đồng mất khoảng 7 phút (Đã kiểm), sau đó mỗi vòng nhẹ.

Ba nguồn giá, mỗi dòng trên giao diện ghi rõ nguồn:

| Nguồn | Gồm | Nhãn |
|---|---|---|
| OKX thật (chỉ đọc) | crypto, cổ phiếu, chỉ số, vàng, dầu... | không hiện nhãn (người dùng yêu cầu bỏ chữ OKX) |
| Kịch bản mô phỏng | vàng kỳ hạn `XAU-USD-26Z`, `XAU-USD-27M` | "Mô phỏng" |
| FX mô phỏng neo ECB | 10 cặp ngoại hối | "Mô phỏng" |

## 4. Tài khoản và tiền

Đăng nhập demo (mật khẩu chung `12345678`, đều có đuôi `@demo.test`): admin, manager, ib, client1, client2, client3.

| Loại | Cách có tiền | Ghi chú |
|---|---|---|
| Demo | Bấm "Nhận tiền ảo", tối đa 10.000 USD tổng cộng | Lãi giao dịch không tính vào hạn mức. "Đặt lại tài khoản demo" xoá lệnh, vị thế, cấp lại |
| Live (thanh toán thử nghiệm) | Nạp qua VNPay **sandbox** (tiền không thật) | Khớp lệnh vẫn mô phỏng. Có thanh nhãn riêng, nói rõ là thử nghiệm |

Sổ cái là **bút toán kép**: mọi giao dịch có tổng nợ bằng tổng có, số tiền lưu dạng chuỗi thập phân (không dùng số thực). Có view kiểm tra giao dịch lệch (`v_unbalanced_transactions`), test khẳng định luôn rỗng.

Đã kiểm trong phiên này: ảnh `13-vi.png` cho thấy số dư 10.977,60 USD, đã nhận 10.000/10.000 USD, thanh margin, sao kê, nút "Đặt lại tài khoản demo" (đã chuyển từ thanh vàng xuống đây).

### 4b. Đăng nhập, đăng ký, Google (làm mới hôm nay)

Ảnh: `01-dang-nhap.png`, `01b-dang-ky.png`, `01c-sau-dang-ky.png`, `01d-dang-nhap-dien-thoai.png`.

| Việc | Cách làm | Mức |
|---|---|---|
| Trang đăng nhập và đăng ký mới | Hai cột: bên trái giới thiệu sản phẩm, bên phải biểu mẫu. Điện thoại chỉ còn biểu mẫu. Hiện/ẩn mật khẩu, báo lỗi theo từng ô | Đã kiểm bằng ảnh và 4 test Playwright (dữ liệu giả) |
| Tạo tài khoản | `POST /v1/auth/register`: tạo khách, ví sổ cái và **một tài khoản demo**, đăng nhập luôn. Mật khẩu tối thiểu 10 ký tự, có chữ và số, không phổ biến, không chứa tên email. Giới hạn 5 lần mỗi giờ mỗi IP. Không cho tự chọn vai trò hay IB | Đã kiểm: 29 test backend, và đăng ký thật trên demo vào được `/dashboard` |
| Đăng nhập Google | OAuth 2.0 mã uỷ quyền + PKCE + state + nonce. `state` dùng một lần, gắn với cookie của đúng trình duyệt. Kiểm iss, aud, hạn, nonce, email đã xác minh. Chưa có tài khoản thì tạo mới (kèm demo). **Không tự gộp** với tài khoản email và mật khẩu cùng địa chỉ (trả `account_exists_password`), vì chưa xác minh email nên gộp sẽ cho phép chiếm tài khoản | Đã kiểm bằng test với Google **giả** (14 tình huống, gồm token sai nonce, sai aud, hết hạn, phát lại state). **Chưa thử với Google thật** |
| Nút Google | Bật khi máy chủ có `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET`, không thì nút xám. Hiện đang xám | Đã kiểm |

Để bật Google thật, bạn làm (tôi không nhập khoá hộ): vào Google Cloud Console, tạo OAuth client loại Web, thêm địa chỉ chuyển hướng `http://localhost:3100/api/session/google/callback` (và địa chỉ thật khi deploy), rồi đặt ba biến `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` vào `.env` của API. Đừng dán khoá vào chat.

**Chưa làm:** xác minh email và quên mật khẩu (cần dịch vụ gửi thư), xác thực hai bước, điều khoản sử dụng đầy đủ (hiện chỉ có ô xác nhận "đây là mô phỏng").

**Tài khoản live (0 USD):** API `/me` giờ trả thêm `mode` (demo hoặc live) nên giao diện nhận ra tài khoản live. Đăng nhập `client3@demo.test` (mật khẩu `12345678`) thấy "Ví Live (thanh toán thử nghiệm)", số dư 0,00 USD, nút "Nạp tiền" (ảnh `13b-vi-live-0d.png`). Nút đang xám vì chưa có khoá VNPay sandbox. Một người **chưa** có cả demo lẫn live trên cùng đăng nhập (xem kế hoạch).

## 5. Luồng nạp tiền live (VNPay sandbox)

1. Khách nhập số VND, API tạo đơn nạp, chụp tỷ giá VND/USD lúc đó, trả đường dẫn thanh toán đã ký HMAC-SHA512.
2. Khách trả bên VNPay.
3. VNPay gọi `IPN` (máy chủ tới máy chủ). **Chỉ IPN đã ký đúng mới cộng tiền.** Trang trả về của trình duyệt chỉ hiển thị, không bao giờ cộng tiền.
4. IPN đi qua yêu cầu nạp (`funding_requests`), tự duyệt bằng người dùng hệ thống, ghi sổ một lần dù IPN gửi trùng.
5. Đối soát bằng `scripts/reconcile_payments.py`.

Trạng thái:
- Backend và test: Đã kiểm (29 test thanh toán đạt sau khi sửa lỗi ghi sổ không nguyên tử mà Codex phát hiện).
- Giao diện ví live: mới chạy với dữ liệu giả (T8). **Chưa nối backend thật.**
- **Demo hiện tại chưa bật thanh toán** (chưa có khoá VNPay sandbox), nên tab Live chưa dùng được ở đây. Bạn tự đăng ký merchant sandbox và đặt `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` vào `.env`. Tôi không đọc và không nhập khoá.
- Phần chạy thật với sandbox VNPay: **chưa kiểm**.

## 6. Danh mục hợp đồng

Ảnh: `03-thi-truong.png`, `04-thi-truong-*.png`.

| Nhóm | Số hợp đồng | Nguồn giá | Ghi chú |
|---|---|---|---|
| Crypto | 132 | OKX | Gồm BTC, ETH, 100 altcoin hàng đầu, BTC/ETH kỳ hạn |
| Cổ phiếu | 60 | OKX | Top theo doanh số, có token trước IPO |
| Chỉ số | 5 | OKX | US100, US500, JP225, KR200 và chỉ số giá GPU H100 |
| Hàng hoá | 18 | OKX; WTI-USD và NATGAS-USD còn mô phỏng | Vàng, bạc, dầu WTI/Brent, khí... (kim loại 12, năng lượng 6) |
| Vàng kỳ hạn | 4 (XAU-USD, 26Z, 27G, 27M) | **Giá OKX + chênh lệch kỳ hạn** | Mục 6b |
| Ngoại hối | 10 | Mô phỏng neo ECB | **Chỉ 4 cặp đặt lệnh được** (mục 7) |

Số liệu crypto, cổ phiếu, chỉ số, hàng hoá: Đã kiểm trên DB demo trước khi thêm FX (208 hoạt động, 7 đã gỡ vì không có giá). FX: Đã kiểm 10 dòng qua API.

### 6b. Vàng kỳ hạn: giá OKX cộng chênh lệch kỳ hạn (sửa 22/12)

Trước đây vàng kỳ hạn là giá kịch bản tự sinh quanh 2.000, lệch xa giá thật (khoảng 3.600). Nay không còn số tự sinh nào cho vàng.

| Hợp đồng | Công thức | Ví dụ đo ngày 22/12 (Đã kiểm qua API) |
|---|---|---|
| XAU-USD (vĩnh cửu) | giá OKX XAU-USDT-SWAP, chênh lệch 0 | 3.599,35 (OKX báo 3.599,2) |
| XAU-USD-26Z (đáo hạn 31/12/2026) | giá OKX x (1 + 4%/năm x số ngày còn lại / 365) | 3.602,90 (còn 9 ngày, +0,0986%) |
| XAU-USD-27G (28/02/2027, mới thêm để thay thế dần 26Z) | như trên | 3.626,17 |
| XAU-USD-27M (30/06/2027, sửa nhãn từ 03/2027: chữ M của CME là tháng 6) | như trên | 3.674,30 |

- Tham số ở một nơi: `services/gateway/basis_contracts.json`. Gateway Go, API (sổ lệnh, lệnh khớp, thống kê 24h) và bộ đồng bộ nến Python dùng cùng công thức, cùng vector kiểm (`basis_test.go`, `tests/test_basis.py`), làm tròn nửa lên.
- Nến: nến OKX của XAU-USDT-SWAP nhân hệ số theo ngày của từng nến; **khối lượng là khối lượng thật của OKX**. Nến giả cũ đã bị xoá khi đổi nguồn.
- Sổ lệnh và lệnh khớp là của mã gốc OKX nhân giá theo hệ số, không bịa độ sâu.
- Nhãn nguồn trên giao diện: "Giá OKX + chênh lệch kỳ hạn" (`price_source = okx_basis`, `is_simulated = false`).
- Gateway từ chối khởi động nếu một mã vừa nằm trong kịch bản vừa nằm trong `okx_basis` (lỗi này từng làm giá nhảy qua lại giữa 2.000 và 3.600).
- **Nói thật:** đây là chênh lệch kỳ hạn tính theo công thức 4%/năm do mình chọn, không phải giá niêm yết của CME. Mức 4% chưa đối chiếu với đường cong kỳ hạn thật (Chưa kiểm).
- Đã bỏ nguồn `scenario` khỏi mặc định của compose. Hệ quả: mất nút ép giá lên xuống để diễn margin call trên vàng; WTI-USD và NATGAS-USD (vẫn price_source sim) hiện không còn nguồn giá.
- Ảnh: `docs/screenshots/markets-gold-basis.png`, `docs/screenshots/trade-gold-26z.png`.

Ký quỹ lấy từ đòn bẩy tối đa của OKX, **trần 20 lần** (ký quỹ ít nhất 5%): 182 hợp đồng 5%, 25 hợp đồng 10%, 1 hợp đồng 33%. Ký quỹ duy trì bằng một nửa, nhưng **engine chưa dùng** số này (chỉ dùng ngưỡng margin call 100% và stop-out 50% của tài khoản).

## 7. Ngoại hối (mới xong)

Ảnh: `04-thi-truong-ngoai-hoi.png`, `11b-giao-dich-eurusd-mo-phong.png`.

- OKX không có ngoại hối. MEXC bị chặn ở Việt Nam nên bỏ. Chọn hướng: **tỷ giá ngày của ECB (qua Frankfurter) làm mốc, trong ngày là mô phỏng tất định**, luôn gắn nhãn "Mô phỏng".
- Giá là hàm của (hạt giống, mã, thời điểm), nằm trong biên 0,64% quanh mốc ECB. Spread theo `docs/finance/instrument_specs.json` (ví dụ EURUSD 1 pip). Thứ bảy, chủ nhật không phát giá.
- 10 cặp: EURUSD, GBPUSD, AUDUSD, NZDUSD (đặt lệnh được) và USDJPY, USDCAD, USDCHF, EURJPY, GBPJPY, EURGBP (**tạm dừng**).
- Lý do tạm dừng, Đã kiểm qua báo cáo agent và đọc mã: engine ghi lãi lỗ bằng đúng đồng định giá vào sổ cái USD. Với cặp có đồng định giá khác USD, lãi lỗ sai khoảng 160 lần (USDJPY), ký quỹ phồng khoảng 160 lần. Hàm quy đổi đúng đã có (`libs/finance/fxconv.py`, test tính tay) nhưng **chưa nối** vào 5 chỗ tính tiền. Đừng bật `active` trước khi nối.
- Ký quỹ 1:30 (AUD, NZD 1:20) theo file tài chính, **đang ghi "đề xuất", chưa được bạn chốt**.
- Kiểm trong phiên này: tab Ngoại hối hiện đủ 10 dòng, 4 cặp có nút Giao dịch, 6 cặp có nhãn "Tạm dừng" và nút "Xem". Giá EURUSD 1,0695, GBPUSD 1,2801, USDJPY 161,66 (Đã kiểm). Agent báo: mua 0,1 lot EURUSD khớp, ký quỹ 356,34 USD khớp tính tay trong stack thử riêng.

## 8. Terminal giao dịch

Ảnh: `08-giao-dich-vang-lot.png`, `09-giao-dich-aapl-usd.png`, `10-giao-dich-dau.png`, `11-giao-dich-chi-so-us500.png`, `12-phieu-lenh-btc-nhap-usd.png`, `16-dien-thoai-giao-dich.png`.

- **Biểu đồ**: nến, 6 khung (1m đến 1d), chỉ báo, công cụ vẽ (đường, vùng, vị thế Long/Short kéo thả được, "Đặt theo hình" điền phiếu lệnh nhưng không tự gửi).
- **Sổ lệnh, lịch sử giao dịch, thông tin hợp đồng** (lot, bước giá, ký quỹ, giờ giao dịch).
- **Phiếu lệnh**: lệnh thị trường và giới hạn, TP/SL, ước tính phí, giá thanh lý ước tính, dải giá cho phép (chặn tại chỗ nếu ngoài dải).
- **Đơn vị số lượng theo loại tài sản** (sửa theo góp ý của bạn): crypto, cổ phiếu, chỉ số mặc định nhập bằng **USD** (có thể chuyển sang coin hoặc HĐ); vàng, dầu, nông sản mặc định nhập bằng **HĐ**; FX bằng **lot**. Hệ thống tự quy ra số hợp đồng, làm tròn xuống theo bước. Backend luôn nhận số hợp đồng. 11 test tính tay.
- Vàng thật trên OKX có 1 HĐ = 0,001 ounce, nên giao diện ghi "HĐ" chứ không phải "lot" 100 ounce như sàn CFD.
- Đã bỏ chữ "Giá trực tiếp", chấm xanh trạng thái, chữ "OKX", và thanh vàng "DEMO / MÔ PHỎNG" theo yêu cầu của bạn. Dấu hiệu cho biết đây là mô phỏng: dòng nhắc ở trang đăng nhập, **chân trang trên mọi trang (mới, 22/12)**, nhãn "Tiền ảo" ở phiếu lệnh, "Tài khoản demo", nhãn "Mô phỏng" trên mã mô phỏng. Terminal toàn màn hình không có chân trang (giữ chiều cao biểu đồ), dựa vào nhãn "Tiền ảo" ở phiếu lệnh.
- **Mã mô phỏng không còn hiện khối lượng giả** (22/12): `hasRealVolume()` trong `web-v2/src/lib/market/ticker.ts`. Mã có `is_simulated` (FX neo ECB, vàng kịch bản) hiện "—" ở "KL 24h (HĐ)" của terminal và "Doanh số 24h" của trang Thị trường, thay vì số đếm của bộ mô phỏng (trước đây "9,23 Tỷ"). Có test đơn vị và test e2e.

## 9. Phân tích: thanh gợi ý và kịch bản

Ảnh: `05-giao-dich-xrp-goi-y.png`, `06-giao-dich-xrp-phan-tich.png`, `07-giao-dich-xrp-ve-kich-ban.png`.

Luồng: thanh mỏng trên biểu đồ **xoay câu gợi ý theo mã đang xem** (BTC nói BTC, vàng nói Vàng, dầu nói Dầu WTI hoặc Brent) → bấm → mở khung phân tích → engine trả kịch bản → bật "Hiện đường kịch bản" thì vẽ lên biểu đồ.

- Câu gợi ý là **mẫu câu**, không nói trạng thái thị trường, không gọi API khi chưa bấm.
- Engine là mã tất định, không phải AI: tìm pivot, vùng hỗ trợ kháng cự, xu hướng EMA20/EMA50, rồi cho trạng thái: chờ, sẵn sàng, kích hoạt, vô hiệu, dữ liệu cũ, thiếu dữ liệu.
- Ví dụ trong ảnh 07 (XRP 15 phút, Đã kiểm): kịch bản giảm, vùng bán 0,7489 đến 0,7506, vô hiệu trên 0,7513, mục tiêu 0,7441 và 0,7430. Hệ thống **đưa gợi ý tham khảo và điền phiếu lệnh, không tự đặt lệnh**.
- Kiểm kịch bản trên API cho nhiều mã (BTC, ETH, SOL, XRP, DOGE, AAPL, NVDA, TSLA, US100): có đủ các trạng thái. Đã kiểm.
- Chưa làm: hiện câu đã chọn như một tin nhắn trong khung chat; tự bật đường kịch bản khi có kịch bản.
- Bot `okx_scalper` đã gỡ (22/12/2026). Bảng và API tín hiệu còn nhưng chưa có nguồn ghi.

## 9b. Khu nhân viên (CRM), làm mới chiều 22/12

Ảnh: `15a-nhan-vien-tong-quan.png` đến `15h-nhan-vien-hoa-hong-ib.png` (mục 12). Chụp ở chế độ dữ liệu giả (`NEXT_PUBLIC_API_MOCK=1`), bản build production.

Trước đây `/staff` chỉ là trang giữ chỗ. Giờ là giao diện thật, chỉ gọi các endpoint **đã có** trong `contracts/openapi.yaml` (không thêm endpoint nào):

| Trang | Làm gì | Endpoint |
|---|---|---|
| Tổng quan `/staff` | Số yêu cầu đang chờ (tự làm mới 15 giây), số khách, số IB, nạp ròng tháng này; bảng "Cần xử lý" | `/funding-requests`, `/customers`, `/ib/tree`, `/reports/funding-summary` |
| Hàng đợi `/staff/queue` | Tab Chờ duyệt / Đã ghi sổ / Từ chối / Tất cả. Duyệt hoặc từ chối qua hộp thoại xác nhận; từ chối bắt buộc lý do. Mỗi lần bấm dùng một Idempotency-Key (bấm lặp không duyệt hai lần). Bộ lọc nằm trên URL để báo cáo dẫn xuống được | `/funding-requests`, `/funding-requests/{id}/decision` |
| Khách hàng `/staff/customers` | Tìm theo tên hoặc email, lọc theo nhánh IB, phân trang; tạo khách (admin, manager, IB) | `/customers` |
| Hồ sơ khách `/staff/customers/{id}` | Thông tin, IB phụ trách, KYC, mức rủi ro, tài khoản giao dịch, tổng nạp/rút đã ghi sổ, yêu cầu gần đây | `/customers/{id}`, `/funding-requests?user_id=` |
| Cây IB `/staff/ib` | Cây nhiều cấp (cha trước con), rebate/lot, khách trực tiếp và khách cả nhánh; bấm một IB để xem khách của nhánh đó. IB đăng nhập thấy thêm "Hoa hồng của tôi" tháng này | `/ib/tree`, `/ib/commissions` |
| Báo cáo `/staff/reports` | Theo ngày hoặc theo IB, chọn kỳ; mỗi dòng dẫn xuống đúng danh sách yêu cầu tạo nên con số (drill-down). Dòng "Không thuộc IB" của API chưa truy được nên hiện chữ, không có liên kết | `/reports/funding-summary` |
| Rủi ro, Kiểm toán | **Chưa có dữ liệu**: trang nói thẳng là hợp đồng API chưa có endpoint, không hiện số giả | (chưa có) |

Quy tắc ở giao diện (chỉ để giải thích sớm, API vẫn là lớp chặn thật):
- Ai duyệt được: theo `MATRIX` trong `web-v2/src/lib/permissions` (quản lý, quản trị; vai trò "rủi ro" chỉ khoản không quá 10.000 USD). Không tự duyệt yêu cầu của chính mình. Hàm `decisionBlock()` có 12 test đơn vị.
- **Ngưỡng bốn mắt 10.000 USD vẫn là đề xuất, chưa được bạn chốt** (mục 11). Backend hiện chỉ cho manager và admin duyệt, chưa có vai trò "rủi ro" và "CRM (support)" trong hợp đồng, nên ngưỡng chỉ có ý nghĩa khi thêm hai vai trò đó.
- Menu bên trái chỉ sáng mục đang mở (trước đây "Tổng quan" sáng ở mọi trang `/staff/*`).

Dữ liệu giả cho chế độ mock (`web-v2/src/lib/api/mock/crm.ts`) bắt chước backend: phạm vi theo cây IB, 409 khi yêu cầu đã xử lý, 403 khi tự duyệt, 422 khi từ chối thiếu lý do, báo cáo theo IB gồm dòng "Không thuộc IB". Duyệt yêu cầu nạp của khách demo thì số dư ví demo của khách tăng ngay.

**Chưa kiểm với backend thật** (MySQL + API): mới chạy trên dữ liệu giả. Việc cần làm tiếp: mở `/staff` trên demo cổng 3100 bằng `manager@demo.test`, duyệt một yêu cầu thật và đối chiếu bút toán trong sổ cái.

## 10. Kiểm tra chất lượng

| Việc | Kết quả | Mức |
|---|---|---|
| Giao diện: kiểu dữ liệu, lint, test đơn vị | sạch, 728 đạt | Đã kiểm hôm nay |
| Đăng ký và Google (pytest, MySQL+Redis thật, Google giả) | 29 đạt, cộng hợp đồng 16 và di trú 4 | Đã kiểm hôm nay |
| Hợp đồng, danh mục, điều khoản ký quỹ (pytest) | 30 đạt | Đã kiểm hôm nay |
| FX: mô hình, neo ECB, quy đổi (pytest) | 29 đạt | Đã kiểm hôm nay |
| Cổng thanh toán (pytest) | 29 đạt | Đã kiểm trước đó |
| Gateway Go (vet, race, Redis thật) | 48 đạt | Agent báo |
| Khu nhân viên: test đơn vị mới (`crm.test.ts` 12, `ticker.test.ts` thêm 2) | đạt | Đã kiểm 22/12 (môi trường của Claude, bản sao `web-v2`) |
| Khu nhân viên: e2e `e2e/staff.spec.ts` (duyệt, từ chối, tạo khách, phạm vi IB, drill-down báo cáo, điện thoại không cuộn ngang, khối lượng mã mô phỏng) | 7/7 đạt, cùng `screens.spec.ts` 9/9 | Đã kiểm 22/12, bản build production chế độ dữ liệu giả |
| `next build` (chế độ dữ liệu giả) | đạt, `/staff` 15 kB | Đã kiểm 22/12 |
| Toàn bộ Playwright (69 test, bản build production dữ liệu giả) | 56 đạt, 13 hỏng: `deposit` (6), `draft-lines` (2), `drawings` (2), `positions` (1), `spike-klc` (1). Chạy lại các spec đó trên code **trước** thay đổi 22/12: 10 lỗi tái hiện y hệt (3 lỗi còn lại không chạy tới vì hết giờ), nên đây là lỗi có sẵn, không do khu nhân viên. Nhiều khả năng các spec này được viết cho server dev | Đã kiểm 22/12; **chưa sửa** |
| Test đơn vị toàn bộ (vitest) | 681/682 đạt trong bản sao; `answer.test.ts` và `verification.test.ts` cần file ngoài `web-v2` (engine Python, fixture) nên chỉ chạy được trên máy này | Chưa chạy lại trên máy này |
| Toàn bộ pytest một lượt | **chưa chạy** | Chưa kiểm |
| Rà soát độc lập bằng Codex (chỉ đọc) | `docs/reports/codex_review.md`: 1 lỗi thật đã sửa, 2 chỗ README sai đã sửa, 1 mục từ chối có lý do | Đã kiểm |
| Rà soát tài chính bằng agent chuyên | `docs/reports/finance_review.md`: một số mục đã làm, phần còn lại ở mục 11 | Đã kiểm một phần |

Chỉ báo: 15 chỉ báo hiển thị được vì đã **đối chiếu hai nguồn độc lập** (sai số dưới 1e-9). Chỉ báo chưa kiểm chứng bị ẩn. Danh sách 129 chỉ báo của TradingView đã phân loại A đến E ở `docs/tham_khao/tradingview_chi_bao_danh_sach.md`: mới làm nhóm A (15), nhóm B (16) đã có thiết kế, chưa làm.

## 11. Việc còn dang dở và rủi ro (nói thẳng)

**Cần bạn quyết định:**
1. ~~Sửa bot `okx_scalper` trên Hetzner~~ Hủy: bot đã bị gỡ hoàn toàn ngày 22/12/2026.
2. Ngưỡng duyệt bốn mắt 10.000 USD cho nạp rút và việc "support chỉ thấy khách được phân công".
3. Có làm chỉ báo SMC/ICT không, và có bắt đầu Task 0 (bảng đăng ký chỉ báo) không.
3b. Một người dùng có cả demo và live trên cùng đăng nhập không (cần đổi hợp đồng và ví sổ cái theo từng tài khoản). Hiện đang tách hai đăng nhập.
4. Ký quỹ FX 1:30 theo file tài chính hay 1:100 như yêu cầu ban đầu.
5. Đề xuất đổi hợp đồng từ T7/T8 (tài khoản live cùng người dùng, mã lỗi riêng cho quá 5 lệnh chờ...). Tôi đề xuất tự làm.

**Lỗi và thiếu sót đã biết:**
- ~~Khu nhân viên chỉ là trang giữ chỗ~~ **Đã làm 22/12** (mục 9b). Còn lại: trang Rủi ro và Kiểm toán chờ endpoint; chưa thử với backend thật; chưa có sửa hồ sơ khách và phân công khách cho CRM (hợp đồng chưa có endpoint).
- **FX non-USD chưa đặt lệnh được** (mục 7).
- ~~Khối lượng FX là số giả~~ **Đã sửa 22/12**: mọi mã mô phỏng hiện "—" ở KL 24h và Doanh số 24h (mục 8).
- 13 test e2e có sẵn đang hỏng trên bản build production (mục 10). Chưa sửa.
- **Phân tích FX khung 15m và 1h báo thiếu dữ liệu** vì nến bỏ cuối tuần tạo khoảng trống, engine đòi nến liên tục. Đã kiểm trên API. Chưa xử lý.
- **Nến tự cập nhật bằng dịch vụ `candles` (mới).** Vòng đầu 208 hợp đồng OKX có nến đủ 6 khung (1 lỗi mạng thoáng qua, tự bù ở vòng sau). Các mã altcoin trước đây báo thiếu dữ liệu nay phân tích được (ADA, LINK khung 1h: Đã kiểm). Giới hạn: nếu OKX lỗi quá lâu thì phân tích báo "dữ liệu cũ" đúng như thiết kế; chưa đo tải khi có nhiều khách.
- **`XAU-USD-26Z` hết hạn 31/12/2026** (9 ngày nữa), sau đó lệnh bị từ chối. Đã thêm `XAU-USD-27G` (02/2027) để thay; chưa có việc tự động chuyển kỳ hạn (rollover) khi đáo hạn.
- Agent tài chính đề xuất mà tôi **chưa làm** (nhãn 27M và giá vàng đã xong, mục 6b): đổi một số nhãn ("Ký quỹ duy trì", "Giá cháy", "Chi phí (ký quỹ)"), phí theo phần trăm giá trị thay vì cố định theo lot, thêm funding, thu hẹp dải giá cho FX, giảm kích thước tối thiểu của BTC/ETH kỳ hạn (hiện tối thiểu khoảng 456 USD).
- Engine **không kiểm giờ giao dịch** (`trading_hours`). FX cuối tuần chỉ bị chặn gián tiếp vì không có tick mới. Cuối tuần thật mới chỉ kiểm bằng đồng hồ giả.
- Gateway đọc tệp neo ECB lúc khởi động, **chưa có lịch cập nhật hằng ngày**.
- Tên hợp đồng vẫn còn chữ "(OKX)" ở một số chỗ (tôi hiểu yêu cầu "bỏ OKX" là nhãn nguồn, chưa kiểm lại với bạn).
- Chiều cao vùng biểu đồ giá chỉ khoảng 59 px khi có 5 khung chỉ báo ở màn hình 1440x900 (T9 báo, chưa sửa).
- Các trang `/dev/*` vẫn có trong bản build.
- Chưa đo `next build` và kích thước bundle. Chưa đo tải nhiều người cùng xem.

**Việc vận hành (JD mục "Vận hành và Môi trường"), chưa làm:** Dockerfile cho web, mẫu Nginx reverse proxy, tài liệu SSL (cần tên miền), CI mở rộng (hiện chỉ chạy pytest). Bộ backend đo khoảng 350 MB RAM. Không đụng cổng 80, 443, 8090 trên Hetzner.

**Bảo mật và quyền riêng tư của kho mã:**
- Chưa đẩy lên GitHub, chưa deploy, không đụng Hetzner.
- 23 commit cũ dùng email thật. **Phải xử lý trước khi để repo công khai.**
- Cây làm việc còn nhiều file sửa dở không phải của tôi (nhiều test, ảnh e2e, vài file giao diện). Chưa commit.
- Khoá, mật khẩu chỉ qua biến môi trường. `.env` không đưa lên git.

## 12. Danh sách ảnh

| File | Nội dung |
|---|---|
| `01-dang-nhap.png`, `01b-dang-ky.png`, `01c-sau-dang-ky.png`, `01d-dang-nhap-dien-thoai.png` | Đăng nhập mới, đăng ký (điền xong, độ mạnh mật khẩu), sau đăng ký, điện thoại |
| `02-tong-quan.png` | Tổng quan khách |
| `03-thi-truong.png` | Thị trường, chỉ số sợ hãi và tham lam |
| `04-thi-truong-co-phieu.png`, `-chi-so`, `-hang-hoa`, `-ngoai-hoi` | Bốn tab nhóm tài sản |
| `05`, `06`, `07-giao-dich-xrp-*.png` | Thanh gợi ý, khung phân tích, đường kịch bản |
| `08-giao-dich-vang-lot.png` | Vàng, nhập bằng HĐ |
| `09-giao-dich-aapl-usd.png` | Cổ phiếu, nhập bằng USD |
| `10-giao-dich-dau.png` | Dầu |
| `11-giao-dich-chi-so-us500.png` | Chỉ số US500 |
| `11b-giao-dich-eurusd-mo-phong.png` | Ngoại hối EURUSD, nhãn "Mô phỏng", đơn vị lot |
| `12-phieu-lenh-btc-nhap-usd.png` | Phiếu lệnh BTC nhập 1.000 USD |
| `13-vi.png`, `13b-vi-live-0d.png`, `14-tai-khoan.png` | Ví demo, ví live 0 USD, tài khoản |
| `15-nhan-vien-quan-tri.png` | Khu nhân viên cũ (trang giữ chỗ, **đã thay**, giữ để so sánh) |
| `15a-nhan-vien-tong-quan.png` | Tổng quan nhân viên (quản lý) |
| `15b-nhan-vien-hang-doi.png`, `15c-nhan-vien-hang-doi-dien-thoai.png` | Hàng đợi nạp/rút, máy tính và điện thoại 390 px |
| `15d-nhan-vien-khach-hang.png`, `15e-nhan-vien-ho-so-khach.png`, `15f-nhan-vien-ho-so-khach-dien-thoai.png` | Danh sách khách, hồ sơ khách |
| `15g-nhan-vien-cay-ib.png`, `15h-nhan-vien-hoa-hong-ib.png` | Cây IB (quản lý), hoa hồng (IB đăng nhập) |
| `15i-nhan-vien-bao-cao-theo-ib.png` | Báo cáo nạp/rút theo IB |
| `16-dien-thoai-giao-dich.png` | Terminal trên điện thoại 390 px |

Ảnh e2e có sẵn của các gói khác nằm ở `web-v2/e2e-screenshots/` (bản vẽ, vị thế, thanh toán, phân tích).

## 13. Cách chạy lại

- Demo: project Docker `webv2plat`, cổng api 8100, gateway 8180. Web: `pnpm dev` trong `web-v2` (cổng 3100), đặt `NEXT_PUBLIC_API_MOCK=1` nếu muốn dữ liệu giả không cần backend.
- Nạp danh mục: `scripts/seed_demo.py`, rồi `scripts/seed_demo_broker.py`, rồi `scripts/seed_demo_positions.py` (vị thế demo, cần có giá). Lịch sử 30 ngày: sao lưu DB, dừng worker, chạy `scripts/seed_demo_history.py` một lần rồi bật lại worker. Nạp nến: `scripts/load_candles.py --symbols ... --group ...`.
- Làm mới mốc ECB: `scripts/fx_anchor.py` (cần mạng), rồi khởi động lại gateway.
- Chi tiết từng gói: `docs/reports/`. Quyết định kiến trúc: `docs/HE_THONG_TONG_QUAN.md`. Ma trận quyền: `docs/MA_TRAN_QUYEN.md`.

## 14. Đối chiếu đề xuất nguồn dữ liệu (ChatGPT) và kế hoạch đã chỉnh

### 14.1 Đề xuất "Binance hoặc Bybit + Lightweight Charts"

Hệ thống **đã làm đúng kiến trúc đó** nhưng với OKX: gateway lấy giá công khai (REST và WebSocket, không cần khoá), Lightweight Charts vẽ nến, chỉ báo tự tính trong mã của mình.

| Điểm trong đề xuất | Đối chiếu | Mức |
|---|---|---|
| Binance, Bybit, OKX đều có nến công khai không cần khoá | Đúng. Từ máy này gọi nến BTCUSDT khung 15 phút: Binance spot, Binance futures, Bybit đều trả 200 | Đã kiểm hôm nay |
| Lightweight Charts "tự tích hợp EMA, RSI, MACD..." | Tự mâu thuẫn: cùng văn bản lại nói thư viện không có chỉ báo dựng sẵn. Thực tế **không có**, đó là lý do dự án tự viết và tự đối chiếu 15 chỉ báo | Đã kiểm trong mã |
| Ưu tiên dữ liệu của sàn mà bot giao dịch | Hợp lý. Bot của bạn chạy trên OKX nên OKX giữ vai trò nguồn chính | Đồng ý |
| Chỉ có crypto | **Binance và Bybit không thay được** cổ phiếu, chỉ số, vàng dầu theo nhóm hiện có (đều là hợp đồng vĩnh cửu OKX) và không có ngoại hối. Phần này vẫn phải dùng OKX, kịch bản mô phỏng, và FX neo ECB | Đã kiểm qua danh mục |
| Dùng được ở Việt Nam, điều khoản hiển thị dữ liệu cho người khác | **Chưa kiểm**. Bạn từng gặp MEXC bị chặn; Binance và Bybit gọi được từ máy này nhưng chưa xét điều khoản dùng lại dữ liệu cho bên thứ ba | Chưa kiểm |

**Đo thực tế chênh lệch giá giữa các sàn** (`scripts/compare_exchanges.py`, 168 nến 1h gần nhất, giá đóng so với OKX perpetual USDT, Đã kiểm hôm nay):

| Coin | Binance futures: trung bình / lớn nhất | Bybit linear: trung bình / lớn nhất | Binance spot: trung bình / lớn nhất |
|---|---|---|---|
| BTC | +0,1 / 2,2 bps | -0,2 / 2,5 bps | +4,7 / 7,1 bps |
| ETH | +0,1 / 2,3 bps | -0,1 / 2,0 bps | +4,6 / 7,0 bps |
| SOL | +0,9 / 5,0 bps | +1,0 / 6,7 bps | +5,9 / 9,3 bps |
| XRP | +0,6 / 3,9 bps | +0,8 / 6,6 bps | +5,5 / 9,5 bps |
| DOGE | +1,4 / 6,5 bps | -0,8 / 6,1 bps | +5,6 / 12,6 bps |

1 bps = 0,01%. **Bạn nói đúng: giá mỗi sàn khác nhau.** Hợp đồng vĩnh cửu các sàn lệch nhau tới khoảng 0,05% đến 0,07% theo từng nến; spot lệch khoảng 0,05% so với perpetual (chênh cơ sở). Coin càng nhỏ càng lệch. Nghe nhỏ nhưng đủ để một lệnh chờ, SL hoặc TP khớp sớm hay muộn một nhịp và để nến chắp nối từ hai sàn có bước nhảy giả.

**Quy tắc đã áp dụng trong mã:** mỗi hợp đồng có đúng một nguồn giá (cột `price_source`), cả giá trực tiếp, nến lịch sử và khớp lệnh đều theo nguồn đó. Binance và Bybit được viết thành nguồn đọc (`BinanceSource`, `BybitSource` trong `services/collector/sources.py`, đọc theo tài liệu chính thức: Binance futures tối đa 1500 nến mỗi lần, spot 1000, có xử lý 429 và Retry-After; Bybit tối đa 1000, kết quả mới nhất trước nên đảo lại) nhưng **chỉ dùng để đối chiếu**, không trộn vào chuỗi nến OKX.

**Chỉnh kế hoạch theo đề xuất (đã sửa theo nhận xét của bạn):** Binance dự phòng **không tự động thay thế** giữa chừng, vì đổi nguồn là đổi giá. Nếu muốn dùng Binance thì tạo hợp đồng riêng gắn nguồn Binance (đồ thị, giá, khớp lệnh cùng một sàn). Việc đó để đợt 4, chưa làm.

### 14.2 Kế hoạch, xếp lại theo mức ưu tiên

Nguyên tắc xếp: việc nào chặn người xem (nhà tuyển dụng) thấy sản phẩm hoàn chỉnh lên trước, việc tăng độ đúng của số tiền lên trước việc thêm tính năng.

**Đợt 1: Hoàn chỉnh những gì khách nhìn thấy (ưu tiên cao nhất)**

| # | Việc | Ai làm | Cần gì từ bạn |
|---|---|---|---|
| 1 | Bật Google thật và thử vòng đăng nhập | Bạn tạo OAuth client, tôi thử | Đặt 3 biến vào `.env` |
| 2 | Bật VNPay sandbox và thử một giao dịch nạp (thẻ test) | Bạn đăng ký merchant sandbox, tôi thử | Đặt khoá vào `.env`, địa chỉ IPN công khai (cần cho phép tunnel) |
| 3 | ~~Giao diện khu nhân viên~~ **Đã làm 22/12** (mục 9b). Còn: thử với backend thật, trang Rủi ro và Kiểm toán (cần endpoint) | Tôi | Chốt ngưỡng bốn mắt 10.000 USD và phạm vi support |
| 4 | Sửa FX: ~~ẩn khối lượng giả~~ (đã làm 22/12), nối quy đổi lãi lỗ cho cặp non-USD rồi bật 6 cặp, xử lý khoảng trống cuối tuần để phân tích FX chạy | Tôi | Chốt ký quỹ FX 1:30 hay 1:100 |
| 5 | ~~Tự động nạp nến theo lịch~~ **Đã làm** (dịch vụ `candles`, mục 3). Còn lại: xử lý khoảng trống cuối tuần của FX trong engine | Tôi | Không |
| 6 | Thay `XAU-USD-26Z` sắp hết hạn 31/12, sửa nhãn `27M`, đổi tên vàng mô phỏng, đổi các nhãn tài chính còn lại | Tôi | Không |

**Đợt 2: Vận hành (mục "Vận hành và Môi trường" trong JD)**

| # | Việc |
|---|---|
| 7 | Dockerfile cho web, Nginx reverse proxy mẫu (cổng riêng, không đụng 80/443/8090 của Hetzner), tài liệu SSL, CI chạy thêm tsc, eslint, vitest, Playwright |
| 8 | `mem_limit` cho container, kiểm tải nhẹ, `next build` và kích thước bundle |
| 9 | Dọn lịch sử git trước khi công khai (email thật trong 23 commit cũ) |

**Đợt 3: Bot và phân tích (bạn đã đồng ý sửa bot)**

| # | Việc | Cách an toàn |
|---|---|---|
| 10 | ~~Bot `okx_scalper` ghi entry, SL, TP~~ | Hủy: bot đã gỡ khỏi repo và Hetzner ngày 22/12/2026 |
| 11 | Hiện câu gợi ý đã chọn trong khung chat, tự bật đường kịch bản | |

**Đợt 4: Mở rộng (làm sau khi đợt 1 và 2 xong)**

| # | Việc |
|---|---|
| 12 | Hợp đồng riêng gắn nguồn Binance (cùng một sàn cho giá, nến, khớp lệnh), không thay thế OKX giữa chừng (mục 14.1) |
| 13 | Xem lại nến (replay), bảng đăng ký chỉ báo, nhóm chỉ báo B (16) |
| 14 | Một người có cả demo và live trên cùng đăng nhập |
| 15 | Xác minh email, quên mật khẩu (cần dịch vụ gửi thư), hai bước |
| 16 | Phí theo phần trăm giá trị, funding, kiểm giờ giao dịch trong engine |

**Điều tôi đã bỏ khỏi kế hoạch cũ:** Replay Trading (giao dịch trên dữ liệu quá khứ), vì bạn đã loại; nguồn MEXC; TradingView làm nguồn giá hoặc sao chép giao diện (không được phép).
