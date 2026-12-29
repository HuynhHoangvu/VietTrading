"""Nạp/rút, sổ cái, số dư. MySQL+Redis thật; sau MỌI test kiểm bất biến sổ cái."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pytest
from sqlalchemy import text

from test_api_access import add_user
from test_api_crm_env import acct, assert_ledger_ok, bearer as _bearer, check, infra, login, make_client, world  # noqa: F401


@pytest.fixture(autouse=True)
def _ledger_invariant(world):
    yield
    assert_ledger_ok(world['engine'])


def bearer(tc, name):  # đăng nhập một lần mỗi người mỗi client (tránh chạm giới hạn đăng nhập)
    c = tc.__dict__.setdefault('_tok', {})
    if name not in c:
        c[name] = _bearer(tc, name)
    return c[name]


def drop_idem(tc):
    """Mô phỏng mất khoá idempotency trong Redis; giữ fam:/deny: để phiên đăng nhập còn hiệu lực."""
    r = tc.app.state.redis
    for k in r.scan_iter('idem:*'):
        r.delete(k)


def H(tc, name, key):
    return {**bearer(tc, name), 'Idempotency-Key': key}


def req(tc, name, kind, amount, key, account=None, w=None):
    return tc.post('/v1/funding-requests', json={'account_id': account or acct(w, name), 'kind': kind, 'amount': amount}, headers=H(tc, name, key))


def decide(tc, who, rid, decision='approve', key='dec-0000001', reason=None):
    body = {'decision': decision, **({'reason': reason} if reason else {})}
    return tc.post(f'/v1/funding-requests/{rid}/decision', json=body, headers=H(tc, who, key))


def balance(tc, name, w):
    r = tc.get('/v1/ledger/balance', params={'account_id': acct(w, name)}, headers=bearer(tc, name))
    assert r.status_code == 200, r.text
    check('AccountSummary', r.json())
    return r.json()


def fund(tc, w, name, amount, who='manager'):
    r = req(tc, name, 'deposit', amount, f'dep-{name}-{amount}', w=w)
    assert r.status_code == 201
    assert decide(tc, who, r.json()['id'], key=f'dec-{name}-{amount}').status_code == 200


def test_lifecycle_and_hand_balance(make_client, world):
    tc, eng = make_client(), world['engine']
    r = req(tc, 'c1', 'deposit', '1000.50', 'dep-key-0001', w=world)
    assert r.status_code == 201
    fr = r.json()
    check('FundingRequest', fr)
    assert fr['status'] == 'pending' and fr['amount'] == '1000.50000000' and fr['decided_at'] is None
    assert balance(tc, 'c1', world)['balance'] == '0.00000000'  # chưa duyệt chưa có tiền
    d = decide(tc, 'manager', fr['id'])
    assert d.status_code == 200
    check('FundingRequest', d.json())
    assert d.json()['status'] == 'completed' and d.json()['decided_at']
    b = balance(tc, 'c1', world)
    assert (b['balance'], b['equity'], b['margin_used'], b['free_margin'], b['unrealized_pnl'], b['margin_level']) == \
        ('1000.50000000', '1000.50000000', '0.00000000', '1000.50000000', '0.00000000', None)
    # rút 400.25 -> 600.25
    w1 = req(tc, 'c1', 'withdrawal', '400.25', 'wd-key-0001', w=world).json()
    assert decide(tc, 'admin', w1['id'], key='dec-wd-01').json()['status'] == 'completed'
    assert balance(tc, 'c1', world)['balance'] == '600.25000000'
    # sao kê: 2 dòng, mới nhất trước, khớp tay
    e = tc.get('/v1/ledger/entries', params={'account_id': acct(world, 'c1')}, headers=bearer(tc, 'c1')).json()
    check('LedgerPage', e)
    assert [(x['kind'], x['amount']) for x in e['items']] == [('withdrawal', '-400.25000000'), ('deposit', '1000.50000000')] and e['total'] == 2
    assert tc.get('/v1/ledger/entries', params={'account_id': acct(world, 'c1'), 'page_size': 1, 'page': 2}, headers=bearer(tc, 'c1')).json()['items'][0]['kind'] == 'deposit'
    # nền tảng: clearing = -(1000.50 - 400.25)
    with eng.connect() as c:
        assert c.execute(text("SELECT SUM(e.amount) FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.ledger_account_id WHERE a.kind = 'platform_clearing'")).scalar() == Decimal('-600.25')
        assert c.execute(text('SELECT COUNT(*) FROM ledger_transactions')).scalar() == 2
        acts = {r[0] for r in c.execute(text("SELECT action FROM audit_log WHERE entity_type = 'funding_request'"))}
    assert {'funding.create', 'funding.approve'} <= acts
    # danh sách theo phạm vi và lọc trạng thái
    lst = tc.get('/v1/funding-requests', headers=bearer(tc, 'c1')).json()
    check('FundingPage', lst)
    assert lst['total'] == 2 and all(x['user_id'] == world['ids']['c1'] for x in lst['items'])
    assert tc.get('/v1/funding-requests', params={'status': 'pending'}, headers=bearer(tc, 'c1')).json()['total'] == 0
    assert tc.get('/v1/funding-requests', params={'status': 'bogus'}, headers=bearer(tc, 'c1')).status_code == 422


def test_reject_flow(make_client, world):
    tc = make_client()
    fr = req(tc, 'c1', 'deposit', '50', 'dep-key-0002', w=world).json()
    assert decide(tc, 'manager', fr['id'], 'reject').status_code == 422  # thiếu lý do
    r = decide(tc, 'manager', fr['id'], 'reject', key='dec-0000002', reason='KYC chưa đạt')
    assert r.json()['status'] == 'rejected' and r.json()['reject_reason'] == 'KYC chưa đạt'
    assert balance(tc, 'c1', world)['balance'] == '0.00000000'
    p = decide(tc, 'manager', fr['id'], key='dec-0000003')  # đã cuối, không chuyển tiếp
    assert p.status_code == 409 and p.json()['code'] == 'invalid_transition'
    check('Problem', p.json())
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT COUNT(*) FROM ledger_transactions')).scalar() == 0


def test_validation_and_scope(make_client, world):
    tc = make_client()
    for bad in ('0', '-5', '1e3', 'abc', '1.123456789', '', '1' * 20):
        assert req(tc, 'c1', 'deposit', bad, 'bad-key-0001', w=world).status_code == 422, bad
    assert tc.post('/v1/funding-requests', json={'account_id': acct(world, 'c1'), 'kind': 'deposit', 'amount': 5}, headers=H(tc, 'c1', 'num-key-0001')).status_code == 422  # số, không phải chuỗi
    assert req(tc, 'c1', 'transfer', '5', 'bad-key-0002', w=world).status_code == 422
    # tấn công: tạo/đọc cho tài khoản của người khác
    assert req(tc, 'c1', 'deposit', '5', 'x-key-00001', account=acct(world, 'c2')).status_code == 403
    assert req(tc, 'ib1', 'deposit', '5', 'x-key-00002', account=acct(world, 'c4')).status_code == 403
    assert req(tc, 'c1', 'deposit', '5', 'x-key-00003', account=99999).status_code == 404
    for who in ('c1', 'ib3', 'ib2'):  # ib2 là cấp DƯỚI c4 -> không thấy; ib3 ngoài cây
        assert tc.get('/v1/ledger/balance', params={'account_id': acct(world, 'c4')}, headers=bearer(tc, who)).status_code in (403,)
        assert tc.get('/v1/ledger/entries', params={'account_id': acct(world, 'c4')}, headers=bearer(tc, who)).status_code == 403
    assert tc.get('/v1/ledger/balance', params={'account_id': acct(world, 'c4')}, headers=bearer(tc, 'ib1')).status_code == 200  # ib1 là cha
    assert tc.get('/v1/ledger/balance', params={'account_id': acct(world, 'c4')}, headers=bearer(tc, 'manager')).status_code == 200
    assert tc.get('/v1/ledger/balance', headers=bearer(tc, 'c1')).status_code == 422
    fr = req(tc, 'c4', 'deposit', '5', 'dep-key-0004', w=world).json()
    assert tc.get('/v1/funding-requests', headers=bearer(tc, 'c1')).json()['total'] == 0  # không thấy yêu cầu người khác
    assert [x['id'] for x in tc.get('/v1/funding-requests', headers=bearer(tc, 'ib1')).json()['items']] == [fr['id']]
    assert tc.get('/v1/funding-requests', headers=bearer(tc, 'ib3')).json()['total'] == 0
    assert tc.get('/v1/funding-requests').status_code == 401
    # thiếu Idempotency-Key -> 422; GET không cần khoá
    r = tc.post('/v1/funding-requests', json={'account_id': acct(world, 'c1'), 'kind': 'deposit', 'amount': '5'}, headers=bearer(tc, 'c1'))
    assert r.status_code == 422 and r.json()['code'] == 'idempotency_key_required'


def test_approval_authorization(make_client, world):
    tc = make_client()
    fr = req(tc, 'c1', 'deposit', '100', 'dep-key-0005', w=world).json()
    for who in ('c1', 'c2', 'ib1'):
        r = decide(tc, who, fr['id'], key=f'dec-{who}-0001')
        assert r.status_code == 403 and r.json()['code'] == 'forbidden_role'
    # tự duyệt: admin có tài khoản riêng
    a = req(tc, 'admin', 'deposit', '100', 'dep-adm-001', w=world).json()
    r = decide(tc, 'admin', a['id'], key='dec-self-001')
    assert r.status_code == 403 and r.json()['code'] == 'self_approval_forbidden'
    assert decide(tc, 'admin', a['id'], 'reject', key='dec-self-002', reason='x').status_code == 403  # tự từ chối cũng cấm
    assert tc.get('/v1/funding-requests', params={'status': 'pending'}, headers=bearer(tc, 'admin')).json()['total'] == 2
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT COUNT(*) FROM ledger_transactions')).scalar() == 0
        assert c.execute(text("SELECT COUNT(*) FROM audit_log WHERE action = 'funding.decision_denied'")).scalar() == 2
    assert decide(tc, 'admin2', a['id'], key='dec-adm2-001').status_code == 200  # admin khác duyệt được
    assert decide(tc, 'manager', 99999, key='dec-nf-00001').status_code == 404
    assert tc.post(f"/v1/funding-requests/{fr['id']}/decision", json={'decision': 'maybe'}, headers=H(tc, 'manager', 'dec-bad-0001')).status_code == 422


def test_withdrawal_limits(make_client, world):
    tc, eng = make_client(), world['engine']
    assert req(tc, 'c1', 'withdrawal', '1', 'wd-key-0010', w=world).status_code == 422  # không có tiền
    fund(tc, world, 'c1', '1000')
    r = req(tc, 'c1', 'withdrawal', '1000.00000001', 'wd-key-0011', w=world)
    assert r.status_code == 422 and r.json()['code'] == 'insufficient_balance'
    check('Problem', r.json())
    # yêu cầu rút đang chờ giữ chỗ
    w1 = req(tc, 'c1', 'withdrawal', '600', 'wd-key-0012', w=world)
    assert w1.status_code == 201
    assert req(tc, 'c1', 'withdrawal', '500', 'wd-key-0013', w=world).status_code == 422
    assert req(tc, 'c1', 'withdrawal', '400', 'wd-key-0014', w=world).status_code == 201
    # số dư bị rút bớt bên ngoài sau khi yêu cầu được tạo -> duyệt bị từ chối, trạng thái giữ pending, số dư không âm
    with eng.begin() as c:
        cash = c.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id = :u AND kind = 'client_cash'"), {'u': world['ids']['c1']}).scalar()
        clr = c.execute(text("SELECT id FROM ledger_accounts WHERE kind = 'platform_clearing'")).scalar()
        c.execute(text("INSERT INTO ledger_transactions (idempotency_key, kind) VALUES ('adj-test-1', 'adjustment')"))
        t = c.execute(text("SELECT id FROM ledger_transactions WHERE idempotency_key = 'adj-test-1'")).scalar()
        c.execute(text("INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount) VALUES (:t, :a, -800), (:t, :b, 800)"), {'t': t, 'a': cash, 'b': clr})
    r = decide(tc, 'manager', w1.json()['id'], key='dec-wd-over1')
    assert r.status_code == 422 and r.json()['code'] == 'insufficient_balance'
    assert balance(tc, 'c1', world)['balance'] == '200.00000000'
    assert tc.get('/v1/funding-requests', params={'status': 'pending'}, headers=bearer(tc, 'manager')).json()['total'] == 2
    assert decide(tc, 'manager', w1.json()['id'], 'reject', key='dec-wd-rej01', reason='thiếu tiền').json()['status'] == 'rejected'


def test_free_margin_with_open_position(make_client, world):
    tc, eng = make_client(), world['engine']
    fund(tc, world, 'c1', '1000')
    with eng.begin() as c:
        c.execute(text("INSERT INTO instruments (symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, price_source, source_symbol) "
                       "VALUES ('XAU-USD', 'Gold', 'metal', 100, 0.01, 2, 0.05, 0.025, 'sim', 'X')"))
        c.execute(text("INSERT INTO positions (account_id, instrument_id, side, qty, entry_price, margin_used) "
                       "SELECT :a, id, 'buy', 1, 2000, 100 FROM instruments"), {'a': acct(world, 'c1')})
    b = balance(tc, 'c1', world)
    assert (b['balance'], b['margin_used'], b['equity'], b['free_margin'], b['margin_level']) == \
        ('1000.00000000', '100.00000000', '1000.00000000', '900.00000000', '1000.00000000')  # 1000/100*100 = 1000%
    r = req(tc, 'c1', 'withdrawal', '900.00000001', 'wd-key-0020', w=world)
    assert r.status_code == 422 and r.json()['code'] == 'insufficient_margin'  # có ký quỹ đang giữ
    assert req(tc, 'c1', 'withdrawal', '900', 'wd-key-0021', w=world).status_code == 201


def test_idempotent_create(make_client, world):
    tc, eng = make_client(), world['engine']
    a = req(tc, 'c1', 'deposit', '10', 'idem-key-001', w=world)
    b = req(tc, 'c1', 'deposit', '10', 'idem-key-001', w=world)
    assert a.status_code == 201 and b.status_code == 200 and a.json() == b.json() and b.headers['idempotent-replayed'] == 'true'
    # Redis mất khoá: chặn tầng DB (uq_fr_idem) vẫn không nhân đôi
    drop_idem(tc)
    c = req(tc, 'c1', 'deposit', '10', 'idem-key-001', w=world)
    assert c.status_code == 200 and c.json()['id'] == a.json()['id']
    drop_idem(tc)
    assert req(tc, 'c1', 'deposit', '11', 'idem-key-001', w=world).status_code == 422  # cùng khoá khác nội dung
    assert req(tc, 'c1', 'deposit', '10', 'idem-key-001', w=world, account=acct(world, 'c1')).status_code == 200
    with eng.connect() as cn:
        assert cn.execute(text('SELECT COUNT(*) FROM funding_requests')).scalar() == 1
    # gọi lại duyệt cùng khoá: không ghi lại
    fid = a.json()['id']
    d1, d2 = decide(tc, 'manager', fid, key='dec-same-001'), decide(tc, 'manager', fid, key='dec-same-001')
    assert d1.status_code == 200 and d2.status_code == 200 and d2.headers['idempotent-replayed'] == 'true' and d1.json() == d2.json()
    drop_idem(tc)
    assert decide(tc, 'manager', fid, key='dec-same-001').status_code == 409  # mất khoá Redis: máy trạng thái vẫn chặn
    with eng.connect() as cn:
        assert cn.execute(text('SELECT COUNT(*) FROM ledger_transactions')).scalar() == 1
    assert balance(tc, 'c1', world)['balance'] == '10.00000000'


def test_concurrent_approvals_write_once(make_client, world):
    tc, eng = make_client(), world['engine']
    fr = req(tc, 'c1', 'deposit', '250', 'dep-key-0030', w=world).json()
    h = [H(tc, 'manager', 'dec-par-0001'), H(tc, 'admin2', 'dec-par-0002'), H(tc, 'admin', 'dec-par-0003'), H(tc, 'manager', 'dec-par-0004')]

    def go(hd):
        return tc.post(f"/v1/funding-requests/{fr['id']}/decision", json={'decision': 'approve'}, headers=hd).status_code
    with ThreadPoolExecutor(4) as ex:
        codes = sorted(ex.map(go, h))
    assert codes == [200, 409, 409, 409], codes
    with eng.connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM ledger_transactions WHERE idempotency_key LIKE 'funding:%'")).scalar() == 1
        assert c.execute(text('SELECT COUNT(*) FROM ledger_entries')).scalar() == 2
    assert balance(tc, 'c1', world)['balance'] == '250.00000000'


def test_concurrent_withdrawals_never_overdraw(make_client, world):
    tc, eng = make_client(), world['engine']
    fund(tc, world, 'c1', '100')
    # 6 yêu cầu rút 40 song song: tối đa 2 được tạo (80 <= 100), phần còn lại bị từ chối
    def go(i):
        return req(tc, 'c1', 'withdrawal', '40', f'wd-par-{i:04d}', w=world).status_code
    with ThreadPoolExecutor(6) as ex:
        codes = list(ex.map(go, range(6)))
    assert codes.count(201) == 2 and codes.count(422) == 4, codes
    ids = [x['id'] for x in tc.get('/v1/funding-requests', params={'status': 'pending'}, headers=bearer(tc, 'manager')).json()['items']]
    assert len(ids) == 2

    def ap(i):
        return decide(tc, 'manager', ids[i], key=f'dec-wp-{i:04d}').status_code
    with ThreadPoolExecutor(2) as ex:
        assert list(ex.map(ap, range(2))) == [200, 200]
    assert balance(tc, 'c1', world)['balance'] == '20.00000000'


def test_account_summary_missing_ledger_account(make_client, world):
    tc = make_client()
    b = balance(tc, 'c3', world)  # chưa có client_cash vẫn trả 0
    assert b['balance'] == '0.00000000' and b['margin_level'] is None


def test_finance_and_branch_manager_decide_within_grant(make_client, world):
    """Quyền funding.decide lấy từ role_permissions: kế toán duyệt dưới ngưỡng, giám đốc chi nhánh chỉ duyệt khách trong phạm vi."""
    add_user(world, 'fin', 'finance', 40)
    add_user(world, 'bm', 'branch_manager', 41)
    add_user(world, 'aud', 'auditor', 42)
    tc = make_client()
    small = req(tc, 'c1', 'deposit', '100', 'dep-fin-0001', w=world).json()
    large = req(tc, 'c1', 'deposit', '10000.01', 'dep-fin-0002', w=world).json()
    assert decide(tc, 'aud', small['id'], key='dec-aud-0001').json()['code'] == 'forbidden_role'
    assert decide(tc, 'bm', small['id'], key='dec-bm-00001').json()['code'] == 'forbidden_scope'  # khách không thuộc chi nhánh
    assert decide(tc, 'fin', small['id'], key='dec-fin-0001').status_code == 200
    r = decide(tc, 'fin', large['id'], key='dec-fin-0002')
    assert r.status_code == 403 and r.json()['code'] == 'four_eyes_required'
    assert decide(tc, 'manager', large['id'], key='dec-mgr-0002').status_code == 200
