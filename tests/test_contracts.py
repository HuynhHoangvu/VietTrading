"""Kiểm các hợp đồng dùng chung: OpenAPI hợp lệ, không tham chiếu treo, quy ước tiền/idempotency được giữ, lược đồ sự kiện đúng."""
import json
from pathlib import Path

import jsonschema
import pytest
import yaml
from openapi_spec_validator import validate

C = Path(__file__).parent.parent / 'contracts'
SPEC = yaml.safe_load((C / 'openapi.yaml').read_text(encoding='utf-8'))
EV = json.loads((C / 'events.schema.json').read_text(encoding='utf-8'))
MONEY_FIELDS = {'amount', 'balance', 'equity', 'margin_used', 'free_margin', 'unrealized_pnl', 'entry_price', 'mark_price', 'price', 'sl', 'tp',
                'qty', 'lots', 'rate', 'rebate_per_lot', 'open', 'high', 'low', 'close', 'volume', 'contract_size', 'tick_size', 'realized_pnl', 'pnl_pct',
                'margin_rate', 'maintenance_rate', 'commission_per_lot', 'qty_step', 'min_qty', 'max_qty', 'entry'}


def test_openapi_is_valid():
    validate(SPEC)


def _walk(o, path=''):
    if isinstance(o, dict):
        for k, v in o.items():
            yield from _walk(v, f'{path}/{k}')
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from _walk(v, f'{path}[{i}]')
    else:
        yield path, o


def test_no_dangling_refs():
    for path, v in _walk(SPEC):
        if path.endswith('/$ref'):
            node = SPEC
            for part in v.lstrip('#/').split('/'):
                assert part in node, f'tham chiếu treo {v} tại {path}'
                node = node[part]


def test_money_and_price_fields_are_decimal_strings_not_floats():
    """Không có trường tiền hoặc giá kiểu number (sai số số thực). Phải là $ref tới Decimal."""
    bad = []
    for name, sch in SPEC['components']['schemas'].items():
        for field, d in (sch.get('properties') or {}).items():
            if field in MONEY_FIELDS and d.get('type') in ('number', 'integer'):
                bad.append(f'{name}.{field}')
    assert not bad, bad


def test_all_writes_of_money_or_orders_require_idempotency_key():
    must = {('/funding-requests', 'post'), ('/funding-requests/{id}/decision', 'post'), ('/orders', 'post'), ('/positions/{id}/close', 'post')}
    for p, m in must:
        params = SPEC['paths'][p][m].get('parameters', [])
        assert any(x.get('$ref', '').endswith('IdempotencyKey') for x in params), f'{m.upper()} {p} thiếu Idempotency-Key'


def test_every_non_public_operation_is_protected_and_errors_use_problem_schema():
    # đăng ký và đăng nhập Google chưa có phiên nên công khai có chủ ý (chống lạm dụng bằng giới hạn tần suất)
    # IPN và trang trả về do cổng thanh toán gọi, không có bearer; an toàn dựa vào chữ ký HMAC (xem services/api/payments/README.md)
    public = {('/health', 'get'), ('/auth/login', 'post'), ('/auth/refresh', 'post'), ('/auth/register', 'post'), ('/auth/providers', 'get'), ('/auth/google/start', 'post'), ('/auth/google/exchange', 'post'), ('/payments/vnpay/ipn', 'get'), ('/payments/vnpay/return', 'get'), ('/referral/{code}', 'get'), ('/auth/login/2fa', 'post'), ('/auth/forgot', 'post'), ('/auth/reset', 'post'), ('/auth/verify-email', 'post')}
    for p, ops in SPEC['paths'].items():
        for m, op in ops.items():
            if (p, m) in public:
                assert op.get('security') == [], f'{p} phải công khai có chủ ý'
            else:
                assert 'security' not in op or op['security'], f'{m} {p} thiếu bảo vệ'
            for code, r in op['responses'].items():
                if code.startswith(('4', '5')):
                    assert r.get('$ref', '').endswith('Problem') or 'application/problem+json' in r.get('content', {}), f'{m} {p} {code} không theo mẫu Problem'


TICK = {'v': 1, 'type': 'tick', 'symbol': 'XAU-USD', 'ts': 1796000000000, 'bid': '2650.10', 'ask': '2650.40', 'last': '2650.25'}
CANDLE = {'v': 1, 'type': 'candle', 'symbol': 'XAU-USD', 'timeframe': '1h', 'time': 1796000000, 'open': '1', 'high': '2', 'low': '0.5', 'close': '1.5', 'volume': '10', 'closed': True}
SIGNAL = {'v': 1, 'type': 'signal.new', 'signal_id': 7, 'symbol': 'SOL-USDT', 'side': 'sell', 'entry': '71.5', 'sl': '74', 'tp': '68', 'status': 'open'}


@pytest.mark.parametrize('ev', [TICK, CANDLE, SIGNAL])
def test_valid_events_accepted(ev):
    jsonschema.validate(ev, EV)


@pytest.mark.parametrize('bad', [
    {**TICK, 'bid': 2650.1},                      # số thực thay cho chuỗi thập phân
    {**TICK, 'bid': '2,650.1'},                    # sai định dạng số
    {k: v for k, v in TICK.items() if k != 'ask'},  # thiếu trường
    {**CANDLE, 'timeframe': '2h'},                 # khung không hỗ trợ
    {**CANDLE, 'closed': 'true'},                  # sai kiểu
    {**SIGNAL, 'side': 'long'},                    # sai giá trị
    {**TICK, 'extra': 1},                          # trường thừa
    {**TICK, 'v': 2},                              # sai phiên bản
])
def test_invalid_events_rejected(bad):
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(bad, EV)
