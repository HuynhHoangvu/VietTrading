"""GET /market/orderbook và /market/trades: OKX (HTTP giả bằng fixture thật, cache, giới hạn tần suất, stale/503) và mô phỏng tất định."""
from decimal import Decimal as D

import pytest

from services.api.trading import market
from test_api_market_env import BOOK, TRADES, add_instr, assert_ledger_balanced, bearer, check, use_clock  # noqa: F401
from test_api_market_env import api, infra, make_client, tw, world  # noqa: F401


def get(api, path, who='c1'):
    return api.get(path, headers=api.h[who])


def problem(r, status, code):
    assert r.status_code == status, r.text
    check('Problem', r.json())
    assert r.json()['code'] == code


# ---------- mô phỏng ----------
def test_sim_orderbook_shape_levels_mark_and_band(api, monkeypatch):
    clk, _ = use_clock(monkeypatch, api)
    api.fake.set('XAU-USD', '2000', '2000.5', ts_ms=clk.t)
    r = get(api, '/v1/market/orderbook?symbol=XAU-USD&depth=5')
    assert r.status_code == 200, r.text
    b = r.json()
    check('OrderBook', b)
    assert b['simulated'] is True and b['source'] == 'sim' and b['stale'] is False and b['ts'] == clk.t
    # step = tick * round(mid*0.00005/tick) = 0.01 * round(2000.25*0.00005/0.01 = 10.00) = 0.10
    assert [D(x['price']) for x in b['bids']] == [D(v) for v in ('2000', '1999.9', '1999.8', '1999.7', '1999.6')]
    assert [D(x['price']) for x in b['asks']] == [D(v) for v in ('2000.5', '2000.6', '2000.7', '2000.8', '2000.9')]
    assert all(D(x['size']) >= D('0.01') and D(x['size']) % D('0.01') == 0 for x in b['bids'] + b['asks'])
    # giá đánh dấu = (2000+2000.5)/2 = 2000.25; dải 5%: 2000.25*0.95 = 1900.2375 -> 1900.24 (làm tròn lên), 2000.25*1.05 = 2100.2625 -> 2100.26 (xuống)
    assert (D(b['mark_price']), D(b['price_band_min']), D(b['price_band_max'])) == (D('2000.25'), D('1900.24'), D('2100.26'))


def test_sim_orderbook_deterministic_same_second_and_depth(api, monkeypatch):
    clk, _ = use_clock(monkeypatch, api)
    api.fake.set('XAU-USD', '2000', '2000.5', ts_ms=clk.t)
    a = get(api, '/v1/market/orderbook?symbol=XAU-USD&depth=20').json()
    clk.t += 300  # cùng giây Unix -> giống hệt
    assert get(api, '/v1/market/orderbook?symbol=XAU-USD&depth=20').json()['bids'] == a['bids']
    # depth nhỏ hơn là phần đầu của depth lớn
    assert get(api, '/v1/market/orderbook?symbol=XAU-USD&depth=3').json()['asks'] == a['asks'][:3]
    assert len(a['bids']) == len(a['asks']) == 20
    # bids giảm dần, asks tăng dần, không chéo
    bp, ap = [D(x['price']) for x in a['bids']], [D(x['price']) for x in a['asks']]
    assert bp == sorted(bp, reverse=True) and ap == sorted(ap) and bp[0] < ap[0]
    # giây khác: giá cùng, size nhấp nháy
    clk.t += 2000
    n = get(api, '/v1/market/orderbook?symbol=XAU-USD&depth=20').json()
    assert [x['price'] for x in n['bids']] == [x['price'] for x in a['bids']] and n['bids'] != a['bids']


def test_sim_orderbook_follows_quote_and_ignores_zero_spread_cross(api, monkeypatch):
    clk, _ = use_clock(monkeypatch, api)
    api.fake.set('XAU-USD', '1950', '1950', ts_ms=clk.t)  # bid = ask (nguồn dự phòng DB): sổ không được chéo
    b = get(api, '/v1/market/orderbook?symbol=XAU-USD&depth=2').json()
    assert D(b['bids'][0]['price']) == D('1950') and D(b['asks'][0]['price']) == D('1950.01')


