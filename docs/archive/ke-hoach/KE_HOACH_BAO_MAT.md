# Kế hoạch bảo mật toàn diện

Cập nhật 21/12/2026. Triển khai dần theo các mốc trong docs/PLAN_NEN_TANG.md. Nguyên tắc: không chỉ nói "có bảo mật" mà phải có bằng chứng (test tấn công, quét tự động, bảng kiểm) và ghi rõ giới hạn.

Ký hiệu trạng thái: DONE (đã có và đã kiểm), CODE (có code, chưa kiểm đủ), TODO (chưa làm), CHƯA KIỂM (chưa rõ hiện trạng, cần kiểm trước).

## 1. Mô hình mối đe doạ (tài sản và kẻ tấn công)

| Tài sản | Mối đe doạ chính |
|---|---|
| Số dư, sổ cái, lệnh | Sửa trái phép, ghi hai lần, đua điều kiện, duyệt tự thân |
| Dữ liệu khách hàng (CRM) | Đọc vượt phạm vi (khách A đọc B, IB đọc ngoài cây) |
| Phiên đăng nhập, token | Đánh cắp, phát lại, dùng lại sau khi thu hồi |
| Khoá API (sau này) | Lộ bí mật, phát lại yêu cầu, vượt quyền |
| Bí mật hệ thống (JWT key, DB, Telegram) | Lộ qua git, nhật ký, ảnh Docker |
| Nguồn giá và tin tức | Dữ liệu giả, dữ liệu cũ dẫn tới khớp sai giá |
| Dịch vụ | Dò mật khẩu, DoS, spam đăng ký tài khoản demo |
| Nội bộ | Nhân viên lạm quyền, xoá dấu vết |

## 2. Danh mục kiểm soát theo lớp

### 2.1 Xác thực và phiên
| Kiểm soát | Trạng thái | Ghi chú |
|---|---|---|
| Mật khẩu băm Argon2id | DONE | gói B, có test |
| JWT HS256 ngắn hạn (15 phút, có jti) | DONE | |
| Refresh token xoay vòng, lưu Redis, phát hiện dùng lại (refresh_reuse_detected) | DONE | |
| Thu hồi token (deny:jti), phiên theo họ (fam:sid) | DONE | Mất Redis thì mọi người bị đăng xuất: ghi nhận là hành vi, không phải lỗi |
| Khoá tài khoản sau nhiều lần sai (account_locked), giới hạn tốc độ đăng nhập | DONE | gói B |
| Thu hồi token ở gateway Go | TODO | Gateway chỉ kiểm chữ ký và hạn, chưa kiểm deny:jti |
| Xác thực hai bước TOTP, mã khôi phục | TODO | bắt buộc cho admin, manager |
| Chính sách mật khẩu, đổi mật khẩu thu hồi mọi phiên | CHƯA KIỂM | |
| Quản lý thiết bị và nhật ký đăng nhập cho khách | TODO | |
| Nơi lưu token ở web (cookie httpOnly, SameSite) và chống CSRF | CHƯA KIỂM | kiểm web/src/lib/api trước khi quyết |
| Xoay khoá ký JWT (kid, hai khoá song song) | TODO | |

### 2.2 Phân quyền và phạm vi dữ liệu
| Kiểm soát | Trạng thái |
|---|---|
| RBAC theo vai trò, phạm vi IB qua ib_closure | DONE ở core, CODE ở CRM và giao dịch |
| Test tấn công: client đọc client khác, IB đọc ngoài cây, leo thang vai trò, sửa id trong URL (IDOR) trên mọi route CRM và giao dịch | TODO |
| Không tự duyệt yêu cầu của chính mình, bốn mắt cho khoản lớn | CODE (không tự duyệt) / TODO (bốn mắt) |
| Tách quyền tạo tài khoản demo và tài khoản thật | TODO |
| Danh sách trắng trường được sửa (chống mass assignment) | CHƯA KIỂM |

