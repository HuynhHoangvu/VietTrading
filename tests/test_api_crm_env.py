"""Fixture gói CRM: tái dùng MySQL+Redis Docker của gói core, dữ liệu riêng (dọn cả bảng sổ cái, TRUNCATE không kích trigger)."""
from pathlib import Path

import redis as redis_lib
import pytest
import yaml
from jsonschema import Draft202012Validator
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from services.api.crm.ib import add_ib_node
from test_api_core_env import SECRET, USER_PW, _HASH, bearer, infra, login, make_client  # noqa: F401

ALL = ['commissions', 'trades', 'positions', 'orders', 'signals', 'instruments', 'funding_requests', 'ledger_entries', 'ledger_transactions',
       'ledger_accounts', 'audit_log', 'user_totp', 'auth_tokens', 'report_runs', 'commission_periods', 'policy_changes', 'ib_closure', 'client_profiles', 'ib_nodes', 'trading_accounts', 'users']


def clean(eng):
    with eng.begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
        for t in ALL:
            c.execute(text(f'TRUNCATE TABLE {t}'))
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))
        c.execute(text("UPDATE platform_settings SET value = '6' WHERE `key` = 'ib_max_rebate_per_lot'"))
        c.execute(text("UPDATE platform_settings SET value = '10000' WHERE `key` = 'four_eyes_usd'"))


@pytest.fixture
def world(infra):
    """admin, admin2, manager; ib1(rebate 5) > ib2(3); ib3(5, cây khác); khách c1(ib2) c2(ib3) c3(không IB) c4(ib1); admin có tài khoản giao dịch riêng."""
    eng = create_engine(infra['db'])
    clean(eng)
    ids = {}
    with eng.begin() as c:
        for i, (n, r) in enumerate([('admin', 'admin'), ('admin2', 'admin'), ('manager', 'manager'), ('ib1', 'ib'), ('ib2', 'ib'), ('ib3', 'ib'),
                                    ('c1', 'client'), ('c2', 'client'), ('c3', 'client'), ('c4', 'client')], 1):
            c.execute(text('INSERT INTO users (id, email, password_hash, full_name, role) VALUES (:i, :e, :h, :n, :r)'),
                      {'i': i, 'e': f'{n}@example.com', 'h': _HASH, 'n': n.upper(), 'r': r})
            ids[n] = i
    with Session(eng) as s, s.begin():
        add_ib_node(s, ids['ib1'], None, '5')
        add_ib_node(s, ids['ib2'], ids['ib1'], '3')
        add_ib_node(s, ids['ib3'], None, '5')
    with eng.begin() as c:
        for cl, ib in [('c1', 'ib2'), ('c2', 'ib3'), ('c3', None), ('c4', 'ib1')]:
            c.execute(text('INSERT INTO client_profiles (user_id, ib_user_id) VALUES (:u, :i)'), {'u': ids[cl], 'i': ids[ib] if ib else None})
        for n in ('c1', 'c2', 'c3', 'c4', 'admin'):
            c.execute(text("INSERT INTO trading_accounts (user_id, currency) VALUES (:u, 'USD')"), {'u': ids[n]})
    redis_lib.Redis.from_url(infra['redis']).flushdb()
    w = {'ids': ids, 'engine': eng, 'infra': infra}
    yield w
    eng.dispose()


def acct(w, name):
    with w['engine'].connect() as c:
        return c.execute(text('SELECT id FROM trading_accounts WHERE user_id = :u'), {'u': w['ids'][name]}).scalar_one()


def assert_ledger_ok(eng):
    """Bất biến sổ cái: không giao dịch lệch, mọi giao dịch tổng 0 theo tiền tệ, không client_cash âm."""
    with eng.connect() as c:
        assert c.execute(text('SELECT COUNT(*) FROM v_unbalanced_transactions')).scalar() == 0
        assert c.execute(text('SELECT COUNT(*) FROM ledger_transactions t WHERE (SELECT COALESCE(SUM(amount),0) FROM ledger_entries e WHERE e.transaction_id = t.id) <> 0')).scalar() == 0
        assert c.execute(text("SELECT COUNT(*) FROM v_ledger_balances b JOIN ledger_accounts a ON a.id = b.ledger_account_id "
                              "WHERE a.kind = 'client_cash' AND b.balance < 0")).scalar() == 0


def _oas30(x):
    """OpenAPI 3.0 dùng `nullable: true`; jsonschema 2020-12 không hiểu, đổi thành type [t, 'null']."""
    if isinstance(x, dict):
        x = {k: _oas30(v) for k, v in x.items()}
        if x.pop('nullable', False) and 'type' in x:
            x['type'] = [x['type'], 'null']
        return x
    return [_oas30(v) for v in x] if isinstance(x, list) else x


SPEC = _oas30(yaml.safe_load((Path(__file__).parent.parent / 'contracts' / 'openapi.yaml').read_text(encoding='utf-8')))


def check(name, data):
    Draft202012Validator({'$ref': f'#/components/schemas/{name}', 'components': SPEC['components']}).validate(data)
