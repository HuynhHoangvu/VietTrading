"""Màn đọc của vai trò mới: API theo quyền trong role_permissions (không chỉ vai trò cũ), đúng phạm vi, ghi vẫn bị chặn.
Trước đây kiểm toán, tuân thủ, kế toán, giám đốc chi nhánh, trưởng phòng mở được màn nhưng API trả 403 (docs/MA_TRAN_QUYEN.md cho họ quyền xem)."""
import pytest

from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401

DAY = 'from=2026-01-01&to=2026-01-31'
# đường dẫn -> các vai trò phải đọc được. Mọi vai trò còn lại trong USERS phải nhận 403.
READS = {
    '/v1/audit-log': {'aud', 'fin', 'comp'},
    '/v1/policy/settings': {'aud', 'fin'},
    '/v1/policy/fees': {'aud', 'fin'},
    '/v1/policy/history': {'aud', 'fin'},
    '/v1/risk/accounts': {'aud', 'bm'},
    f'/v1/reports/funding-summary?{DAY}': {'aud', 'fin', 'comp', 'bm', 'sm'},
    f'/v1/reports/trading-summary?{DAY}': {'aud', 'fin', 'comp', 'bm', 'sm'},
    '/v1/report-runs': {'aud', 'fin', 'comp'},  # bản chụp toàn nền tảng: chỉ quyền reports.view phạm vi all
    '/v1/commission-periods': {'aud', 'fin'},
}
USERS = {'aud': 'auditor', 'fin': 'finance', 'comp': 'compliance', 'bm': 'branch_manager', 'sm': 'sales_manager', 'sal': 'sales', 'cs': 'customer_support'}


@pytest.fixture
def tc(make_client, world):
    for uid, (n, role) in enumerate(USERS.items(), start=40):
        add_user(world, n, role, uid)
    return make_client(rl_login_ip=10000, rl_login_email=10000)


def test_read_endpoints_follow_role_permissions(tc):
    heads = {n: bearer(tc, n) for n in USERS}
    wrong = []
    for path, allowed in READS.items():
        for n in USERS:
            got = tc.get(path, headers=heads[n]).status_code
            if (got == 200) != (n in allowed) or (n not in allowed and got != 403):
                wrong.append(f'{n} GET {path} -> {got}, mong {"200" if n in allowed else "403"}')
    assert wrong == []


def test_only_finance_may_manage_payouts(tc):
    body = {'from': '2026-01-01', 'to': '2026-01-02'}
    # kế toán có payouts.manage: qua được kiểm quyền (chưa có hoa hồng nên 422, không phải 403)
    assert tc.post('/v1/commission-periods', json=body, headers=bearer(tc, 'fin')).status_code == 422
    # kiểm toán chỉ xem, tuân thủ không có quyền chi trả
    for n in ('aud', 'comp', 'bm', 'sal'):
        assert tc.post('/v1/commission-periods', json=body, headers=bearer(tc, n)).status_code == 403, n
