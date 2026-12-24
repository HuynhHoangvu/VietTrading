"""Pha 10: ma trận quyền âm tính. Duyệt mọi route nhân sự của các pha mới, không liệt kê tay từng đường dẫn,
nên route thêm sau mà quên gắn quyền sẽ làm test đỏ. Body `{}` vì kiểm quyền chạy trước kiểm dữ liệu (403 trước 422)."""
import re

import pytest

from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401

PREFIXES = ('/v1/finance', '/v1/outbox', '/v1/org', '/v1/pipeline', '/v1/commission/', '/v1/products', '/v1/risk',
            '/v1/compliance', '/v1/support', '/v1/partner')
# route khách / IB được dùng cho chính mình (có quyền riêng hoặc chỉ cần đăng nhập)
SELF = {('POST', '/v1/compliance/kyc'), ('GET', '/v1/compliance/kyc/mine'), ('POST', '/v1/support/tickets'),
        ('GET', '/v1/support/tickets/mine'), ('GET', '/v1/support/tickets/mine/{id}'), ('POST', '/v1/support/tickets/mine/{id}/messages'),
        ('GET', '/v1/support/kb'), ('GET', '/v1/partner/me'), ('POST', '/v1/partner/apply'), ('GET', '/v1/commission/entries/mine')}
FILL = {'kind': 'branches', 'slug': 'abc-x'}


@pytest.fixture
def tc(make_client, world):
    add_user(world, 'aud', 'auditor', 31)
    add_user(world, 'sal', 'sales', 32)
    return make_client(rl_login_ip=10000, rl_login_email=10000)


def routes(tc):
    # app.routes chỉ có _IncludedRouter, nên lấy danh sách route từ schema OpenAPI do chính app sinh ra
    return [(m.upper(), p) for p, d in tc.app.openapi()['paths'].items() if p.startswith(PREFIXES) for m in d if m in ('get', 'post', 'put', 'patch', 'delete')]


def status(tc, method, path, headers):
    url = re.sub(r'\{(\w+)\}', lambda x: FILL.get(x.group(1), '1'), path)
    return tc.request(method, url, json=None if method == 'GET' else {}, headers={**headers, 'Idempotency-Key': 'neg-matrix'}).status_code


def wrong(tc, items, headers, want):
    return [f'{m} {p} -> {s}' for m, p in items if (s := status(tc, m, p, headers)) != want]


def test_route_discovery_is_not_empty(tc):
    assert len(routes(tc)) > 60


def test_everything_needs_a_login(tc):
    assert wrong(tc, routes(tc), {}, 401) == []


@pytest.mark.parametrize('who', ['c1', 'ib1'])
def test_client_and_ib_cannot_reach_staff_routes(tc, who):
    items = [(m, p) for m, p in routes(tc) if (m, p) not in SELF]
    assert wrong(tc, items, bearer(tc, who), 403) == []


def test_auditor_cannot_write_anything(tc):
    items = [(m, p) for m, p in routes(tc) if m != 'GET' and (m, p) not in SELF]
    assert wrong(tc, items, bearer(tc, 'aud'), 403) == []


def test_sales_cannot_reach_finance_or_outbox(tc):
    items = [(m, p) for m, p in routes(tc) if p.startswith(('/v1/finance', '/v1/outbox'))]
    assert items and wrong(tc, items, bearer(tc, 'sal'), 403) == []