### 2.3 Toàn vẹn tiền và nghiệp vụ
| Kiểm soát | Trạng thái |
|---|---|
| Sổ kép, số dư tính từ sổ, không lưu tay | DONE |
| Decimal, cấm float, kiểm tràn | DONE |
| Idempotency-Key trên mọi ghi tiền và lệnh, ràng buộc UNIQUE ở DB | DONE ở core, CODE ở CRM và giao dịch |
| Khoá hàng (SELECT ... FOR UPDATE), duyệt song song chỉ ghi một lần | CODE, cần kiểm |
| Không để số dư client_cash âm | CODE |
| Đối soát tự động (v_unbalanced_transactions rỗng, số dư khớp tổng bút toán) | CODE, cần trang và job |
| Giá cũ (stale) thì từ chối lệnh thị trường | CODE |
| Giới hạn lệnh: kích thước, tần suất, số vị thế mở | TODO |

### 2.4 Nhật ký và kiểm toán
| Kiểm soát | Trạng thái |
|---|---|
| audit_log chỉ thêm (trigger chặn sửa và xoá) | DONE |
| Ghi đủ: ai, làm gì, trước và sau, IP, mã truy vết | CHƯA KIỂM mức đầy đủ |
| API đọc audit log và màn hình cho quản lý | TODO |
| Chuỗi băm chống sửa nhật ký (tuỳ chọn) | TODO |

### 2.5 API, mạng và gateway
| Kiểm soát | Trạng thái |
|---|---|
| Lỗi chuẩn Problem RFC 7807, không lộ chi tiết nội bộ | DONE |
| Kiểm đầu vào ở biên (pydantic), giới hạn kích thước body | CODE, kiểm lại |
| Giới hạn tốc độ theo người dùng, IP, khoá API | DONE (người dùng) / TODO (khoá API) |
| CORS chặt, chỉ đúng nguồn gốc | CHƯA KIỂM |
| Tiêu đề bảo mật: CSP, HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy | TODO (Nginx và Next.js) |
| WebSocket: kiểm Origin, xác thực khi kết nối, giới hạn số kết nối và kích thước tin, chống chậm tiêu thụ | CODE, cần kiểm Origin |
| Khoá API: băm, bí mật hiện một lần, quyền read và trade, ký HMAC, dấu thời gian, nonce, danh sách IP, không có quyền rút tiền | TODO |
| TLS ở Nginx, tắt giao thức cũ, chuyển hướng http sang https | TODO |

### 2.6 Dữ liệu và hạ tầng
| Kiểm soát | Trạng thái |
|---|---|
| Bí mật chỉ qua biến môi trường, .env.example giả, không có trong git | CODE, cần quét tự động |
| Quét bí mật trong git và lịch sử (gitleaks hoặc tương đương) ở CI | TODO |
| Quét phụ thuộc có lỗ hổng (pip-audit, npm audit, govulncheck) ở CI | TODO |
| Quét ảnh Docker, chạy tiến trình không root, hệ tệp chỉ đọc nếu được | TODO |
| MySQL: tài khoản ứng dụng quyền tối thiểu, tách tài khoản migration, không mở cổng ra ngoài | TODO |
| Redis: đặt mật khẩu, không mở cổng ra ngoài | TODO |
| Sao lưu MySQL định kỳ, thử khôi phục thật | TODO |
| Mã hoá dữ liệu nhạy cảm (số giấy tờ KYC) ở mức cột | TODO nếu lưu |
| Mạng Docker nội bộ, chỉ Nginx lộ cổng | TODO |
| Hardening máy chủ: SSH khoá, tường lửa, fail2ban, cập nhật tự động | TODO (đụng Hetzner: hỏi người dùng trước) |

