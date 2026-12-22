"""Sinh docs/API_THEO_LUONG_DEMO.md từ contracts/openapi.yaml: các endpoint xếp theo thứ tự các cảnh trong video demo.
Chạy: python scripts/gen_api_flow.py. Endpoint nằm trong FLOW mà không có trong hợp đồng thì báo lỗi; endpoint có trong hợp đồng
mà chưa xếp vào cảnh nào thì rơi vào mục "Chưa xếp vào cảnh" (không bao giờ bị bỏ sót)."""
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
FLOW = [
    ('1. Đăng ký và đăng nhập', 'Khách mới có ngay tài khoản Live (0 USD). Phiên dùng JWT, đăng nhập Google qua OAuth.',
     ['/auth/register', '/auth/providers', '/auth/login', '/auth/google/start', '/auth/google/exchange', '/auth/refresh', '/auth/logout', '/me']),
    ('2. Tổng quan tài khoản', 'Số dư, equity, ký quỹ đọc từ sổ cái bút toán kép.', ['/ledger/balance', '/ledger/entries']),
    ('3. Thị trường', 'Danh sách hợp đồng, chỉ số Sợ hãi/Tham lam, sổ lệnh và lệnh khớp gần nhất.',
     ['/instruments', '/market/sentiment', '/market/orderbook', '/market/trades']),
    ('4. Biểu đồ và chỉ báo', 'Nến theo khung giờ; chỉ báo tính ở trình duyệt (đã đối chiếu độc lập), kịch bản phân tích ở máy chủ.',
     ['/candles', '/analysis/scenario', '/signals']),
    ('5. Đặt lệnh và vị thế', 'Lệnh có Idempotency-Key, khớp mô phỏng, ký quỹ và phí ghi sổ cái.',
     ['/orders', '/orders/{id}/cancel', '/positions', '/positions/{id}/close']),
    ('6. Tài khoản demo (tiền ảo)', 'Mở demo sau khi có Live, nhận tiền ảo từ quỹ demo (tối đa 10.000 USD), đặt lại.',
     ['/demo/open-account', '/demo/fund-account', '/demo/fund-status', '/demo/reset-account']),
    ('7. Nạp tiền Live (VNPay sandbox)', 'Tiền chỉ cộng khi IPN đã ký đúng; trang trả về không cộng tiền. Sandbox, không phải tiền thật.',
     ['/payments/config', '/payments/vnpay/create', '/payments/vnpay/ipn', '/payments/vnpay/return', '/payments', '/payments/{id}', '/funding-requests']),
    ('8. Khu nhân viên', 'Duyệt nạp/rút (người duyệt khác người tạo), khách hàng, cây IB và hoa hồng, báo cáo.',
     ['/funding-requests/{id}/decision', '/customers', '/customers/{id}', '/ib/tree', '/ib/commissions', '/reports/funding-summary']),
    ('9. Hệ thống', 'Kiểm tra sống.', ['/health']),
]
METHODS = ('get', 'post', 'put', 'patch', 'delete')


def main() -> None:
    spec = yaml.safe_load((ROOT / 'contracts' / 'openapi.yaml').read_text(encoding='utf-8'))
    paths, used = spec['paths'], set()
    out = ['# API theo luồng demo', '',
           'Tệp này do `python scripts/gen_api_flow.py` sinh từ `contracts/openapi.yaml`, không sửa tay. Thứ tự các mục theo thứ tự cảnh trong video',
           '([KICH_BAN_VIDEO.md](KICH_BAN_VIDEO.md)). Tiền tệ là chuỗi thập phân, mọi lệnh ghi cần `Idempotency-Key`, lỗi theo dạng Problem (RFC 9457).', '',
           'Muốn xem dạng Swagger có nút thử: máy chủ cố ý tắt `/docs` (không lộ ra ngoài). Mở hợp đồng bằng Swagger UI cục bộ, ví dụ',
           '`docker run --rm -p 8081:8080 -e SWAGGER_JSON=/s/openapi.yaml -v "%cd%/contracts:/s" swaggerapi/swagger-ui` rồi vào http://localhost:8081.', '']

    def block(title, note, plist):
        rows = []
        for p in plist:
            if p not in paths:
                raise SystemExit(f'{p} có trong FLOW nhưng không có trong contracts/openapi.yaml')
            used.add(p)
            for m in METHODS:
                op = paths[p].get(m)
                if op:
                    rows.append(f"| `{m.upper()}` | `/v1{p}` | {(op.get('summary') or '').replace('|', '/')} |")
        out.extend([f'## {title}', '', note, '', '| Phương thức | Đường dẫn | Việc làm |', '|---|---|---|', *rows, ''])

    for t, n, pl in FLOW:
        block(t, n, pl)
    rest = [p for p in paths if p not in used]
    if rest:
        block('Chưa xếp vào cảnh', 'Có trong hợp đồng nhưng chưa gắn với cảnh nào.', rest)
    (ROOT / 'docs' / 'API_THEO_LUONG_DEMO.md').write_text('\n'.join(out), encoding='utf-8', newline='\n')
    print(f'xep vao canh: {len(used)}, chua xep: {len(rest)}, tong: {len(paths)}')


if __name__ == '__main__':
    main()
