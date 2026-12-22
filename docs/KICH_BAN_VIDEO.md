# Kịch bản quay video giới thiệu (YouTube)

Script tự quay: [`web-v2/demo/tour.mjs`](../web-v2/demo/tour.mjs). Sơ đồ luồng dữ liệu hiện giữa video: [`web-v2/demo/flow.html`](../web-v2/demo/flow.html). Video chỉ có hình, bạn thu giọng riêng (ví dụ giọng Adam) rồi để script tự ghép.

## Chuẩn bị
1. Stack demo (API, gateway, MySQL, Redis, dịch vụ nến) đang chạy và `web-v2` ở cổng 3100: `API_INTERNAL_URL=http://localhost:8100 NEXT_PUBLIC_GATEWAY_WS_URL=ws://localhost:8180/stream/ws pnpm dev`.
2. Tài khoản demo mặc định `client1@demo.test` và `manager@demo.test`; mật khẩu là mật khẩu seed (đặt `TOUR_PASSWORD` nếu khác).
3. Muốn hàng đợi nạp rút có dòng để duyệt, tạo sẵn vài yêu cầu chờ duyệt trong DB demo. Trống thì cảnh 11 chỉ hiện hàng đợi trống.
4. Đóng thông báo, cửa sổ khác. Đừng để lộ `.env`, token hay thông tin cá nhân trong khung hình.

## Cách quay
PowerShell cũ không có `&&`, gõ từng lệnh:
```
cd D:\victor\Finalbottrade\web-v2
$env:TOUR_CAPTIONS="0"
node demo/tour.mjs
```
- Không có thư mục giọng: ra `demo/out/tour-<giờ>.webm` (hình, khoảng 2 phút).
- Đã đặt giọng vào `web-v2/demo/voice/` (tên `00.mp3` ... `14.mp3`, đuôi `.wav`, `.m4a`, `.ogg` cũng được): script đo độ dài từng file, giữ mỗi cảnh đủ lâu cho giọng đọc xong, rồi ghép ra `tour-<giờ>-co-tieng.mp4`. Cần `ffmpeg` và `ffprobe` trong PATH.
- Tiếng lệch hình một chút thì chỉnh `TOUR_VOICE_OFFSET_MS` (mặc định 300). Chậm cả video: `TOUR_SPEED=1.5`.
- Chế độ dữ liệu giả: `MOCK=1 BASE=http://localhost:3101` (khi đó mọi số liệu là giả, đừng dùng để đăng).
- Thư mục `demo/out/` và `demo/voice/` nằm trong `.gitignore`.

## Lời dẫn theo cảnh (số cảnh trùng số file giọng)
Viết để đọc thành lời, câu ngắn, không đọc nguyên văn từng nhãn trên màn hình.

**00. Mở đầu** (trang đăng nhập)
"Chào mọi người. Đây là VieTrading, một nền tảng giao dịch phái sinh mà mình tự xây từ đầu. Nói trước cho rõ: tất cả là mô phỏng, tiền ảo, lệnh chỉ khớp trong hệ thống của mình, không phải sàn hay công ty môi giới thật. Còn giá thì mình đọc từ OKX, chỉ đọc thôi, không đặt lệnh gì lên đó. Mình đi một vòng cho mọi người xem."

**01. Đăng nhập**
"Đầu tiên là đăng nhập. Phía sau là token JWT, phiên lưu ở Redis, mật khẩu được băm chứ không lưu nguyên. Có cả trang đăng ký tài khoản. Còn đăng nhập bằng Google thì mình đã viết xong luồng, nhưng chỉ bật khi có khóa Google, nên hôm nay chưa bật."

**02. Tổng quan**
"Vào trong là trang tổng quan của tài khoản demo. Số dư ở đây không phải một con số lưu cho có. Nó được tính từ sổ cái bút toán kép: mỗi giao dịch ghi hai chiều và luôn cân bằng, mình có test để khẳng định điều đó."

**03. Thị trường**
"Sang trang Thị trường. Có hơn hai trăm hợp đồng: crypto, vàng, dầu, chỉ số, cổ phiếu. Phía trên là chỉ số Sợ hãi và Tham lam của cả thị trường crypto, lấy từ nguồn bên ngoài. Còn cột Tâm lý ở từng dòng là chỉ số RSI của riêng từng mã, 30 trở xuống là sợ hãi, 70 trở lên là tham lam. Hai cái này khác nhau, mình ghi chú rõ để không bị nhầm."

**04. Biểu đồ và khung thời gian**
"Mình mở thử XRP. Đây là biểu đồ nến. Mình đổi khung thời gian từ 5 phút sang 15 phút, rồi 1 giờ, rồi quay lại. Rê chuột lên là thấy giá mở, cao, thấp, đóng của từng nến. Nến này đến từ dữ liệu thật, mình sẽ nói nó đi từ đâu tới ở phần sau."

**05. Chỉ báo**
"Muốn thêm chỉ báo thì bấm nút Chỉ báo. Mình chọn RSI. Chỉ báo được tính ngay trên trình duyệt từ chính dữ liệu nến đang hiển thị. Mình chỉ đánh dấu một chỉ báo là đã kiểm chứng khi nó khớp với ít nhất hai nguồn độc lập, ví dụ thư viện tính toán khác, chứ không tự tin là đúng."

