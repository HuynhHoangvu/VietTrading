"""Cặp có tiền định giá JPY: ký quỹ và lãi lỗ quy đổi sang USD theo USDJPY; thiếu giá USDJPY thì từ chối mở lệnh. Số tính tay."""
from decimal import Decimal as D

from sqlalchemy import text

from test_api_trading_env import (api, assert_ledger_balanced, bearer, cash_balance, close, fund, infra, make_client, order, q, tw, world)  # noqa: F401


def jpy(api):
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE instruments SET quote_currency='JPY' WHERE symbol='TST-USD'"))
    fund(api.tw, 'c2', '10000')
    api.h['c2'] = bearer(api, 'c2')


def test_jpy_pair_margin_and_pnl_in_usd(api):
    jpy(api)
    api.fake.set('TST-USD', '100')
    api.fake.set('USDJPY', '160')
    # mua 10 lot, contract 10, 10%: ký quỹ 10*10*100*0.1 = 1000 JPY = 6.25 USD (1/160)
    pid = order(api, 'c2', 2, symbol='TST-USD', qty='10').json()['position_id']
    assert q(api.tw, 'SELECT margin_used FROM positions WHERE id=:i', i=pid)[0]['margin_used'] == D('6.25')
    # đóng ở 110: lãi (110-100)*10*10 = 1000 JPY = 6.25 USD, phí 0
    api.fake.set('TST-USD', '110')
    assert close(api, 'c2', pid).status_code == 200
    assert cash_balance(api.tw, 'c2') == D('10006.25')
    assert_ledger_balanced(api.tw)


def test_jpy_pair_rejected_without_usdjpy_rate(api):
    jpy(api)
    api.fake.set('TST-USD', '100')
    r = order(api, 'c2', 2, symbol='TST-USD', qty='10')
    assert r.status_code == 422 and r.json()['code'] == 'price_unavailable'
