"""CRM, cây IB, closure, hoa hồng. Chạy trên MySQL+Redis thật."""
from decimal import Decimal

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from services.api.core.errors import ApiError
from services.api.crm.ib import accrue_commissions, add_ib_node, set_rebate
from test_api_crm_env import acct, assert_ledger_ok, bearer, infra, login, make_client, world, USER_PW  # noqa: F401

from test_api_crm_env import check  # noqa: E402,F401


def new_customer(email='new@example.com', **kw):
    return {'email': email, 'full_name': 'Khach Moi', 'password': 'Passw0rd!new', **kw}


def test_client_sees_only_self(make_client, world):
    tc = make_client()
    h1 = bearer(tc, 'c1')
    page = tc.get('/v1/customers', headers=h1).json()
    check('CustomerPage', page)
    assert [x['id'] for x in page['items']] == [world['ids']['c1']] and page['total'] == 1
    r = tc.get(f"/v1/customers/{world['ids']['c1']}", headers=h1)
    assert r.status_code == 200
    check('Customer', r.json())
    for other in ('c2', 'c3', 'c4'):  # tấn công: client A đọc B
        r = tc.get(f"/v1/customers/{world['ids'][other]}", headers=h1)
        assert r.status_code == 404 and r.headers['content-type'].startswith('application/problem+json')
        check('Problem', r.json())
    assert tc.get(f"/v1/customers/{world['ids']['ib1']}", headers=h1).status_code == 404  # không phải khách
    assert tc.get('/v1/customers/999999', headers=h1).status_code == 404
    assert tc.get('/v1/customers').status_code == 401


def test_ib_scope(make_client, world):
    tc, i = make_client(), world['ids']
    ids = lambda name: sorted(x['id'] for x in tc.get('/v1/customers', headers=bearer(tc, name)).json()['items'])  # noqa: E731
    assert ids('ib1') == sorted([i['c1'], i['c4']])  # của mình và của cấp dưới ib2
    assert ids('ib2') == [i['c1']]
    assert ids('ib3') == [i['c2']]
    assert len(ids('admin')) == 4 and len(ids('manager')) == 4
    # tấn công: ib đọc ib khác / khách ngoài cây
    assert tc.get(f"/v1/customers/{i['c2']}", headers=bearer(tc, 'ib1')).status_code == 404
    assert tc.get(f"/v1/customers/{i['c1']}", headers=bearer(tc, 'ib3')).status_code == 404
    assert tc.get(f"/v1/customers/{i['c4']}", headers=bearer(tc, 'ib2')).status_code == 404  # c4 của ib1 (cấp trên), ib2 không thấy
    assert tc.get(f"/v1/customers/{i['c3']}", headers=bearer(tc, 'ib1')).status_code == 404  # khách không IB
    assert tc.get(f"/v1/customers/{i['c1']}", headers=bearer(tc, 'ib1')).status_code == 200
    assert tc.get(f"/v1/customers/{i['c3']}", headers=bearer(tc, 'manager')).status_code == 200


def test_search_and_paging(make_client, world):
    tc = make_client()
    h = bearer(tc, 'admin')
    r = tc.get('/v1/customers', params={'q': 'C1'}, headers=h).json()
    assert [x['email'] for x in r['items']] == ['c1@example.com']
    assert tc.get('/v1/customers', params={'q': '%'}, headers=h).json()['total'] == 0  # ký tự đại diện bị thoát
    assert tc.get('/v1/customers', params={'q': "x' OR 1=1 --"}, headers=h).json()['total'] == 0
    p1 = tc.get('/v1/customers', params={'page': 1, 'page_size': 3}, headers=h).json()
    p2 = tc.get('/v1/customers', params={'page': 2, 'page_size': 3}, headers=h).json()
    assert p1['total'] == 4 and len(p1['items']) == 3 and len(p2['items']) == 1
    assert tc.get('/v1/customers', params={'page_size': 500}, headers=h).status_code == 422
    assert tc.get('/v1/customers', params={'page': 0}, headers=h).status_code == 422


