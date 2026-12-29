"""Thao tác ghi phải theo bảng role_permissions: vai trò có quyền thì qua được cổng, không có thì 403 forbidden_role.
Trước đây nhiều đường kiểm tên vai trò viết cứng nên lệch bảng (kế toán không duyệt được nạp, sales không tạo được khách)."""
import pytest
from sqlalchemy import text

from test_api_access import add_user
from test_api_crm_env import bearer, infra, login, make_client, world  # noqa: F401

ROLES = ['super_admin', 'branch_manager', 'sales_manager', 'team_leader', 'sales', 'master_ib', 'finance', 'compliance', 'customer_support', 'auditor']
# quyền -> (phương thức, đường dẫn, thân). Mã 999999 không tồn tại: qua cổng thì nhận lỗi khác forbidden_role.
WRITES = {
    'customers.create': ('POST', '/v1/customers', {}),
    'customers.assign': ('PUT', '/v1/customers/999999/assignment', {'support_user_id': None}),
    'users.manage': ('POST', '/v1/staff/users', {}),
    'policy.edit': ('PUT', '/v1/policy/settings/khong_co', {'value': '1', 'reason': 'thu'}),
    'risk.intervene': ('POST', '/v1/risk/accounts/999999/freeze', {'freeze': True, 'reason': 'thu'}),
    'funding.decide': ('POST', '/v1/funding-requests/999999/decision', {'decision': 'approve'}),
}


@pytest.fixture
def tc(make_client, world):
    for uid, r in enumerate(ROLES, start=60):
        add_user(world, r, r, uid)
    return make_client(rl_login_ip=10000, rl_login_email=10000)


def test_writes_follow_role_table(tc, world):
    with world['engine'].connect() as c:
        table = {(r[0], r[1]) for r in c.execute(text('SELECT role_code, permission_code FROM role_permissions'))}
    wrong = []
    for role in ROLES:
        head = bearer(tc, role)
        for cap, (m, path, body) in WRITES.items():
            r = tc.request(m, path, json=body, headers={**head, 'Idempotency-Key': f'{role}-{cap}'})
            blocked = r.status_code == 403 and r.json()['code'] == 'forbidden_role'
            if blocked == ((role, cap) in table):
                wrong.append(f'{role} {cap} -> {r.status_code}')
    assert wrong == []


def test_sales_keeps_the_customer_they_create(tc):
    head = bearer(tc, 'sales')
    r = tc.post('/v1/customers', json={'email': 'moi@example.com', 'full_name': 'Khach Moi', 'password': 'Khach#Moi2026x'}, headers=head)
    assert r.status_code == 201, r.text
    assert tc.get(f"/v1/customers/{r.json()['id']}", headers=head).status_code == 200


def test_team_leader_cannot_assign_outside_team(tc, world):
    r = tc.put(f"/v1/customers/{world['ids']['c1']}/assignment", json={'support_user_id': None}, headers=bearer(tc, 'team_leader'))
    assert r.status_code == 403 and r.json()['code'] == 'forbidden_scope'
