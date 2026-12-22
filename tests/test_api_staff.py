"""Vai trò support/risk, mã giới thiệu IB, phân công khách, quản lý nhân viên, nhật ký kiểm toán, ngưỡng bốn mắt, đóng băng rủi ro. MySQL+Redis thật."""
import pytest
from sqlalchemy import text

from test_api_core_env import _HASH
from test_api_crm_env import acct, assert_ledger_ok, bearer, check, infra, login, make_client, world  # noqa: F401

PW = 'Passw0rd!new1'


@pytest.fixture(autouse=True)
def _ledger_invariant(world):
    yield
    assert_ledger_ok(world['engine'])


def add_user(w, name, role):
    with w['engine'].begin() as c:
        uid = c.execute(text('INSERT INTO users (email, password_hash, full_name, role) VALUES (:e, :h, :n, :r)'),
                        {'e': f'{name}@example.com', 'h': _HASH, 'n': name.upper(), 'r': role}).lastrowid
    w['ids'][name] = uid
    return uid


def H(tc, name):
    c = tc.__dict__.setdefault('_tok', {})
    if name not in c:
        c[name] = bearer(tc, name)
    return c[name]


def ibcode(w, name):
    with w['engine'].connect() as c:
        return c.execute(text('SELECT referral_code FROM ib_nodes WHERE user_id = :u'), {'u': w['ids'][name]}).scalar()


def test_register_with_referral_links_client_to_ib(make_client, world):
    tc = make_client()
    code = ibcode(world, 'ib1')
    assert code and len(code) == 8
    r = tc.get(f'/v1/referral/{code.lower()}')
    assert r.status_code == 200 and r.json()['valid'] is True and r.json()['ib_name'].startswith('I')
    assert 'IB1' not in r.json()['ib_name']  # tên đã che
    assert tc.get('/v1/referral/ZZZZZZZZ').status_code == 404
    body = {'email': 'ref1@example.com', 'password': 'Zx9!kLmQ2w', 'full_name': 'Khach Ref', 'accept_terms': True}
    assert tc.post('/v1/auth/register', json={**body, 'referral_code': 'ZZZZZZZZ'}).status_code == 422
    assert tc.post('/v1/auth/register', json={**body, 'referral_code': code}).status_code == 201
    with world['engine'].connect() as c:
        assert c.execute(text("SELECT cp.ib_user_id FROM client_profiles cp JOIN users u ON u.id = cp.user_id WHERE u.email = 'ref1@example.com'")).scalar() == world['ids']['ib1']
    # IB cấp trên không thấy mã của IB cấp dưới
    tree = tc.get('/v1/ib/tree', headers=H(tc, 'ib1')).json()
    assert {n['user_id']: n['referral_code'] for n in tree}[world['ids']['ib2']] is None
    assert {n['user_id']: n['referral_code'] for n in tree}[world['ids']['ib1']] == code


def test_support_sees_only_assigned_and_assignment_is_gated(make_client, world):
    tc = make_client()
    sid = add_user(world, 'sup1', 'support')
    c1 = world['ids']['c1']
    assert [x['id'] for x in tc.get('/v1/customers', headers=H(tc, 'sup1')).json()['items']] == []
    assert tc.get(f'/v1/customers/{c1}', headers=H(tc, 'sup1')).status_code == 404
    assert tc.put(f'/v1/customers/{c1}/assignment', json={'support_user_id': sid}, headers=H(tc, 'sup1')).status_code == 403
    assert tc.put(f'/v1/customers/{c1}/assignment', json={'support_user_id': world['ids']['ib1']}, headers=H(tc, 'manager')).status_code == 422
    assert tc.put(f'/v1/customers/{c1}/assignment', json={'support_user_id': sid}, headers=H(tc, 'manager')).status_code == 200
    page = tc.get('/v1/customers', headers=H(tc, 'sup1')).json()
    assert [x['id'] for x in page['items']] == [c1]
    assert tc.get(f"/v1/customers/{world['ids']['c2']}", headers=H(tc, 'sup1')).status_code == 404
    # khách support tự tạo thì thuộc phạm vi của họ
    r = tc.post('/v1/customers', json={'email': 'bysup@example.com', 'full_name': 'By Sup', 'password': PW}, headers=H(tc, 'sup1'))
    assert r.status_code == 201 and r.json()['assigned_to'] == sid
    assert any(x['id'] == r.json()['id'] for x in tc.get('/v1/customers', headers=H(tc, 'sup1')).json()['items'])


