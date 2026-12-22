# Hướng dẫn bàn giao: đọc nốt thư viện tài liệu giao dịch (dành cho Antigravity)

Tài liệu này là ngữ cảnh chung. Antigravity làm phần đọc nặng và viết ghi chú. Claude chỉ kiểm tra kết quả theo mục 8. Cập nhật ngày 22/11/2026.

## 1. Mục tiêu
Đọc toàn bộ thư viện tài liệu đầu tư của chủ dự án, kể cả hình, rồi ghi thành ghi chú kiến thức có độ phủ trung thực. Chủ dự án muốn đọc kỹ, không lướt, không giới hạn thời gian. Mục đích cuối: tìm các luật giao dịch có thể kiểm chứng bằng backtest để cải thiện bot cảnh báo OKX. Không cần ghi lại phần không dùng được, nhưng phải ghi rõ đã đọc và bỏ.

## 2. Bối cảnh dự án
- Bot cảnh báo tín hiệu nằm ở thư mục okx_scalper trong d:\victor\Finalbottrade. Chạy trong Docker, tên container okx-scalper, trang xem ở http://127.0.0.1:8090. Chỉ báo tín hiệu và gửi Telegram, không đặt lệnh.
- Cấu hình đang chạy: khung 1h, 8 coin (BTC, ETH, SOL, LINK, HYPE, NEAR, ZEC, WLD), vào lệnh khi EMA 9 cắt EMA 20 cộng vùng cản và S/R Flip, TP cố định 5%, trần SL 5%.
- Quyết định của chủ dự án, phải tôn trọng:
  - Chỉ đánh ở giai đoạn biến động mạnh đúng chiều, coi 2023 đến 2024 là giai đoạn xấu đã qua.
  - Không gắn công tắc chế độ thị trường vào bot. Cứ để bot chạy.
  - Luôn trả lời và viết ghi chú bằng tiếng Việt.
- Kết quả backtest đã đính chính (xem mục "Đính chính" trong docs/knowledge/00-index.md): trên lịch sử đầy đủ 5 coin mọi cấu hình đều âm, chỉ dương từ 2025. Không dùng các con số +65% hay +93% cũ.

## 3. Tài nguyên
| Thứ | Vị trí |
|---|---|
| Thư viện PDF và video | F:\victor\đầu tư\Tài liệu đầu tư tài chính |
| Bản chép lời video (Whisper small) | F:\victor\đầu tư\transcripts |
| Bản chép lời video (Whisper medium, tốt hơn) | F:\victor\đầu tư\transcripts_medium |
| Ghi chú kiến thức | d:\victor\Finalbottrade\docs\knowledge |
| Script nghiên cứu và trích chữ | d:\victor\Finalbottrade\docs\knowledge\tools |
| Dữ liệu giá 1h OKX | d:\victor\Finalbottrade\user_data\data\okx\futures |

- Trích chữ PDF: chạy tools\extract_pdf_text.py, nó in ra những file là ảnh quét (ít chữ). Ảnh quét phải OCR hoặc render trang ra PNG rồi xem bằng mắt.
- Whisper: máy có RTX 3060, cần thêm thư viện nvidia-cublas-cu12 và nvidia-cudnn-cu12, script tools\transcribe_medium.py đã xử lý.
- Video là lớp học Zoom, giảng viên vẽ tay lên biểu đồ, nên phải lấy khung hình (PyAV) và xem hình cùng cột chat bên phải. Chỉ đọc bản chép lời là không đủ.

## 4. Hiện trạng ghi chú (docs/knowledge)
| File | Nội dung | Độ phủ thật |
|---|---|---|
| 00-index | mục lục, độ tin cậy, đính chính backtest | xong |
| 01 | RSI Hayden | đọc kỹ chương 1 đến 7, trang 85 đến 99 và phụ lục chỉ lướt |
| 02 | Medio, DAVINCI | Medio dùng bản Whisper small, chưa đối chiếu bản medium |
| 03 | Bollinger, P2, volume, cung cầu, slide Anh Long | xong phần đã giao, volume xem thêm 10 |
| 04 | rủi ro, tâm lý | xong, ngắn |
| 05 | playbook theo điều kiện thị trường | tổng hợp chính, cập nhật khi có kết quả mới |
| 06 | khoá 800 đô tổng quan | đã sửa định nghĩa C7 |
| 07 | Đạo Trading kỹ thuật, Bencino, Elliott, danh mục nến | danh mục nến mới xem 4 trên 6 ảnh ghép |
| 08 | Kinh thánh Candlestick | đọc kỹ chương chiến lược |
| 09 | Brandt, Selden chương 1, vĩ mô | Brandt kỹ chương 2, 5, 13 |
| 10 | Ultimate Price Action Guide và Volume book | xong |
| 11 | khoá 800 đô video 19 | xong, 63 khung hình |
| 12 | khoá 800 đô video 10 và 7 | xong, 97 khung hình. C7 căn bản là ba nến cùng màu thân nhỏ dần |
| 13 | DAVINCI, Coin98, Bollinger | xong, 33 khung hình. Chỉ có hai video DAVINCI |
| 14 | Đạo Trading phần còn lại, Selden, Elliott bài 1 | CHƯA XONG |
| 15 | PDF ảnh quét kinh tế | CHƯA XONG, mới là bản nháp 3.5 KB |
| 16 | sách chữ kinh tế đầu tư | CHƯA XONG, chọn lọc |

