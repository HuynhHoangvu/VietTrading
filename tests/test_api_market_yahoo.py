"""Nguồn giá yahoo (trễ ~15 phút, không bid/ask, không sổ lệnh): trạng thái giá, sổ lệnh rỗng, và lệnh mô phỏng bị chặn khi giá không hợp lệ."""
from test_api_market_env import add_instr, bearer, check, use_clock  # noqa: F401
from test_api_market_env import api, infra, make_client, tw, world  # noqa: F401


def get(api, path, who='c1'):
    return api.get(path, headers=api.h[who])


def _setup(api, monkeypatch, **q):
    clk, _ = use_clock(monkeypatch, api)
    add_instr(api.tw, 'GC-TEST', tick='0.1', source='yahoo')
    api.fake.set('GC-TEST', '3604.1', ts_ms=clk.t, max_age_ms=90000, **q)
    return clk


def _row(api):
    r = get(api, '/v1/instruments')
    check('Instrument', next(i for i in r.json() if i['symbol'] == 'GC-TEST'))
    return next(i for i in r.json() if i['symbol'] == 'GC-TEST')


def test_delayed_has_price_but_no_bid_ask_and_status_delayed(api, monkeypatch):
    _setup(api, monkeypatch, status='DELAYED')
    i = _row(api)
    assert i['price_source'] == 'yahoo' and i['is_simulated'] is False
    assert i['price'] == '3604.1' and i['bid'] is None and i['ask'] is None  # không bịa spread
    assert i['price_status'] == 'DELAYED' and i['price_stale'] is False and i['mark_price'] is not None


def test_market_closed_and_disconnected_have_status_and_no_mark(api, monkeypatch):
    _setup(api, monkeypatch, status='MARKET_CLOSED', stale=True)
    i = _row(api)
    assert i['price_status'] == 'MARKET_CLOSED' and i['price_stale'] is True and i['mark_price'] is None
    api.fake.set('GC-TEST', '3604.1', stale=True, status='DISCONNECTED', max_age_ms=90000)
    assert _row(api)['price_status'] == 'DISCONNECTED'


def test_old_tick_becomes_stale_by_age(api, monkeypatch):
    clk = _setup(api, monkeypatch, status='DELAYED')
    clk.t += 91_000
    assert _row(api)['price_status'] == 'STALE'


def test_no_tick_means_disconnected(api, monkeypatch):
    _setup(api, monkeypatch)
    api.fake.clear('GC-TEST')
    assert _row(api)['price_status'] == 'DISCONNECTED'


def test_orderbook_is_empty_not_invented(api, monkeypatch):
    _setup(api, monkeypatch, status='DELAYED')
    b = get(api, '/v1/market/orderbook?symbol=GC-TEST').json()
    check('OrderBook', b)
    assert b['source'] == 'yahoo' and b['bids'] == [] and b['asks'] == [] and b['simulated'] is False
    t = get(api, '/v1/market/trades?symbol=GC-TEST').json()
    assert t['items'] == [] and t['source'] == 'yahoo'


def test_order_matching_gate_rejects_closed_stale_and_old_quotes():
    """Cổng khớp lệnh dùng is_fresh: giá MARKET_CLOSED/DISCONNECTED (stale) hoặc quá hạn max_age_ms thì không khớp; giá mới trong hạn thì khớp tại last."""
    from decimal import Decimal as D

    from services.api.trading.prices import Quote, is_fresh
    ok = Quote(D('3604.1'), D('3604.1'), 1_000_000, False, 90_000, 'DELAYED')
    assert is_fresh(ok, 1_060_000) and not is_fresh(ok, 1_100_000)
    assert not is_fresh(Quote(D('3604.1'), D('3604.1'), 1_000_000, True, 90_000, 'MARKET_CLOSED'), 1_000_001)
    assert not is_fresh(Quote(D('3604.1'), D('3604.1'), 1_000_000, True, 90_000, 'DISCONNECTED'), 1_000_001)
