# Hướng dẫn điền biến môi trường (env) còn thiếu

Cập nhật 22/12/2026. Mọi khóa thật chỉ đặt ở hai nơi bên dưới. Không dán khóa vào chat, không đưa vào git.

| Nơi | Dùng cho | Cách sửa |
|---|---|---|
| Server Hetzner, file `/opt/vietrading/.env` (quyền 600) | API, worker, gateway, MySQL | `ssh root@178.105.5.230`, sửa file, rồi chạy lệnh áp dụng ở mục 5 |
| Vercel, project `vietrading` | Web (Next.js) | Dashboard Vercel, Settings, Environment Variables, hoặc `vercel env add TÊN production` trong thư mục `web-v2` |

## 1. Đang có đủ (không cần làm gì)

Server: `MYSQL_*`, `JWT_SECRET`, `SEED_PASSWORD`, `DEMO_DOMAIN`, các cổng. Vercel: `API_INTERNAL_URL`, `NEXT_PUBLIC_GATEWAY_WS_URL`.

## 2. Còn thiếu: nạp tiền qua VNPay (sandbox)

Chưa điền thì mục nạp tiền trả lỗi 503 `payments_disabled`, các phần khác vẫn chạy.

1. Đăng ký tài khoản merchant sandbox tại trang đăng ký sandbox của VNPay. VNPay gửi email chứa **Terminal ID (TMN Code)** và **Secret Key (Hash Secret)**.
2. Trong cổng quản trị sandbox, khai **IPN URL**: `https://178-105-5-230.sslip.io/v1/payments/vnpay/ipn`. VNPay gọi địa chỉ này từ máy chủ của họ, nên phải là địa chỉ công khai của API (không phải địa chỉ Vercel).
3. Thêm vào `/opt/vietrading/.env`:

| Biến | Giá trị | Ghi chú |
|---|---|---|
| `VNPAY_ENV` | `sandbox` | Giữ `sandbox`. Không đặt `production` |
| `VNPAY_TMN_CODE` | mã trong email VNPay | |
| `VNPAY_HASH_SECRET` | secret trong email VNPay | Bí mật, chỉ để trong `.env` |
| `VNPAY_RETURN_URL` | `https://vietrading.vercel.app/wallet/payment-result` | Trang trình duyệt được đưa về, chỉ hiển thị, không cộng tiền |
| `PAYMENT_VND_PER_USD` | ví dụ `25000` | Tỷ giá cố định cho mô phỏng |
| `PAYMENT_MIN_VND` | ví dụ `10000` | Mức nạp tối thiểu |
| `PAYMENT_MAX_VND` | ví dụ `50000000` | Mức nạp tối đa |

Để trống `VNPAY_PAY_URL` (sandbox tự dùng cổng sandbox). Để trống `PAYMENTS_ALLOW_PRODUCTION`. Đây là tiền mô phỏng, không nhận tiền thật.

Chưa kiểm: chưa chạy thử với sandbox VNPay thật (cần khóa của bạn). Có thể có sai khác về mã hóa URL khi ký, xem `services/api/payments/README.md` mục "Chưa kiểm được".

## 3. Còn thiếu: đăng nhập bằng Google

Chưa điền thì nút Google bị ẩn, đăng nhập bằng email vẫn chạy.

1. Vào Google Cloud Console, tạo project, mục APIs & Services, OAuth consent screen (loại External, thêm email của bạn làm test user), rồi Credentials, Create OAuth client ID, loại **Web application**.
2. Authorized redirect URI, điền đúng từng ký tự: `https://vietrading.vercel.app/api/session/google/callback`
3. Thêm vào `/opt/vietrading/.env`:

| Biến | Giá trị |
|---|---|
| `GOOGLE_CLIENT_ID` | Client ID Google cấp |
| `GOOGLE_CLIENT_SECRET` | Client secret Google cấp |
| `GOOGLE_REDIRECT_URI` | `https://vietrading.vercel.app/api/session/google/callback` |

Lưu ý: khách đăng ký bằng Google hiện chưa nhập được mã giới thiệu (chỉ đăng ký bằng email mới có ô mã).

## 4. Chưa có trong code, sẽ cần khi làm xong (giai đoạn bảo mật tài khoản)

Chưa làm nên chưa điền được. Khi tôi làm xong quên mật khẩu và xác minh email, bạn cần một dịch vụ gửi email (SMTP) và đặt: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`. Gợi ý: tài khoản SMTP của nhà cung cấp email bạn đang dùng, hoặc dịch vụ gửi thư miễn phí gói nhỏ. Tôi sẽ báo lại danh sách chính xác lúc đó.

## 5. Tùy chọn

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| Ngưỡng duyệt hai người nay chỉnh ở trang Phí và quy định (/staff/policy), không còn là biến env. | `10000` | Ngưỡng nạp/rút mà vai trò risk không được duyệt (cần manager hoặc admin). **Giá trị tạm, bạn chưa chốt.** Không liên quan số dư demo 10.000 USD |
| `TICK_MAX_AGE_MS` | `10000` | Tuổi tối đa của giá để khớp lệnh |

## 6. Áp dụng sau khi sửa `.env` trên server

```
ssh root@178.105.5.230
cd /opt/vietrading
docker compose -p vietrading -f docker-compose.platform.yml --env-file .env up -d api worker
curl -s https://178-105-5-230.sslip.io/v1/auth/providers
```

Kết quả `google: true` nghĩa là Google đã bật. Kiểm VNPay bằng cách tạo đơn nạp trong ví, nếu vẫn 503 thì còn thiếu biến ở mục 2.

Với Vercel: đổi biến xong phải deploy lại (`vercel deploy --prod --yes` trong `web-v2`) thì mới có hiệu lực.

## 7. Kiểm tra nhanh không để lộ khóa

Chỉ xem tên biến đã có giá trị hay chưa: `sed 's/=.*//' /opt/vietrading/.env`. Không dùng `cat .env` khi chia sẻ màn hình.