def test_sim_orderbook_stale_quote_flagged_and_missing_quote_503(api, monkeypatch):
    clk, _ = use_clock(monkeypatch, api)
    problem(get(api, '/v1/market/orderbook?symbol=XAU-USD'), 503, 'dependency_unavailable')  # chưa có giá kịch bản: không bịa
    api.fake.set('XAU-USD', '2000', '2000.5', ts_ms=clk.t - 60_000)
    assert get(api, '/v1/market/orderbook?symbol=XAU-USD').json()['stale'] is True
    assert get(api, '/v1/market/trades?symbol=XAU-USD').json()['stale'] is True


def test_validation_and_auth(api, monkeypatch):
    use_clock(monkeypatch, api)
    problem(get(api, '/v1/market/orderbook?symbol=NOPE-USD'), 404, 'instrument_not_found')
    problem(get(api, '/v1/market/trades?symbol=NOPE-USD'), 404, 'instrument_not_found')
    for path in ('/v1/market/orderbook?symbol=XAU-USD&depth=0', '/v1/market/orderbook?symbol=XAU-USD&depth=51', '/v1/market/trades?symbol=XAU-USD&limit=101',
                 '/v1/market/orderbook'):
        problem(get(api, path), 422, 'validation_error')
    assert api.get('/v1/market/orderbook?symbol=XAU-USD').status_code == 401


def test_sim_trades_consistent_with_book_and_stable_over_time(api, monkeypatch):
    clk, _ = use_clock(monkeypatch, api)
    api.fake.set('XAU-USD', '2000', '2000.5', ts_ms=clk.t)
    r = get(api, '/v1/market/trades?symbol=XAU-USD&limit=20')
    t = r.json()
    check('TradeTape', t)
    assert t['simulated'] is True and t['source'] == 'sim' and len(t['items']) == 20
    times = [x['time'] for x in t['items']]
    assert times == sorted(times, reverse=True) and times[0] <= clk.t
    for x in t['items']:  # mua khớp từ ask trở lên (<= 2 tick), bán khớp từ bid trở xuống
        p = D(x['price'])
        assert (D('2000.5') <= p <= D('2000.52')) if x['side'] == 'buy' else (D('1999.98') <= p <= D('2000')), x
        assert D(x['size']) > 0
    assert get(api, '/v1/market/trades?symbol=XAU-USD&limit=20').json() == t  # lặp lại cùng thời điểm: y hệt
    # nhất quán theo thời gian: 5 giây sau, mọi lệnh cũ vẫn có mặt nguyên vẹn
    old = {tuple(sorted(x.items())) for x in t['items']}
    clk.t += 5000
    api.fake.set('XAU-USD', '2000', '2000.5', ts_ms=clk.t)
    new = {tuple(sorted(x.items())) for x in get(api, '/v1/market/trades?symbol=XAU-USD&limit=100').json()['items']}
    assert old <= new


def test_mexc_source_has_no_book_503(api, monkeypatch):
    use_clock(monkeypatch, api)
    add_instr(api.tw, 'MEX-USD', source='mexc')
    problem(get(api, '/v1/market/orderbook?symbol=MEX-USD'), 503, 'dependency_unavailable')


# ---------- OKX ----------
@pytest.fixture
def okx(api, monkeypatch):
    add_instr(api.tw, 'BTC-USD-261225', tick='0.1', cs='1', grp='crypto', source='okx', expiry='2999-01-01', underlying='BTC-USD')
    clk, fake = use_clock(monkeypatch, api)
    return api, clk, fake


