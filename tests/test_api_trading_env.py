"""Hạ tầng test cho services/api/trading: tái dùng MySQL 8.4 + Redis của gói B (test_api_core_env), thêm hợp đồng, tài khoản, nạp tiền, kiểm sổ cái."""
from decimal import Decimal
from pathlib import Path

import pytest
import redis as redis_lib
import yaml
from jsonschema import Draft202012Validator
from sqlalchemy import text

from libs.finance import ledger as fled
from services.api.trading.prices import FakePriceProvider
from test_api_core_env import bearer, infra, make_client, world  # noqa: F401

EXTRA = ['orders', 'positions', 'trades', 'commissions', 'ledger_entries', 'ledger_transactions', 'ledger_accounts', 'instruments',
         'candles', 'signals']
SPEC = yaml.safe_load((Path(__file__).parent.parent / 'contracts' / 'openapi.yaml').read_text(encoding='utf-8'))
D = Decimal


def _nullable(x):
    """OpenAPI 3.0 `nullable: true` -> JSON Schema 2020-12."""
    if isinstance(x, dict):
        x = {k: _nullable(v) for k, v in x.items()}
        if x.get('nullable') and 'type' in x:
            x['type'] = [x['type'], 'null']
            if 'enum' in x:
                x['enum'] = x['enum'] + [None]
        return x
    if isinstance(x, list):
        return [_nullable(v) for v in x]
    return x


COMP = _nullable(SPEC['components'])


def check(name, data):
    Draft202012Validator({'$ref': f'#/components/schemas/{name}', 'components': COMP}).validate(data)


def check_list(name, data):
    Draft202012Validator({'type': 'array', 'items': {'$ref': f'#/components/schemas/{name}'}, 'components': COMP}).validate(data)


# (symbol, contract_size, margin_rate, commission_per_lot, status)
INSTR = [('XAU-USD', '100', '0.05', '3', 'active'), ('TST-USD', '10', '0.1', '0', 'active'), ('HLT-USD', '1', '0.1', '0', 'halted')]


@pytest.fixture
def tw(world):
    """world + hợp đồng XAU-USD (contract 100, ký quỹ 5%, phí 3/lot), TST-USD (contract 10, 10%, phí 0), HLT-USD (halted);
    tài khoản giao dịch id 1..4 cho c1..c4 (c1 đã có từ world); sổ cái nền tảng."""
    eng, ids = world['engine'], world['ids']
    with eng.begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
        for t in EXTRA:
            c.execute(text(f'TRUNCATE TABLE {t}'))
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))
        for sym, cs, mr, comm, st in INSTR:
            c.execute(text("INSERT INTO instruments (symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, "
                           "commission_per_lot, price_source, source_symbol, status) VALUES (:s,:s,'metal',:cs,0.01,2,:mr,:mr,:cm,'sim',:s,:st)"),
                      {'s': sym, 'cs': cs, 'mr': mr, 'cm': comm, 'st': st})
        for n, i in (('c2', 2), ('c3', 3), ('c4', 4)):
            c.execute(text("INSERT INTO trading_accounts (id, user_id, currency, leverage) VALUES (:i,:u,'USD',20)"), {'i': i, 'u': ids[n]})
        for k in ('platform_clearing', 'platform_fees', 'platform_pnl'):
            c.execute(text('INSERT INTO ledger_accounts (owner_user_id, kind, currency) VALUES (NULL, :k, \'USD\')'), {'k': k})
    yield {**world, 'acct': {'c1': 1, 'c2': 2, 'c3': 3, 'c4': 4}}


def fund(tw, client: str, amount):
    """Nạp tiền qua sổ cái (deposit: client_cash +A, clearing -A)."""
    eng, uid = tw['engine'], tw['ids'][client]
    with eng.begin() as c:
        c.execute(text("INSERT IGNORE INTO ledger_accounts (owner_user_id, kind, currency) VALUES (:u, 'client_cash', 'USD')"), {'u': uid})
        cash = c.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id=:u AND kind='client_cash'"), {'u': uid}).scalar_one()
        clr = c.execute(text("SELECT id FROM ledger_accounts WHERE kind='platform_clearing'")).scalar_one()
        tx = fled.deposit(f'dep-{client}-{amount}', cash, clr, amount)
        tid = c.execute(text("INSERT INTO ledger_transactions (idempotency_key, kind) VALUES (:k, 'deposit')"), {'k': tx.idempotency_key}).lastrowid
        for e in tx.entries:
            c.execute(text("INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount) VALUES (:t,:a,:m)"), {'t': tid, 'a': e.account_id, 'm': e.amount})


def cash_balance(tw, client: str) -> Decimal:
    with tw['engine'].connect() as c:
        return D(c.execute(text("SELECT COALESCE(SUM(e.amount),0) FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.ledger_account_id "
                                "WHERE a.kind='client_cash' AND a.owner_user_id=:u"), {'u': tw['ids'][client]}).scalar_one())


def platform_balance(tw, kind: str) -> Decimal:
    with tw['engine'].connect() as c:
        return D(c.execute(text("SELECT COALESCE(SUM(e.amount),0) FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.ledger_account_id "
                                "WHERE a.kind=:k AND a.owner_user_id IS NULL"), {'k': kind}).scalar_one())


def assert_ledger_balanced(tw):
    """Mỗi giao dịch cân bằng (view v_unbalanced_transactions rỗng) và tổng toàn sổ = 0."""
    with tw['engine'].connect() as c:
        assert c.execute(text('SELECT COUNT(*) FROM v_unbalanced_transactions')).scalar_one() == 0
        assert D(c.execute(text('SELECT COALESCE(SUM(amount),0) FROM ledger_entries')).scalar_one()) == 0


def q(tw, sql, **kw):
    with tw['engine'].connect() as c:
        return c.execute(text(sql), kw).mappings().all()


def _no_network(path, params, timeout=3.0):
    raise ConnectionError('không gọi mạng trong test')


@pytest.fixture
def api(make_client, tw):
    tc = make_client(rl_login_ip=10000, rl_login_email=10000)
    tc.app.state.price_provider = tc.fake = FakePriceProvider()
    tc.app.state.okx_http = _no_network  # test không bao giờ gọi mạng thật; test cần OKX gán FakeOkx
    tc.tw = tw
    tc.h = {n: bearer(tc, n) for n in ('admin', 'c1', 'c2', 'c3', 'ib1', 'ib2')}
    return tc


_n = [0]


def order(api, who, account, symbol='XAU-USD', side='buy', qty='0.5', typ='market', key=None, **extra):
    _n[0] += 1
    body = {'account_id': account, 'symbol': symbol, 'side': side, 'type': typ, 'qty': qty, **extra}
    return api.post('/v1/orders', json=body, headers={**api.h[who], 'Idempotency-Key': key or f'key-{_n[0]:08d}'})


def close(api, who, pid, key=None):
    _n[0] += 1
    return api.post(f'/v1/positions/{pid}/close', headers={**api.h[who], 'Idempotency-Key': key or f'key-{_n[0]:08d}'})