## 5. Việc còn lại, theo thứ tự ưu tiên
Ưu tiên theo mức liên quan đến bot. Mỗi việc ghi vào file nêu trong ngoặc.

**A. Đạo Trading 2020, đọc nốt (hoàn thiện file 14).**
- Trang chưa đọc: 27-36, 71-92, 97-121, 124-125, 128-163, 269-271, 294-297, 332-364. Đọc nửa sau của các trang 93-96, 122-123, 126-127, 272-293.
- Render ảnh các trang từ 210 trở đi chứa đồ thị mẫu Hostetter và đọc bằng hình.
- Mở lại "Sóng Elliott.pdf" bản chữ (62 trang) để đối chiếu và lấy quy tắc đếm sóng còn thiếu.
- Phần Phật học vẫn đọc, rồi tóm tắt chỉ ý thành quy tắc hành vi. Ghi rõ trang nào không có gì dùng được.

**B. Năm PDF ảnh quét (file 15).** Có OCR thì dùng, và vẫn xem hình các trang quan trọng. Ghi độ phủ theo trang.
| File | Trang |
|---|---|
| 5 BI MAT DT BDS.pdf | 57 |
| Chiến lược Tài Chính Cá Nhân.pdf | 138 |
| Các nền kinh tế vận hành.pdf (Dalio) | 305 |
| Chiến_Tranh_Tiền_Tệ_Phần_III.pdf | 616 |
| PAYBACKTIME.pdf | 281 |

**C. Sách chữ (mỗi cuốn một file 16a đến 16f, đọc trọn, mỗi khối khoảng 20 trang ghi một lần).** Độ phủ hiện tại lấy từ file 16.
| File | Trang | Đã đọc |
|---|---|---|
| Ngay cả Buffet cũng ko hoàn hảo.pdf | 272 | khoảng 45 |
| Nền kt tăng trưởng và sụp đổ ntn.pdf (Schiff) | 184 | khoảng 70 |
| Triệu Phú Trẻ HQ.pdf (chữ trích bị lỗi mã hóa, cần xem hình hoặc OCR) | 176 | khoảng 40 |
| Linh hồn của tiền tệ.pdf (sách tâm linh, ưu tiên thấp) | 208 | khoảng 20 |
| Những âm mưu từ đảo Jekyll.pdf (tiếng Anh, về Fed) | 611 | khoảng 55 |
| LỜI THÚ TỘI CỦA MỘT SÁT THỦ KINH TẾ.pdf | 1067 | khoảng 30 |

**D. Hai ebook DAVINCI chưa đọc (file 13b).** "Hoàn Thiện Giao Dịch PA.pdf" (5.5 MB, trong DAVINCI\EBOOK) và file docx "Những câu nói nổi tiếng của các huyền thoại tài chính". Đây là tài liệu liên quan trực tiếp đến price action, nên cân nhắc làm sớm.

**E. Kiểm tra lại các ghi chú đọc vội (cập nhật vào chính file đó).**
- 02: đối chiếu bốn video Medio (8.2, 8.3, 8.10, 13.3) bằng Whisper medium thay cho small.
- 01: đọc kỹ trang 85 đến 99 và phụ lục của RSI toàn tập.
- 07: xem hai ảnh ghép còn lại của danh mục nến (trang 7 đến 11 của PDF).
- 06 và 12: còn chưa hiểu C4, C5, C6, nguyên tắc 4 và cách tính cản C1 của khoá 800 đô.

## 6. Quy tắc làm việc
- Chỉ ghi file ghi chú trong docs/knowledge. Không sửa code bot, Dockerfile, docker-compose, cấu hình, dữ liệu trong user_data.
- Đọc theo khối khoảng 20 trang hoặc 10 phút video, ghi file sau mỗi khối để không mất tiến độ.
- Mỗi file có bảng độ phủ theo số trang hoặc theo phút, trung thực. Không viết "đã đọc" cho phần chỉ lướt.
- Không bịa. Chỗ không hiểu, hoặc bản chép lời có thể sai, ghi "chưa hiểu" và mức chắc chắn thấp, trung bình, cao.
- Trích số trang cho mọi ý quan trọng và mọi con số.
- Ghi mâu thuẫn với các ghi chú đã có. Thống kê không có nguồn thì đánh dấu không dùng làm căn cứ.
- Mỗi file có mục "luật có thể kiểm chứng bằng backtest" kèm điều kiện vào lệnh, SL, TP, khung thời gian, và cần dữ liệu gì.
- Văn phong tiếng Việt, câu ngắn, không dùng gạch ngang dài, không dùng mũi tên, không giải thích trong ngoặc đơn dài, dùng bảng cho số liệu.
- Không gửi nội dung tài liệu hay dữ liệu ra dịch vụ bên ngoài. Tài liệu là của chủ dự án, chỉ để trên máy.