**06. Công cụ vẽ**
"Về công cụ vẽ, mình có đường xu hướng, đường ngang, Fibonacci hồi quy, vùng giá. Chọn công cụ, bấm hai điểm trên biểu đồ là xong. Vẽ nhầm thì hoàn tác. Hình vẽ được lưu theo từng người dùng và từng mã, mở lại vẫn còn."

**13. Kéo giãn và toàn màn hình biểu đồ** (quay xen giữa cảnh 6 và cảnh 7)
"Biểu đồ thấy nhỏ thì mình kéo cái thanh ở giữa xuống để nới rộng ra. Nhấp đúp vào thanh thì về lại như cũ. Muốn xem trọn màn hình thì bấm nút ở góc phải, bấm Esc để thoát. Cách chia này trình duyệt nhớ giùm, lần sau vào vẫn vậy."

**07. Luồng dữ liệu** (sơ đồ hiện trên màn hình, khoảng 15 giây)
"Giờ nói về dữ liệu đi đâu. Có ba luồng. Luồng một là nến lịch sử: một dịch vụ chạy nền gọi API công khai của OKX, mỗi khi một cây nến đóng xong thì lấy thêm, ghi vào MySQL, rồi API đọc ra cho biểu đồ. Luồng hai là giá trực tiếp: gateway viết bằng Go nối WebSocket với OKX, đẩy giá, sổ lệnh và lệnh khớp tới trình duyệt. Rớt kết nối thì web tự quay về hỏi API mỗi hai giây. Luồng ba là đặt lệnh: mỗi lệnh có mã Idempotency-Key nên bấm hai lần vẫn chỉ ra một lệnh, rồi ghi vào sổ cái bút toán kép. Một chi tiết quan trọng: giá các sàn lệch nhau vài phần vạn, nên mỗi hợp đồng mình chỉ lấy giá, nến và khớp lệnh từ đúng một nguồn."

**08. Phiếu lệnh**
"Đây là phiếu lệnh. Mình nhập số lượng, hệ thống tính ngay phí ước tính, giá cháy tài khoản, giá tối thiểu và tối đa cho phép. Bật chốt lời cắt lỗ thì có thêm đường lệnh nháp trên biểu đồ. Mình chưa bấm đặt, chỉ để mọi người thấy cách nó tính."

**14. Nhãn vị thế và đóng nhanh** (quay xen giữa cảnh 8 và cảnh 9)
"Giờ mình đặt thử một lệnh, vẫn là tiền ảo. Lệnh khớp thì trên biểu đồ hiện một đường ngang đúng giá vào. Nhãn trên đường ghi hướng Long hay Short, khối lượng, giá vào, và lãi lỗ chạy theo giá. Rê chuột vào nhãn thì hiện dấu X. Bấm vào thì hệ thống hỏi có chốt lệnh không, bấm Chốt là vị thế đóng và ghi bút toán vào sổ cái."

**09. Vàng thật**
"Vàng ở đây là hợp đồng vĩnh cửu XAU-USDT trên OKX. Giá và nến là dữ liệu thật đọc từ OKX, nhưng đây không phải giá vàng của CME hay LBMA, mình nói rõ để không ai hiểu nhầm. Vàng và dầu đặt theo số hợp đồng, còn crypto thì đặt theo đô la."

**10. Ví**
"Trang ví cho thấy số dư và lịch sử sổ cái. Tài khoản Live thì nạp tiền qua VNPay sandbox, tức là cổng thử nghiệm. Quy tắc mình đặt ra: chỉ thông báo IPN có chữ ký đúng mới được cộng tiền. Trang trả về của trình duyệt thì không bao giờ cộng, vì ai cũng giả được."

**11. Khu nhân viên**
"Giờ mình đăng xuất, vào bằng tài khoản quản lý. Quản lý thấy khách hàng và hàng đợi nạp rút. Có mấy quy tắc: không ai tự duyệt yêu cầu của chính mình, từ chối thì bắt buộc ghi lý do, và duyệt thì ghi bút toán kép trong cùng một giao dịch, không hoàn tác được. Còn đây là cây IB, tức mạng lưới môi giới giới thiệu. Hoa hồng chia theo từng cấp, và tổng không bao giờ vượt mức của IB gốc."

**12. Kết**
"Đó là toàn bộ nền tảng: Python FastAPI, MySQL, Redis, Go và Next.js. Mình nhắc lại lần nữa, đây là sản phẩm mô phỏng để trình bày kỹ thuật. Ai muốn xem mã nguồn thì cứ nhắn mình. Cảm ơn mọi người đã xem."

## Nói thật trong video
- Luôn nói đây là mô phỏng, tiền ảo. Không nói là sàn hay công ty môi giới.
- Giá là của OKX, không phải CME, ICE, LME hay NASDAQ. Cổ phiếu, chỉ số, vàng, dầu là hợp đồng vĩnh cửu của OKX.
- Không nói số liệu hiệu quả giao dịch hay lợi nhuận: không có kết quả giao dịch thật để nói.
- Chưa có ngoại hối thật trong video: cặp ngoại hối hiện vẫn là giá mô phỏng, nên chưa đưa vào (đang chuyển sang nguồn thật).

## Chưa kiểm
- Phiên bản kịch bản này chưa chạy thử vì Docker đang treo. Các thao tác mới (đổi khung, thêm RSI, vẽ, nhập phiếu lệnh) là suy ra từ mã nguồn; bước nào hỏng thì script ghi dòng "bỏ qua" rồi đi tiếp.
- Độ dài lời dẫn chưa đo với giọng đọc thật.