def test_okx_orderbook_from_fixture_cache_and_depth(okx):
    api, clk, fake = okx
    r = get(api, '/v1/market/orderbook?symbol=BTC-USD-261225&depth=5')
    assert r.status_code == 200, r.text
    b = r.json()
    check('OrderBook', b)
    assert b['source'] == 'okx' and b['simulated'] is False and b['stale'] is False
    src = BOOK['data'][0]
    assert [(x['price'], x['size']) for x in b['bids']] == [(p, s) for p, s, *_ in src['bids'][:5]]
    assert [(x['price'], x['size']) for x in b['asks']] == [(p, s) for p, s, *_ in src['asks'][:5]]
    assert fake.calls == [(market.OKX_PATHS['books'], {'instId': 'BTC-USD-261225', 'sz': 50})]  # chỉ GET công khai, đúng đường dẫn
    # mark = mid(best bid, best ask) làm tròn theo tick 0.1
    mid = (D(src['bids'][0][0]) + D(src['asks'][0][0])) / 2
    assert D(b['mark_price']) == (mid / D('0.1')).quantize(D(1), rounding='ROUND_HALF_EVEN') * D('0.1')
    # trong cache_ms: không gọi OKX nữa, depth khác vẫn cắt từ cùng bản
    clk.t += 400
    assert len(get(api, '/v1/market/orderbook?symbol=BTC-USD-261225&depth=2').json()['bids']) == 2
    assert len(fake.calls) == 1
    clk.t += 400  # quá 500 ms: lấy mới
    get(api, '/v1/market/orderbook?symbol=BTC-USD-261225')
    assert len(fake.calls) == 2


def test_okx_down_serves_stale_then_503_never_invents(okx):
    api, clk, fake = okx
    problem_resp = get(api, '/v1/market/orderbook?symbol=BTC-USD-261225')
    good = problem_resp.json()
    fake.fail = TimeoutError('mạng')
    clk.t += 1000
    s = get(api, '/v1/market/orderbook?symbol=BTC-USD-261225')
    assert s.status_code == 200 and s.json()['stale'] is True and s.json()['bids'] == good['bids']  # bản cũ, gắn nhãn stale
    clk.t += 40_000  # quá market_stale_ms (30 giây)
    problem(get(api, '/v1/market/orderbook?symbol=BTC-USD-261225'), 503, 'dependency_unavailable')
    problem(get(api, '/v1/market/trades?symbol=BTC-USD-261225'), 503, 'dependency_unavailable')  # chưa từng có cache trades


def test_okx_error_payload_and_garbage_are_failures(okx):
    api, clk, fake = okx
    fake.override = {'code': '51001', 'msg': 'Instrument ID does not exist', 'data': []}
    problem(get(api, '/v1/market/orderbook?symbol=BTC-USD-261225'), 503, 'dependency_unavailable')
    fake.override = {'code': '0', 'data': [{'ts': '1', 'bids': [['abc', '1']], 'asks': []}]}
    problem(get(api, '/v1/market/orderbook?symbol=BTC-USD-261225'), 503, 'dependency_unavailable')


def test_okx_old_snapshot_marked_stale(okx):
    api, clk, fake = okx
    d = {'code': '0', 'data': [{**BOOK['data'][0], 'ts': str(clk.t - 60_000)}]}
    fake.override = d
    assert get(api, '/v1/market/orderbook?symbol=BTC-USD-261225').json()['stale'] is True


def test_okx_rate_limit_falls_back_to_cache(make_client, tw, monkeypatch):
    from test_api_trading_env import FakePriceProvider
    tc = make_client(rl_login_ip=10000, rl_login_email=10000, okx_rate_limit=2)
    tc.app.state.price_provider = FakePriceProvider()
    tc.h = {'c1': bearer(tc, 'c1')}
    add_instr(tw, 'BTC-USD-261225', tick='0.1', cs='1', grp='crypto', source='okx')
    clk, fake = use_clock(monkeypatch, tc)
    path = '/v1/market/orderbook?symbol=BTC-USD-261225'
    assert get(tc, path).status_code == 200  # gọi OKX lần 1
    for _ in range(3):
        clk.t += 600  # cache hết hạn mỗi lần, nhưng cùng cửa sổ 2 giây (đồng hồ giả bắt đầu đúng đầu cửa sổ)
        r = get(tc, path)
        assert r.status_code == 200
    assert len(fake.calls) == 2  # chỉ 2 lần gọi OKX trong cửa sổ; còn lại phục vụ bản cache (stale)
    assert r.json()['stale'] is True