## 7. Báo cáo sau mỗi file
Cuối mỗi file ghi bảng gồm: nguồn, trang hoặc phút đã đọc kỹ, đã lướt, chưa đọc, độ tin cậy, mức liên quan đến bot, và 3 phát hiện chính.

## 8. Claude kiểm tra như thế nào
Claude sẽ làm các bước sau trên mỗi file mới:
1. Đối chiếu bảng độ phủ với nguồn: số trang hợp lệ, không có khoảng trống.
2. Chọn ngẫu nhiên 5 ý trong file, mở đúng trang nguồn hoặc khung hình để so sánh.
3. Tìm câu nào không có số trang hoặc mốc phút.
4. Kiểm tra mâu thuẫn với 00-index và 05-playbook đã được ghi.
5. Chọn các luật backtest được và chạy thử bằng script trong tools, rồi báo kết quả kèm giai đoạn.
Nếu độ phủ ghi không khớp, file bị trả lại để đọc nốt.

## 9. Việc Claude sẽ làm sau khi có ghi chú
Gộp ghi chú mới vào 00-index và 05-playbook. Backtest các luật ứng viên đã nêu: T1 đến T10 trong file 14, thoát lệnh theo trạng thái thị trường, giới hạn thời gian giữ lệnh 4 đến 5 nến, pin bar tại vùng 4H, fakey inside bar. Mọi backtest dùng lịch sử đầy đủ chia theo giai đoạn 2021-22, 2023-24 và từ 2025, phí 0.05% mỗi chiều.

## 10. Bổ sung cho Antigravity
- Không tin OCR hay bản chép lời một cách mù quáng. Chữ tiếng Việt từ OCR và Whisper hay sai dấu và sai thuật ngữ. Với mọi ý quan trọng, xem lại trang hoặc khung hình gốc rồi mới ghi.
- Một số PDF bị lỗi mã hóa tiếng Việt khi trích chữ (Triệu Phú Trẻ, Risk Reward, các file có tên bị vỡ dấu). Gặp chữ vỡ thì render trang ra PNG và đọc bằng hình.
- Đọc theo khối nhỏ và ghi file ngay. Nếu bị dừng do giới hạn hay lỗi, trước khi dừng ghi vào docs/knowledge/TIEN_DO.md dòng: file đang làm, trang hoặc phút đã xong, trang hoặc phút kế tiếp. Lần sau đọc TIEN_DO.md trước khi làm.
- Mở file ghi chú bằng mã hóa UTF-8. Trên Windows đặt PYTHONIOENCODING=utf-8 khi chạy Python in tiếng Việt.
- Không xoá, không đổi tên, không ghi đè ghi chú 00 đến 13 nếu chưa được yêu cầu. Chỉ sửa đúng file được giao. Nếu phát hiện ghi chú cũ sai, ghi vào cuối file TIEN_DO.md mục "Phát hiện sai ở ghi chú cũ" kèm số trang chứng minh, để Claude xem xét.
- Không chạy docker, không sửa bot, không git commit, không chạy backtest nặng. Việc đó của Claude.
- Làm từng nhóm một, xong nhóm nào báo ngay. Thứ tự: A (Đạo Trading), D (hai ebook DAVINCI), E (kiểm tra lại ghi chú đọc vội), C (sách chữ), B (PDF ảnh quét). Nhóm B và C ít liên quan đến bot nhất.
- Khi ghi luật giao dịch, luôn nói rõ: khung thời gian, điều kiện vào, SL, TP, loại thị trường, và nguồn viết cho thị trường nào (ngoại hối, vàng, cổ phiếu hay crypto).
- Nếu một ý có số liệu thống kê, ghi nguồn gốc con số. Không có nguồn thì đánh dấu "không có nguồn kiểm chứng".

## 11. Đoạn lệnh dán cho Antigravity
Đọc file d:\victor\Finalbottrade\docs\HUONG_DAN_BAN_GIAO_ANTIGRAVITY_DOC_TAI_LIEU.md rồi làm đúng theo đó. Bắt đầu bằng đọc d:\victor\Finalbottrade\docs\knowledge\00-index.md và 17-chat-loc-co-che-cot-loi.md để biết đã có gì. Làm nhóm A trước (Đạo Trading), ghi vào 14-dao-trading-phan-con-lai-selden.md, ghi tiến độ vào docs\knowledge\TIEN_DO.md sau mỗi khối. Báo lại khi xong từng nhóm. Không sửa code bot.