def test_staff_user_management_is_admin_only_and_safe(make_client, world):
    tc = make_client()
    for who in ('ib1', 'c1'):
        assert tc.get('/v1/staff/users', headers=H(tc, who)).status_code == 403
    assert {u['role'] for u in tc.get('/v1/staff/users', params={'role': 'admin'}, headers=H(tc, 'manager')).json()['items']} <= {'support'}  # manager chỉ thấy support
    r = tc.post('/v1/staff/users', json={'email': 'newrisk@example.com', 'full_name': 'New Risk', 'password': PW, 'role': 'risk'}, headers=H(tc, 'admin'))
    assert r.status_code == 201 and r.json()['role'] == 'risk'
    rid = r.json()['id']
    assert tc.post('/v1/staff/users', json={'email': 'newrisk@example.com', 'full_name': 'Dup', 'password': PW, 'role': 'risk'}, headers=H(tc, 'admin')).status_code == 409
    r = tc.post('/v1/staff/users', json={'email': 'newib@example.com', 'full_name': 'New Ib', 'password': PW, 'role': 'ib', 'rebate_per_lot': '2'}, headers=H(tc, 'admin'))
    assert r.status_code == 201 and ibcode(world, 'ib1')  # IB mới có mã
    assert tc.post('/v1/staff/users', json={'email': 'x@example.com', 'full_name': 'Xx', 'password': PW, 'role': 'ib'}, headers=H(tc, 'admin')).status_code == 422
    assert tc.patch(f"/v1/staff/users/{world['ids']['admin']}", json={'status': 'locked'}, headers=H(tc, 'admin')).status_code == 409  # không tự khóa
    assert tc.patch(f"/v1/staff/users/{world['ids']['c1']}", json={'status': 'locked'}, headers=H(tc, 'admin')).status_code == 404  # khách không phải nhân viên
    add_user(world, 'sysgw', 'admin')
    with world['engine'].begin() as c:
        c.execute(text("UPDATE users SET email = 'payment-gateway@system.local' WHERE id = :i"), {'i': world['ids']['sysgw']})
    assert 'payment-gateway@system.local' not in {u['email'] for u in tc.get('/v1/staff/users', params={'page_size': 200}, headers=H(tc, 'admin')).json()['items']}
    assert tc.patch(f"/v1/staff/users/{world['ids']['sysgw']}", json={'status': 'locked'}, headers=H(tc, 'admin')).status_code == 404
    assert tc.patch(f'/v1/staff/users/{rid}', json={'role': 'support'}, headers=H(tc, 'admin')).json()['role'] == 'support'
    # khóa có hiệu lực ngay: token đang dùng bị từ chối
    add_user(world, 'risk1', 'risk')
    assert tc.get('/v1/audit-log', headers=H(tc, 'risk1')).status_code == 200
    assert tc.patch(f"/v1/staff/users/{world['ids']['risk1']}", json={'status': 'locked'}, headers=H(tc, 'admin')).status_code == 200
    assert tc.get('/v1/audit-log', headers=H(tc, 'risk1')).status_code == 401
    with world['engine'].connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM audit_log WHERE action IN ('staff.create','staff.update')")).scalar() >= 4


def test_audit_log_visibility_by_role(make_client, world):
    tc = make_client()
    add_user(world, 'risk1', 'risk')
    add_user(world, 'sup1', 'support')
    with world['engine'].begin() as c:
        for a in ('risk.freeze', 'customer.create', 'auth.login_failed'):
            c.execute(text("INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id) VALUES (NULL, :a, 'x', '1')"), {'a': a})
    adm = {x['action'] for x in tc.get('/v1/audit-log', params={'page_size': 200}, headers=H(tc, 'admin')).json()['items']}
    assert {'risk.freeze', 'customer.create', 'auth.login_failed'} <= adm
    rk = {x['action'] for x in tc.get('/v1/audit-log', params={'page_size': 200}, headers=H(tc, 'risk1')).json()['items']}
    assert 'risk.freeze' in rk and 'customer.create' not in rk and 'auth.login_failed' not in rk
    for who in ('sup1', 'ib1', 'c1'):
        assert tc.get('/v1/audit-log', headers=H(tc, who)).status_code == 403