### 2.7 Chuỗi cung ứng và quy trình
| Kiểm soát | Trạng thái |
|---|---|
| Khoá phiên bản phụ thuộc (lockfile), cập nhật có kiểm soát | CHƯA KIỂM |
| CI chạy test, quét bí mật, quét phụ thuộc trước khi gộp | TODO |
| Bảo vệ nhánh chính, yêu cầu CI xanh | TODO |
| Kế hoạch ứng phó sự cố ngắn (lộ khoá thì làm gì) | TODO |

### 2.8 Riêng tư và pháp lý (dự án mô phỏng)
- Dữ liệu cá nhân trong demo là dữ liệu giả. Không thu thập dữ liệu thật của người khác.
- Dán nhãn "mô phỏng, không phải lời khuyên đầu tư" trên giao diện.
- Giá lấy từ OKX/MEXC và giá giả lập: ghi rõ, không ghi là CME, ICE, LME.
- Không đưa email, tên người dùng hay bí mật vào dịch vụ bên ngoài.

## 3. Các giai đoạn triển khai

| Giai đoạn | Gắn với mốc | Việc | Nghiệm thu |
|---|---|---|---|
| B0 Nền (làm cùng luồng chính) | Mốc 1 | Sửa test idempotency; test tấn công phân quyền (IDOR, leo quyền) cho CRM và giao dịch; đua điều kiện duyệt song song; .env.example, quét bí mật trong git; kiểm cách web lưu token | Bộ test tấn công pass; quét bí mật sạch |
| B1 Phiên và bí mật | Mốc 2 | Thu hồi token ở gateway; TOTP cho admin và manager; đổi mật khẩu thu hồi phiên; xoay khoá JWT; trang thiết bị và nhật ký đăng nhập | Token bị thu hồi thì WebSocket và API cùng từ chối |
| B2 Kiểm toán và kiểm soát nội bộ | Mốc 2 | API và màn hình audit log; bốn mắt cho khoản lớn; trang đối soát; giới hạn lệnh | Truy được một chuỗi sự kiện từ đầu đến cuối |
| B3 Biên và truyền tải | Mốc 3 và 6 | Nginx TLS, tiêu đề bảo mật, CORS chặt, kiểm Origin WebSocket, giới hạn kết nối; Docker không root, mạng nội bộ | Quét tiêu đề bảo mật đạt; chỉ cổng Nginx mở |
| B4 Khoá API và demo | Mốc 5 | Khoá API ký HMAC, chống phát lại, giới hạn theo khoá; tài khoản demo và chống lạm dụng | Test tấn công khoá API (chữ ký sai, phát lại, thiếu quyền, thu hồi) |
| B5 Chuỗi cung ứng và sao lưu | Mốc 6 | CI quét phụ thuộc, ảnh Docker, bí mật; sao lưu và khôi phục thử; kế hoạch ứng phó sự cố | CI xanh có quét; khôi phục thử thành công |
| B6 Rà soát cuối | Mốc 6 | Bảng kiểm OWASP ASVS (mức rút gọn) đối chiếu từng mục với code; mục "Giới hạn bảo mật đã biết" trong README | Bảng kiểm có bằng chứng từng dòng |

## 4. Cách kiểm chứng (không tự khen)

- Test tấn công tự động nằm trong tests/ (tên bắt đầu bằng test_security_), chạy ở CI.
- Mỗi kiểm soát có một dòng bằng chứng: tên test hoặc lệnh quét.
- Người nghiệm thu (tôi) tự viết thêm các test tấn công, không chỉ chạy test của agent.
- Cái nào chưa làm thì ghi TODO trong README, không giấu.

## 5. Việc không làm (và lý do)

- Không dùng tiền thật, không kết nối môi giới thật.
- Không tự rà quét hay tấn công hệ thống của bên khác. Chỉ thử trên hệ thống của chính dự án chạy cục bộ.
- Không tự ý đổi cấu hình Hetzner. Hardening máy chủ chỉ làm khi người dùng đồng ý.