def test_create_customer(make_client, world):
    tc, i, eng = make_client(), world['ids'], world['engine']
    r = tc.post('/v1/customers', json=new_customer(), headers=bearer(tc, 'ib2'))
    assert r.status_code == 201, r.text
    c = r.json()
    check('Customer', c)
    assert c['ib_user_id'] == i['ib2'] and c['kyc_status'] == 'none'
    with eng.connect() as cn:
        assert cn.execute(text("SELECT role FROM users WHERE id = :i"), {'i': c['id']}).scalar() == 'client'
        assert cn.execute(text("SELECT COUNT(*) FROM ledger_accounts WHERE owner_user_id = :i AND kind = 'client_cash' AND currency = 'USD'"), {'i': c['id']}).scalar() == 1
        assert cn.execute(text("SELECT COUNT(*) FROM trading_accounts WHERE user_id = :i AND currency = 'USD'"), {'i': c['id']}).scalar() == 1
        a = cn.execute(text("SELECT action, actor_user_id FROM audit_log WHERE action = 'customer.create' AND entity_id = :i"), {'i': str(c['id'])}).first()
        assert a and a[1] == i['ib2']
    # khách mới đăng nhập được, thấy tài khoản giao dịch của mình
    me = tc.get('/v1/me', headers={'Authorization': 'Bearer ' + tc.post('/v1/auth/login', json={'email': 'new@example.com', 'password': 'Passw0rd!new'}).json()['access_token']})
    assert me.json()['accounts'][0]['currency'] == 'USD'
    # email trùng (không phân biệt hoa thường) -> 409 Problem
    r = tc.post('/v1/customers', json=new_customer('NEW@example.com'), headers=bearer(tc, 'admin'))
    assert r.status_code == 409 and r.json()['code'] == 'email_exists' and r.headers['content-type'].startswith('application/problem+json')
    check('Problem', r.json())
    # ib cố gắn khách cho IB ngoài cây hoặc cùng cấp -> 403; gắn cho cấp dưới -> ok
    assert tc.post('/v1/customers', json=new_customer('a@example.com', ib_user_id=i['ib3']), headers=bearer(tc, 'ib1')).status_code == 403
    assert tc.post('/v1/customers', json=new_customer('b@example.com', ib_user_id=i['ib1']), headers=bearer(tc, 'ib2')).status_code == 403
    r = tc.post('/v1/customers', json=new_customer('c@example.com', ib_user_id=i['ib2']), headers=bearer(tc, 'ib1'))
    assert r.status_code == 201 and r.json()['ib_user_id'] == i['ib2']
    # admin: không IB hoặc IB chỉ định; ib_user_id không phải nút IB -> 422
    assert tc.post('/v1/customers', json=new_customer('d@example.com'), headers=bearer(tc, 'admin')).json()['ib_user_id'] is None
    assert tc.post('/v1/customers', json=new_customer('e@example.com', ib_user_id=i['c1']), headers=bearer(tc, 'admin')).status_code == 422
    # client không được tạo; đầu vào sai 422
    assert tc.post('/v1/customers', json=new_customer('f@example.com'), headers=bearer(tc, 'c1')).status_code == 403
    assert tc.post('/v1/customers', json={'email': 'bad', 'full_name': 'x', 'password': 'short'}, headers=bearer(tc, 'admin')).status_code == 422
    assert tc.post('/v1/customers', json=new_customer('g@example.com', password='1234567'), headers=bearer(tc, 'admin')).status_code == 422
    assert_ledger_ok(eng)


def test_ib_tree(make_client, world):
    tc, i = make_client(), world['ids']
    t = tc.get('/v1/ib/tree', headers=bearer(tc, 'ib1')).json()
    check('IbNode', t[0])
    assert [(n['user_id'], n['depth'], n['rebate_per_lot'], n['client_count']) for n in t] == \
        [(i['ib1'], 0, '5.00000000', 1), (i['ib2'], 1, '3.00000000', 1)]
    assert t[0]['parent_user_id'] is None and t[1]['parent_user_id'] == i['ib1']
    t3 = tc.get('/v1/ib/tree', headers=bearer(tc, 'ib3')).json()
    assert [n['user_id'] for n in t3] == [i['ib3']]  # không thấy cây khác
    t2 = tc.get('/v1/ib/tree', headers=bearer(tc, 'ib2')).json()
    assert [n['user_id'] for n in t2] == [i['ib2']] and t2[0]['parent_user_id'] is None  # không lộ cha
    ta = tc.get('/v1/ib/tree', headers=bearer(tc, 'admin')).json()
    assert {n['user_id']: n['depth'] for n in ta} == {i['ib1']: 0, i['ib2']: 1, i['ib3']: 0}
    assert tc.get('/v1/ib/tree', headers=bearer(tc, 'c1')).json() == []


