# API nền (services/api/core)

FastAPI + SQLAlchemy 2 (PyMySQL) + Redis. Hợp đồng: `contracts/openapi.yaml`, lược đồ: `contracts/schema.sql`.

## Chạy

```
pip install -r services/api/requirements.txt
export DATABASE_URL=mysql+pymysql://user:pass@host:3306/db
export REDIS_URL=redis://host:6379/0
export JWT_SECRET=<chuỗi ngẫu nhiên từ 32 ký tự>      # bắt buộc, không có mặc định
PYTHONPATH=. uvicorn --factory services.api.core:create_app --port 8000
```

Tuỳ chọn (số nguyên, tên viết hoa): `ACCESS_TTL`, `REFRESH_TTL`, `LOGIN_MAX_FAILS`, `LOGIN_FAIL_WINDOW`, `LOCK_SECONDS`, `RL_LOGIN_IP`, `RL_LOGIN_EMAIL`, `RL_WINDOW`, `IDEM_TTL`.
Sau Nginx thêm `--proxy-headers --forwarded-allow-ips=<ip nginx>` để lấy đúng IP khách.

Test (cần Docker, tự dựng MySQL 8.4 và Redis, tự dọn): `python -m pytest tests/test_api_core_*.py`

## Chạy cả nền tảng bằng Docker (một lệnh) và nối giá thật OKX
Cần Docker. Tạo file env NGOÀI repo (bí mật sinh ngẫu nhiên, không commit), rồi:
```
docker compose -p vietrading -f docker-compose.platform.yml --env-file <file.env> up -d --build mysql redis migrate seed api worker gateway
```
`<file.env>` cần: `MYSQL_ROOT_PASSWORD`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, `JWT_SECRET` (>= 32 ký tự), tuỳ chọn `SEED_PASSWORD`, `DEMO_DOMAIN`. Thứ tự: migrate (schema + db/migrations) -> seed (người dùng demo, danh mục, nến) -> api (cổng 8000), worker, gateway (cổng 8080, kịch bản vàng mô phỏng). API chạm OKX công khai cho giá thật (không cần khoá). Tắt: `docker compose -p vietrading -f docker-compose.platform.yml --env-file <file.env> down` (thêm `-v` để xoá dữ liệu).
Đăng nhập thử: `client1@demo.test` (mật khẩu = `SEED_PASSWORD`), rồi `GET /v1/instruments?category=major`.
Tuỳ chọn thêm (số nguyên): `PRICE_BAND_BPS`, `MARKET_CACHE_MS`, `MARKET_STALE_MS`, `OKX_RATE_LIMIT`, `DEMO_FUND_AMOUNT`, `DEMO_FUND_MAX_TOTAL`, `DEMO_FUND_MIN_INTERVAL`.

## Cấu trúc

| File | Việc |
|---|---|
| `app.py` | `create_app()`, route `/v1/health`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/me` |
| `security.py` | Argon2id, JWT HS256 15 phút (`sub`, `role`, `jti`, `sid`), refresh đục xoay vòng trong Redis |
| `rbac.py` | `get_principal`, `require_roles(...)`, `visible_user_ids`, `assert_user_in_scope` |
| `audit.py` | `write_audit(engine, action, entity_type, entity_id, actor_id=, ip=, detail=)`, tự che khoá nhạy cảm |
| `ratelimit.py` | `hit(redis, key, limit, window)` cửa sổ trượt, quá hạn mức thì 429 + `Retry-After` |
| `idempotency.py` | `IdempotentRoute` cho các lệnh ghi tiền / đặt lệnh |
| `errors.py` | Mọi lỗi thành `application/problem+json`; 500 không lộ chi tiết; mất Redis/DB thì 503 (đóng cửa) |

## Thêm module (ví dụ ledger)

```python
from fastapi import APIRouter, Depends
from services.api.core.rbac import Principal, get_db, get_principal, require_roles, assert_user_in_scope
from services.api.core.idempotency import IdempotentRoute

router = APIRouter(prefix='/v1', route_class=IdempotentRoute)   # route nào cần khoá lặp thì đặt router riêng như vậy

@router.post('/funding-requests', status_code=201)
def create(body: FundingCreate, p: Principal = Depends(get_principal), db=Depends(get_db)):
    assert_user_in_scope(db, p, owner_id)   # phạm vi kiểm TRONG hàm dịch vụ, không chỉ ở route
    ...
# trong create_app hoặc nơi lắp ráp: app.include_router(router)
```

Quy tắc: truy vấn danh sách luôn lọc theo `visible_user_ids(db, p)` (None = không giới hạn); lệnh ghi quan trọng gọi `write_audit`; lỗi nghiệp vụ `raise ApiError(status, code, detail)`.
`IdempotentRoute`: cùng khoá + cùng nội dung trả lại phản hồi cũ (201 thành 200), cùng khoá khác nội dung 422, đang xử lý song song 409; chỉ lưu phản hồi 2xx; khoá tính theo người gọi.

## Đối chiếu OWASP Top 10 (2021)

- A01 Kiểm soát truy cập: vai trò và trạng thái đọc từ DB mỗi yêu cầu (hạ quyền có hiệu lực ngay); phạm vi dữ liệu ở tầng dịch vụ; có test chéo client/ib.
- A02 Mã hoá: Argon2id; JWT HS256 với khoá từ môi trường (>= 32 ký tự); refresh chỉ lưu băm SHA-256 trong Redis. TLS do Nginx (GĐ 8).
- A03 Injection: chỉ truy vấn có tham số (`text()` + bind); đầu vào qua Pydantic.
- A04 Thiết kế: giới hạn tốc độ, khoá tạm, refresh một lần dùng, Idempotency-Key.
- A05 Cấu hình sai: bí mật chỉ qua env; tắt `/docs`, `/openapi.json`; lỗi 500 không lộ chi tiết.
- A06 Thành phần lỗi thời: phụ thuộc ghi ở `requirements.txt`; chưa có quét tự động (để CI, GĐ 8).
- A07 Xác thực: không lộ tồn tại tài khoản (cùng phản hồi, luôn băm một lần), khoá theo email kể cả email không tồn tại, thu hồi phiên, phát hiện dùng lại refresh.
- A08 Toàn vẹn: JWT chỉ nhận HS256 (chặn `alg=none`), bắt buộc `exp/sub/jti/sid`.
- A09 Ghi log: `audit_log` cho đăng nhập đúng/sai, bị chặn, đăng xuất, dùng lại refresh; không ghi mật khẩu hay token.
- A10 SSRF: chưa có chỗ gọi URL do người dùng cung cấp.

## Giới hạn đã biết

- `audit_log` bất biến thật cần tài khoản DB của ứng dụng chỉ có quyền INSERT/SELECT (cấp ở GĐ 8); mã chưa tự xoá hay sửa dòng nào.
- Dùng đồng thời cùng một refresh token từ hai nơi: một bên thắng, bên kia bị coi là dùng lại và thu hồi cả họ (an toàn nhưng gây đăng nhập lại).
- Idempotency không tạo giao dịch DB nguyên tử với hiệu ứng nghiệp vụ; module tiền vẫn phải có ràng buộc UNIQUE của schema (`uq_fr_idem`...) làm lớp cuối.