def test_okx_trades_from_fixture(okx):
    api, clk, fake = okx
    r = get(api, '/v1/market/trades?symbol=BTC-USD-261225&limit=10')
    assert r.status_code == 200, r.text
    t = r.json()
    check('TradeTape', t)
    assert t['source'] == 'okx' and t['simulated'] is False and len(t['items']) == 10
    src = TRADES['data'][:10]
    assert [(x['price'], x['size'], x['side']) for x in t['items']] == [(x['px'], x['sz'], x['side']) for x in src]
    assert [x['time'] for x in t['items']] == sorted((x['time'] for x in t['items']), reverse=True)
    assert fake.calls == [(market.OKX_PATHS['trades'], {'instId': 'BTC-USD-261225', 'limit': 100})]


def test_okx_http_get_is_whitelisted_read_only():
    for bad in ('/api/v5/trade/order', '/api/v5/trade/cancel-order', '/api/v5/account/balance'):
        with pytest.raises(ValueError):
            market.okx_http_get(bad, {})
    # chỉ dữ liệu công khai: sổ lệnh, khớp, ticker, nến, giá đánh dấu, danh mục hợp đồng; không có /trade, /account, /asset
    assert set(market.OKX_PATHS.values()) == {'/api/v5/market/books', '/api/v5/market/trades', '/api/v5/market/tickers', '/api/v5/market/candles',
                                             '/api/v5/market/history-candles', '/api/v5/public/mark-price', '/api/v5/public/instruments'}


# ---------- vàng kỳ hạn: sổ lệnh OKX của mã gốc x basis ----------
def test_okx_basis_book_and_trades_use_base_symbol_scaled_prices_unscaled_sizes(api, monkeypatch):
    from datetime import datetime, timezone

    from sqlalchemy import text

    from services.collector import basis
    add_instr(api.tw, 'XAU-USD-27M', tick='0.01', source='okx_basis', expiry='2027-06-30', underlying='XAU-USD')
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE instruments SET source_symbol='XAU-USDT-SWAP' WHERE symbol='XAU-USD-27M'"))
    clk, fake = use_clock(monkeypatch, api)
    at = datetime.fromtimestamp(clk.t / 1000, timezone.utc)
    b = get(api, '/v1/market/orderbook?symbol=XAU-USD-27M&depth=5').json()
    check('OrderBook', b)
    assert b['source'] == 'okx_basis' and b['simulated'] is False
    assert fake.calls[0] == (market.OKX_PATHS['books'], {'instId': 'XAU-USDT-SWAP', 'sz': 50})  # đọc sổ lệnh của mã gốc
    src = BOOK['data'][0]
    assert [(x['price'], x['size']) for x in b['bids']] == [(basis.scale_price('XAU-USD-27M', p, at), s) for p, s, *_ in src['bids'][:5]]
    assert D(b['bids'][0]['price']) > D(src['bids'][0][0])  # còn 166 ngày: basis dương
    t = get(api, '/v1/market/trades?symbol=XAU-USD-27M&limit=3').json()
    assert t['source'] == 'okx_basis' and t['simulated'] is False
    raw = sorted(TRADES['data'], key=lambda x: -int(x['ts']))  # fixture gốc, mới nhất trước
    assert len(t['items']) == 3 and {x['size'] for x in t['items']} <= {x['sz'] for x in raw}
    assert all(D(x['price']) > 0 for x in t['items'])