def test_closure_three_tiers_and_invariants(world):
    eng, i = world['engine'], world['ids']
    with eng.begin() as c:
        for n in ('t1', 't2', 't3', 't4'):
            c.execute(text("INSERT INTO users (email, password_hash, full_name, role) VALUES (:e, 'x', :n, 'ib')"), {'e': f'{n}@x.com', 'n': n})
        u = {r[1]: r[0] for r in c.execute(text("SELECT id, full_name FROM users WHERE full_name LIKE 't_'"))}
    with eng.begin() as c:
        c.execute(text("UPDATE platform_settings SET value = '20' WHERE `key` = 'ib_max_rebate_per_lot'"))  # test cần rebate 10 > trần mặc định 6
    with Session(eng) as s, s.begin():
        add_ib_node(s, u['t1'], None, '10')
        add_ib_node(s, u['t2'], u['t1'], '6')
        add_ib_node(s, u['t3'], u['t2'], '2')
    with eng.connect() as c:
        rows = {(a, d): dep for a, d, dep in c.execute(text('SELECT ancestor_id, descendant_id, depth FROM ib_closure WHERE ancestor_id IN :x').bindparams(
            __import__('sqlalchemy').bindparam('x', expanding=True)), {'x': [u['t1'], u['t2'], u['t3']]})}
    t1, t2, t3 = u['t1'], u['t2'], u['t3']
    assert rows == {(t1, t1): 0, (t2, t2): 0, (t3, t3): 0, (t1, t2): 1, (t2, t3): 1, (t1, t3): 2}
    # bất biến: rebate con > cha bị từ chối và KHÔNG để lại dòng nào
    before = _count(eng, 'ib_closure'), _count(eng, 'ib_nodes')
    with pytest.raises(ApiError) as e, Session(eng) as s, s.begin():
        add_ib_node(s, u['t4'], t3, '3')
    assert e.value.status == 422 and e.value.code == 'invalid_ib_tree'
    assert (_count(eng, 'ib_closure'), _count(eng, 'ib_nodes')) == before
    with pytest.raises(ApiError) as e, Session(eng) as s, s.begin():  # nâng rebate cha thấp hơn con
        set_rebate(s, t2, '1')
    assert e.value.code == 'invalid_ib_tree'
    with pytest.raises(ApiError) as e, Session(eng) as s, s.begin():  # nút trùng
        add_ib_node(s, t3, t2, '1')
    assert e.value.status == 409
    with pytest.raises(ApiError) as e, Session(eng) as s, s.begin():  # cha không tồn tại
        add_ib_node(s, u['t4'], 999999, '1')
    assert e.value.code == 'invalid_ib_tree'
    with pytest.raises(ApiError) as e, Session(eng) as s, s.begin():  # không phải vai trò ib
        add_ib_node(s, i['c3'], None, '1')
    assert e.value.code == 'invalid_ib_tree'
    with Session(eng) as s, s.begin():
        set_rebate(s, t2, '7')
        add_ib_node(s, u['t4'], t3, '2')


def _count(eng, t):
    with eng.connect() as c:
        return c.execute(text(f'SELECT COUNT(*) FROM {t}')).scalar()


def _tree3(w):
    """IB 3 tầng a(rebate 5) > b(3) > c(1.23456789), khách k dưới c; trả về (user ids, id giao dịch đóng)."""
    eng = w['engine']
    with eng.begin() as c:
        for n, r in (('ia', 'ib'), ('ib_', 'ib'), ('ic', 'ib'), ('kk', 'client')):
            c.execute(text("INSERT INTO users (email, password_hash, full_name, role) VALUES (:e, 'x', :n, :r)"), {'e': f'{n}@y.com', 'n': n, 'r': r})
        u = {r[1]: r[0] for r in c.execute(text("SELECT id, full_name FROM users WHERE email LIKE '%@y.com'"))}
    with Session(eng) as s, s.begin():
        add_ib_node(s, u['ia'], None, '5')
        add_ib_node(s, u['ib_'], u['ia'], '3')
        add_ib_node(s, u['ic'], u['ib_'], '1.23456789')
    with eng.begin() as c:
        c.execute(text('INSERT INTO client_profiles (user_id, ib_user_id) VALUES (:u, :i)'), {'u': u['kk'], 'i': u['ic']})
        c.execute(text("INSERT INTO trading_accounts (user_id, currency) VALUES (:u, 'USD')"), {'u': u['kk']})
        aid = c.execute(text('SELECT id FROM trading_accounts WHERE user_id = :u'), {'u': u['kk']}).scalar()
        c.execute(text("INSERT INTO instruments (symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, price_source, source_symbol) "
                       "VALUES ('XAU-USD', 'Gold', 'metal', 100, 0.01, 2, 0.05, 0.025, 'sim', 'X')"))
        iid = c.execute(text('SELECT id FROM instruments')).scalar()
        c.execute(text("INSERT INTO positions (account_id, instrument_id, side, qty, entry_price, margin_used, status, closed_at, close_price, close_reason, realized_pnl) "
                       "VALUES (:a, :i, 'buy', 2.5, 2000, 100, 'closed', UTC_TIMESTAMP(3), 2010, 'manual', 0)"), {'a': aid, 'i': iid})
        pid = c.execute(text('SELECT id FROM positions')).scalar()
        c.execute(text("INSERT INTO trades (position_id, kind, qty, price, fee) VALUES (:p, 'close', 2.5, 2010, 20)"), {'p': pid})  # phí thực thu 20 >= tổng hoa hồng 12.5
        c.execute(text("INSERT INTO trades (position_id, kind, qty, price) VALUES (:p, 'close', 0.5, 2010)"), {'p': pid})
        tids = [r[0] for r in c.execute(text('SELECT id FROM trades ORDER BY id'))]
    return u, tids


