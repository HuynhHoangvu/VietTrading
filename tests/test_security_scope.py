"""Phạm vi dữ liệu và vai trò: hai IB khác nhánh (ib1>ib2, ib3), manager, admin, ba khách. Thử đoán ID. MySQL 8.4 + Redis thật.
Dữ liệu: c1(ib2) nạp 100 đã duyệt; c2(ib3) nạp 200 chờ; c4(ib1) nạp 50 chờ; c3 không IB. Tài khoản giao dịch: c1=1 c2=2 c3=3 c4=4."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from test_api_trading_env import api, bearer, check, fund, infra, make_client, tw, world, q  # noqa: F401

ALL_IDS = range(1, 60)
TODAY = datetime.now(timezone.utc).date()
PERIOD = {'from': (TODAY - timedelta(days=1)).isoformat(), 'to': (TODAY + timedelta(days=1)).isoformat()}


def clear_funding(eng):  # funding_requests không nằm trong danh sách dọn của fixture giao dịch
    with eng.begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
        c.execute(text('TRUNCATE TABLE funding_requests'))
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))


@pytest.fixture
def s(api):
    clear_funding(api.tw['engine'])
    for n in ('ib3', 'manager', 'c4'):
        api.h[n] = bearer(api, n)
    api.fr = {}
    ids = api.tw['ids']
    for who, amt, key in (('c1', '100', 'k-c1-0001'), ('c2', '200', 'k-c2-0001'), ('c4', '50', 'k-c4-0001')):
        r = api.post('/v1/funding-requests', json={'account_id': api.tw['acct'][who], 'kind': 'deposit', 'amount': amt},
                     headers={**api.h[who], 'Idempotency-Key': key})
        assert r.status_code == 201, r.text
        api.fr[who] = r.json()['id']
    r = api.post(f"/v1/funding-requests/{api.fr['c1']}/decision", json={'decision': 'approve'}, headers={**api.h['manager'], 'Idempotency-Key': 'dec-c1-0001'})
    assert r.status_code == 200, r.text
    api.uid = ids
    return api


def get(s, who, url, **params):
    return s.get(url, params=params, headers=s.h[who])


def ok_ids(s, who, fmt_url):
    """ID (1..59) mà `who` đọc được (200); mọi ID còn lại phải là 403/404, không bao giờ 200 hay 500."""
    out = set()
    for i in ALL_IDS:
        r = get(s, who, fmt_url.format(i))
        assert r.status_code in (200, 403, 404), (who, i, r.status_code)
        if r.status_code == 200:
            out.add(i)
    return out


def test_customers_list_and_direct_id_are_scoped(s):
    u = s.uid
    names = lambda r: sorted(x['id'] for x in r.json()['items'])  # noqa: E731
    assert names(get(s, 'ib1', '/v1/customers')) == sorted([u['c1'], u['c4']])
    assert names(get(s, 'ib3', '/v1/customers')) == [u['c2']]
    assert names(get(s, 'manager', '/v1/customers')) == names(get(s, 'admin', '/v1/customers')) == sorted([u['c1'], u['c2'], u['c3'], u['c4']])
    assert names(get(s, 'c1', '/v1/customers')) == [u['c1']]
    # lọc theo nhánh IB, trong và ngoài phạm vi
    assert names(get(s, 'ib1', '/v1/customers', ib_user_id=u['ib1'])) == sorted([u['c1'], u['c4']])
    assert names(get(s, 'ib1', '/v1/customers', ib_user_id=u['ib2'])) == [u['c1']]
    assert names(get(s, 'admin', '/v1/customers', ib_user_id=u['ib3'])) == [u['c2']]
    for who, ib in (('ib1', 'ib3'), ('ib3', 'ib1'), ('ib3', 'ib2'), ('c1', 'ib1')):
        r = get(s, who, '/v1/customers', ib_user_id=u[ib])
        assert r.status_code == 403 and r.json()['code'] == 'forbidden_scope', (who, ib)
    assert get(s, 'ib1', '/v1/customers', ib_user_id=9999).status_code == 403  # ID không tồn tại: cùng phản hồi
    assert get(s, 'admin', '/v1/customers', ib_user_id=9999).json()['total'] == 0
    # truy cập thẳng bằng ID: đoán 1..59
    assert ok_ids(s, 'ib1', '/v1/customers/{}') == {u['c1'], u['c4']}
    assert ok_ids(s, 'ib3', '/v1/customers/{}') == {u['c2']}
    assert ok_ids(s, 'c1', '/v1/customers/{}') == {u['c1']}
    assert ok_ids(s, 'c2', '/v1/customers/{}') == {u['c2']}
    assert ok_ids(s, 'manager', '/v1/customers/{}') == {u['c1'], u['c2'], u['c3'], u['c4']}
    r = get(s, 'ib1', f"/v1/customers/{u['c2']}")
    assert r.status_code == 404 and r.json()['code'] == 'not_found'
    check('Problem', r.json())


def test_funding_requests_list_and_filters_are_scoped(s):
    u, fr = s.uid, s.fr
    ids = lambda r: sorted(x['id'] for x in r.json()['items'])  # noqa: E731
    assert ids(get(s, 'ib1', '/v1/funding-requests')) == sorted([fr['c1'], fr['c4']])
    assert ids(get(s, 'ib3', '/v1/funding-requests')) == [fr['c2']]
    assert ids(get(s, 'c1', '/v1/funding-requests')) == [fr['c1']]
    assert ids(get(s, 'c3', '/v1/funding-requests')) == []
    assert ids(get(s, 'admin', '/v1/funding-requests')) == sorted(fr.values())
    assert ids(get(s, 'ib1', '/v1/funding-requests', ib_user_id=u['ib2'])) == [fr['c1']]
    assert ids(get(s, 'admin', '/v1/funding-requests', user_id=u['c2'])) == [fr['c2']]
    assert get(s, 'admin', '/v1/funding-requests', user_id=9999).json()['total'] == 0
    for who, param, val in (('ib1', 'user_id', u['c2']), ('ib1', 'ib_user_id', u['ib3']), ('ib3', 'ib_user_id', u['ib1']), ('ib3', 'user_id', u['c1']),
                            ('c1', 'user_id', u['c2']), ('c1', 'ib_user_id', u['ib2']), ('ib1', 'user_id', 9999)):
        r = get(s, who, '/v1/funding-requests', **{param: val})
        assert r.status_code == 403 and r.json()['code'] == 'forbidden_scope', (who, param, val)
        check('Problem', r.json())
    # lọc theo ngày/kind không mở rộng phạm vi
    assert ids(get(s, 'ib3', '/v1/funding-requests', kind='deposit', **{'from': '2000-01-01'})) == [fr['c2']]


def test_ledger_routes_are_scoped_and_ids_cannot_be_probed(s):
    u = s.uid
    mine = {'ib1': {1, 4}, 'ib3': {2}, 'c1': {1}, 'c2': {2}, 'c3': {3}}
    for who, accts in mine.items():
        for route in ('balance', 'entries'):
            got = set()
            for a in range(1, 40):
                r = get(s, who, f'/v1/ledger/{route}', account_id=a)
                if r.status_code == 200:
                    got.add(a)
                else:  # đoán ID có hay không tồn tại đều 403 forbidden_scope, không phân biệt được
                    assert r.status_code == 403 and r.json()['code'] == 'forbidden_scope', (who, route, a, r.status_code)
            assert got == accts, (who, route, got)
    assert get(s, 'manager', '/v1/ledger/balance', account_id=2).status_code == 200
    assert get(s, 'admin', '/v1/ledger/entries', account_id=999).status_code == 404  # nhân viên toàn quyền: không lộ gì thêm


def test_reports_are_scoped_and_role_checked(s):
    u = s.uid
    q_ = {'from': '2000-01-01', 'to': '2000-01-31'}
    for who in ('c1', 'c3'):
        r = get(s, who, '/v1/reports/funding-summary', **q_)
        assert r.status_code == 403 and r.json()['code'] == 'forbidden_role'
    assert s.get('/v1/reports/funding-summary', params=q_).status_code == 401
    for who, ib in (('ib1', 'ib3'), ('ib3', 'ib1'), ('ib3', 'ib2'), ('ib1', 9999)):
        r = get(s, who, '/v1/reports/funding-summary', ib_user_id=u[ib] if isinstance(ib, str) else ib, **q_)
        assert r.status_code == 403 and r.json()['code'] == 'forbidden_scope', (who, ib)
    for group in ('ib', 'day'):  # IB chỉ thấy số của nhánh mình, không thấy c2/c3
        r = get(s, 'ib1', '/v1/reports/funding-summary', group_by=group, **PERIOD)
        assert r.status_code == 200, r.text
        assert r.json()['totals'] == {'deposit_total': '100.00000000', 'withdrawal_total': '0.00000000', 'net': '100.00000000', 'count': 1}
        r = get(s, 'ib3', '/v1/reports/funding-summary', group_by=group, **PERIOD)
        assert r.json()['totals']['count'] == 0  # c2 chỉ có yêu cầu CHỜ, chưa ghi sổ


def test_wrong_roles_get_403(s):
    fr = s.fr
    for who in ('c1', 'c2', 'ib1', 'ib3'):
        r = s.post(f"/v1/funding-requests/{fr['c2']}/decision", json={'decision': 'approve'}, headers={**s.h[who], 'Idempotency-Key': f'wr-{who}-0001'})
        assert r.status_code == 403 and r.json()['code'] == 'forbidden_role', who
    for who in ('c1', 'c2'):
        r = s.post('/v1/customers', json={'email': 'x@example.com', 'full_name': 'X', 'password': 'Passw0rd!xyz'}, headers=s.h[who])
        assert r.status_code == 403 and r.json()['code'] == 'forbidden_role'
    # chỉ chủ tài khoản được tạo yêu cầu nạp/rút
    r = s.post('/v1/funding-requests', json={'account_id': 2, 'kind': 'deposit', 'amount': '5'}, headers={**s.h['c1'], 'Idempotency-Key': 'steal-0000001'})
    assert r.status_code == 403 and r.json()['code'] == 'forbidden_scope'
    # IB cấp trên không giao dịch thay khách
    r = s.post('/v1/orders', json={'account_id': 1, 'symbol': 'XAU-USD', 'side': 'buy', 'type': 'market', 'qty': '1'}, headers={**s.h['ib1'], 'Idempotency-Key': 'ibord-000001'})
    assert r.status_code == 403
    assert q(s.tw, 'SELECT COUNT(*) n FROM orders')[0]['n'] == 0