def fund_req(tc, name, w, amount, key):
    return tc.post('/v1/funding-requests', json={'account_id': acct(w, name), 'kind': 'deposit', 'amount': amount},
                   headers={**H(tc, name), 'Idempotency-Key': key})


def decide(tc, who, rid, key):
    return tc.post(f'/v1/funding-requests/{rid}/decision', json={'decision': 'approve'}, headers={**H(tc, who), 'Idempotency-Key': key})


def test_risk_four_eyes_threshold(make_client, world):
    tc = make_client()
    add_user(world, 'risk1', 'risk')
    small = fund_req(tc, 'c1', world, '9999', 'key-small-0001').json()['id']
    big = fund_req(tc, 'c1', world, '10000.01', 'key-big-000001').json()['id']
    r = decide(tc, 'risk1', big, 'dec-big-000001')
    assert r.status_code == 403 and r.json()['code'] == 'four_eyes_required'
    assert decide(tc, 'risk1', small, 'dec-small-0001').status_code == 200
    assert decide(tc, 'manager', big, 'dec-big-000002').status_code == 200
    assert fund_req(tc, 'c2', world, '5', 'key-other-0001').status_code in (200, 201)
    assert decide(tc, 'ib1', small, 'dec-ib-0000001').status_code == 403  # vai trò khác vẫn bị chặn


def test_risk_can_freeze_and_support_cannot(make_client, world):
    tc = make_client()
    add_user(world, 'risk1', 'risk')
    add_user(world, 'sup1', 'support')
    a = acct(world, 'c1')
    assert tc.post(f'/v1/risk/accounts/{a}/freeze', json={'freeze': True, 'reason': 'kiểm tra'}, headers=H(tc, 'sup1')).status_code == 403
    r = tc.post(f'/v1/risk/accounts/{a}/freeze', json={'freeze': True, 'reason': 'kiểm tra'}, headers=H(tc, 'risk1'))
    assert r.status_code == 200 and r.json()['status'] == 'suspended'
    assert tc.post(f'/v1/risk/accounts/{a}/freeze', json={'freeze': False, 'reason': 'xong'}, headers=H(tc, 'risk1')).json()['status'] == 'active'
    assert tc.get('/v1/risk/accounts', headers=H(tc, 'risk1')).status_code == 200
    assert tc.get('/v1/risk/accounts', headers=H(tc, 'c1')).status_code == 403


def test_new_roles_cannot_escape_their_scope(make_client, world):
    tc = make_client()
    add_user(world, 'risk1', 'risk')
    add_user(world, 'sup1', 'support')
    a1, c1 = acct(world, 'c1'), world['ids']['c1']
    order = {'account_id': a1, 'symbol': 'XAU-USD', 'side': 'buy', 'type': 'market', 'qty': '1'}
    for who in ('risk1', 'sup1', 'ib1'):  # không ai ngoài chủ tài khoản, admin, manager được đặt lệnh thay khách
        r = tc.post('/v1/orders', json=order, headers={**H(tc, who), 'Idempotency-Key': f'atk-order-{who}'})
        assert r.status_code in (403, 404), (who, r.status_code, r.text)
    assert tc.get('/v1/ledger/balance', params={'account_id': a1}, headers=H(tc, 'sup1')).status_code == 403  # chưa được phân công
    assert tc.get('/v1/ledger/balance', params={'account_id': a1}, headers=H(tc, 'risk1')).status_code == 200  # risk đọc toàn bộ
    assert tc.post('/v1/customers', json={'email': 'byrisk@example.com', 'full_name': 'By Risk', 'password': PW}, headers=H(tc, 'risk1')).status_code == 403
    assert tc.put(f'/v1/customers/{c1}/assignment', json={'support_user_id': None}, headers=H(tc, 'risk1')).status_code == 403
    assert tc.post('/v1/staff/users', json={'email': 'z@example.com', 'full_name': 'Zz', 'password': PW, 'role': 'admin'}, headers=H(tc, 'manager')).status_code == 403
    assert tc.get('/v1/staff/users', headers=H(tc, 'risk1')).status_code == 403