def test_commissions_three_tiers_by_hand(make_client, world):
    eng = world['engine']
    u, (t1, t2) = _tree3(world)
    with Session(eng) as s, s.begin():
        accrue_commissions(s, t1)
    # lots 2.5: ic = 1.23456789*2.5 = 3.086419725 -> 3.08641972 (HALF_EVEN: ...9725 -> chữ số 8 là 2, phần dư 5 đúng -> giữ chẵn 2)
    # ib_ = 3*2.5 - 3.08641972 = 4.41358028 ; ia = 5*2.5 - 7.5 = 5.0 ; tổng = 12.5
    def rows(t):
        with eng.connect() as c:
            return {r[0]: (Decimal(r[1]), Decimal(r[2])) for r in c.execute(text('SELECT ib_user_id, rate, amount FROM commissions WHERE trade_id = :t'), {'t': t})}
    exp = {u['ic']: (Decimal('1.23456789'), Decimal('3.08641972')), u['ib_']: (Decimal('1.76543211'), Decimal('4.41358028')),
           u['ia']: (Decimal('2'), Decimal('5.00000000'))}
    assert rows(t1) == exp
    assert sum(a for _, a in rows(t1).values()) == Decimal('12.5')
    # tính lại không trả hai lần
    with Session(eng) as s, s.begin():
        accrue_commissions(s, t1)
        accrue_commissions(s, t1)
    assert rows(t1) == exp and _count(eng, 'commissions') == 3
    # lots 0.5 với rebate khiến một cấp = 0: đổi rebate b = c -> dòng 0 bị bỏ
    with Session(eng) as s, s.begin():
        set_rebate(s, u['ib_'], '1.23456789')
        accrue_commissions(s, t2)
    r2 = rows(t2)
    assert u['ib_'] not in r2 and r2[u['ic']][1] == Decimal('0.61728394') and r2[u['ia']][1] == Decimal('1.88271606')  # 5*0.5 - 0.61728394
    # API: chỉ thấy hoa hồng của chính mình
    tc = make_client()
    with eng.begin() as c:
        c.execute(text("UPDATE users SET password_hash = (SELECT password_hash FROM (SELECT password_hash FROM users WHERE id = 1) q) WHERE email LIKE '%@y.com'"))
    ha = {'Authorization': 'Bearer ' + tc.post('/v1/auth/login', json={'email': 'ia@y.com', 'password': USER_PW}).json()['access_token']}
    page = tc.get('/v1/ib/commissions', headers=ha).json()
    check('CommissionPage', page)
    assert page['total'] == 2 and {x['trade_id'] for x in page['items']} == {t1, t2}
    assert {x['amount'] for x in page['items']} == {'5.00000000', '1.88271606'}
    assert tc.get('/v1/ib/commissions', params={'from': '2999-01-01'}, headers=ha).json()['total'] == 0
    assert tc.get('/v1/ib/commissions', params={'from': '2000-01-01', 'to': '2999-01-01'}, headers=ha).json()['total'] == 2
    assert tc.get('/v1/ib/commissions', params={'to': '2000-01-01'}, headers=ha).json()['total'] == 0
    assert tc.get('/v1/ib/commissions', headers=bearer(tc, 'admin')).json()['total'] == 0  # admin cũng chỉ thấy của mình
    assert tc.get('/v1/ib/commissions', headers=bearer(tc, 'ib1')).json()['items'] == []
    assert tc.get('/v1/ib/commissions', params={'from': 'bad'}, headers=ha).status_code == 422


def test_accrue_no_ib_or_missing(world):
    eng = world['engine']
    with Session(eng) as s, s.begin():
        with pytest.raises(LookupError):
            accrue_commissions(s, 12345)
