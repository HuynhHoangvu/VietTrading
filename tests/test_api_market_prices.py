"""Giá thật OKX (công khai, có cache) qua API của ta: /instruments (price, 24h, giá đánh dấu), /candles, nguồn giá giao dịch, chỉ số Sợ hãi và Tham lam.
Mọi dữ liệu OKX là fixture đã lưu (không gọi mạng); cờ stale kiểm bằng cách bật lỗi OKX."""
import json
import time
from decimal import Decimal as D

from test_api_market_env import CANDLES, FNG, MARKS, TICKERS, Clock, FakeOkx, add_instr, assert_ledger_balanced, bearer, cash_balance, check, check_list  # noqa: F401
from test_api_market_env import api, fund, infra, make_client, order, q, tw, use_clock, world  # noqa: F401
from services.api.trading import market, okx_feed, sentiment

SYM = 'BTC-USD-261225'
TK = next(t for t in TICKERS['data'] if t['instId'] == SYM)
MK = next(t for t in MARKS['data'] if t['instId'] == SYM)


def get(api, path, who='c1'):
    return api.get(path, headers=api.h[who])


def setup(api, monkeypatch):
    add_instr(api.tw, SYM, tick='0.1', cs='1', grp='crypto', source='okx', expiry='2999-01-01', underlying='BTC-USD')
    add_instr(api.tw, 'ETH-USD-261225', tick='0.01', cs='1', grp='crypto', source='okx', expiry='2999-01-01', underlying='ETH-USD')
    clk, fake = use_clock(monkeypatch, api)
    api.fake.set('XAU-USD', '2000', '2000.5', ts_ms=clk.t)
    return clk, fake


def inst(api):
    r = get(api, '/v1/instruments')
    assert r.status_code == 200, r.text
    check_list('Instrument', r.json())
    return {i['symbol']: i for i in r.json()}


def test_instruments_real_okx_prices_24h_and_mark_mapping(api, monkeypatch):
    clk, fake = setup(api, monkeypatch)
    m = inst(api)
    b = m[SYM]
    assert (b['price'], b['bid'], b['ask'], b['high_24h'], b['low_24h']) == (TK['last'], TK['bidPx'], TK['askPx'], TK['high24h'], TK['low24h'])
    # change_24h = (last - open24h) / open24h * 100, 2 chữ số lẻ (half-even)
    exp = ((D(TK['last']) - D(TK['open24h'])) / D(TK['open24h']) * 100).quantize(D('0.01'))
    assert D(b['change_24h']) == exp
    assert D(b['volume_24h']) == D(TK['volCcy24h']) and b['exchange_mark_price'] == MK['markPx']
    assert b['price_ts'] == clk.t - 200 and b['price_stale'] is False
    assert (b['price_source'], b['is_simulated'], b['kind'], b['underlying']) == ('okx', False, 'dated', 'BTC-USD')
    # mark_price (cho dải giá lệnh) = trung điểm bid/ask theo tick 0.1
    assert D(b['mark_price']) == (((D(TK['bidPx']) + D(TK['askPx'])) / 2) / D('0.1')).quantize(D(1), rounding='ROUND_HALF_EVEN') * D('0.1')
    # hợp đồng OKX không có trong phản hồi: không bịa
    e = m['ETH-USD-261225']
    assert e['price'] is not None  # ETH-USD-261225 có trong fixture
    # hợp đồng mô phỏng: is_simulated, giá từ nguồn kịch bản, không có 24h
    x = m['XAU-USD']
    assert x['is_simulated'] is True and D(x['price']) == D('2000.25') and x['change_24h'] is None and x['high_24h'] is None and x['price_stale'] is False
    # hai mã FUTURES nhưng chỉ MỘT lời gọi ticker và MỘT lời gọi mark-price cho cả loại
    paths = [c[0] for c in fake.calls]
    assert paths.count(okx_feed.OKX_PATHS['tickers']) == 1 and paths.count(okx_feed.OKX_PATHS['mark']) == 1
    assert [c for c in fake.calls if c[0] == okx_feed.OKX_PATHS['tickers']][0][1] == {'instType': 'FUTURES'}
    inst(api)  # trong TTL: không gọi thêm
    assert len(fake.calls) == 2


def test_instruments_stale_flag_then_null_never_invented(api, monkeypatch):
    clk, fake = setup(api, monkeypatch)
    assert inst(api)[SYM]['price_stale'] is False
    fake.fail = TimeoutError('mạng')
    clk.t += 1500  # quá TTL ticker, OKX lỗi: dùng bản cache, gắn stale
    s = inst(api)[SYM]
    assert s['price'] == TK['last'] and s['price_stale'] is True
    assert s['mark_price'] is None  # giá cũ không dùng để tính dải
    clk.t += 40_000  # quá market_stale_ms
    n = inst(api)[SYM]
    assert n['price'] is None and n['bid'] is None and n['price_stale'] is True and n['mark_price'] is None


def test_candles_from_okx_closed_only_ascending_and_stale_header(api, monkeypatch):
    clk, fake = setup(api, monkeypatch)
    r = get(api, f'/v1/candles?symbol={SYM}&timeframe=1h&limit=5')
    assert r.status_code == 200, r.text
    check_list('Candle', r.json())
    rows = [x for x in CANDLES['data'] if x[8] == '1']  # bỏ nến đang chạy (confirm=0)
    assert len(CANDLES['data']) - len(rows) == 1
    want = [{'time': int(x[0]) // 1000, 'open': x[1], 'high': x[2], 'low': x[3], 'close': x[4], 'volume': x[5]} for x in sorted(rows, key=lambda x: int(x[0]))][-5:]
    assert r.json() == want and r.headers['X-Data-Stale'] == 'false'
    assert fake.calls[-1] == (okx_feed.OKX_PATHS['candles'], {'instId': SYM, 'bar': '1H', 'limit': 6})
    n = len(fake.calls)
    clk.t += 5000  # nến 1h cache 20 giây: không gọi OKX lại (bảng giá gọi nến cả trang, cache ngắn làm tràn hạn mức)
    assert get(api, f'/v1/candles?symbol={SYM}&timeframe=1h&limit=5').json() == want and len(fake.calls) == n
    fake.fail = TimeoutError('x')
    clk.t += 20_000
    r2 = get(api, f'/v1/candles?symbol={SYM}&timeframe=1h&limit=5')
    assert r2.status_code == 200 and r2.json() == want and r2.headers['X-Data-Stale'] == 'true'
    clk.t += 60_000
    assert get(api, f'/v1/candles?symbol={SYM}&timeframe=1h&limit=5').status_code == 503
    # có before: dùng history-candles với after
    fake.fail = None
    get(api, f'/v1/candles?symbol={SYM}&timeframe=1d&limit=5&before=2026-12-01T00:00:00Z')
    assert fake.calls[-1] == (okx_feed.OKX_PATHS['history_candles'], {'instId': SYM, 'bar': '1Dutc', 'limit': 5, 'after': 1796083200000})


def test_okx_quote_is_trading_price_hand_computed(make_client, tw, monkeypatch):
    """Không gán price_provider: dùng chuỗi mặc định (Redis -> OKX công khai -> DB). Đặt lệnh thị trường trên hợp đồng OKX khớp theo ask thật của ticker."""
    tc = make_client(rl_login_ip=10000, rl_login_email=10000)
    tc.h = {'c1': bearer(tc, 'c1')}
    add_instr(tw, SYM, tick='0.1', cs='1', grp='crypto', source='okx', expiry='2999-01-01')
    clk = Clock(int(time.time() * 1000))
    tc.app.state.okx_http = FakeOkx(clk)
    fund(tw, 'c1', '10000')
    r = order(tc, 'c1', 1, symbol=SYM, qty='0.5')
    assert r.status_code == 201, r.text
    ask = D(TK['askPx'])
    assert D(r.json()['price']) == ask  # mua khớp theo ask thật
    # ký quỹ = 0.5 lot * contract_size 1 * ask * 5% (phí 0)
    assert q(tw, 'SELECT margin_used FROM positions')[0]['margin_used'] == D('0.5') * ask * D('0.05')
    assert cash_balance(tw, 'c1') == D('10000')
    # OKX lỗi và hết cache -> không có giá -> từ chối price_unavailable (không bịa giá)
    tc.app.state.okx_http.fail = TimeoutError('x')
    tc.app.state.redis.flushdb()
    tc.h['c1'] = bearer(tc, 'c1')
    clk.t += 120_000
    r = order(tc, 'c1', 1, symbol=SYM, qty='0.5')
    assert r.status_code == 422 and r.json()['code'] == 'price_unavailable'
    assert_ledger_balanced(tw)


def test_sentiment_mapping_cache_and_stale(api, monkeypatch):
    clk, _ = use_clock(monkeypatch, api)
    calls = []

    def fng():
        calls.append(1)
        if fng.fail:
            raise TimeoutError('x')
        return fng.payload
    fng.fail, fng.payload = False, FNG
    api.app.state.fng_http = fng
    r = get(api, '/v1/market/sentiment')
    assert r.status_code == 200, r.text
    j = r.json()
    top = FNG['data'][0]
    assert (j['value'], j['classification'], j['classification_vi'], j['scope'], j['stale']) == (int(top['value']), top['value_classification'], 'Cực kỳ sợ hãi', 'crypto', False)
    assert j['as_of'] == '2026-12-21T00:00:00Z' and len(j['history']) == 30 and 'alternative.me' in j['source']
    assert [h['time'] for h in j['history']] == sorted((h['time'] for h in j['history']), reverse=True)
    assert all(0 <= h['value'] <= 100 and h['classification_vi'] for h in j['history'])
    clk.t += 3_600_000  # vẫn trong time_until_update (26613 giây): dùng cache
    assert get(api, '/v1/market/sentiment').json()['stale'] is False and len(calls) == 1
    clk.t += 8 * 3_600_000  # quá hạn, nguồn lỗi: trả bản cũ có cờ stale
    fng.fail = True
    s = get(api, '/v1/market/sentiment')
    assert s.status_code == 200 and s.json()['stale'] is True and s.json()['value'] == j['value'] and len(calls) == 2


def test_sentiment_all_classifications_vietnamese_and_failures_503(api, monkeypatch):
    use_clock(monkeypatch, api)
    assert sentiment.VI == {'Extreme Fear': 'Cực kỳ sợ hãi', 'Fear': 'Sợ hãi', 'Neutral': 'Trung lập', 'Greed': 'Tham lam', 'Extreme Greed': 'Cực kỳ tham lam'}
    api.app.state.fng_http = lambda: (_ for _ in ()).throw(TimeoutError('x'))
    assert get(api, '/v1/market/sentiment').status_code == 503  # chưa từng có bản nào: không bịa
    api.app.state.fng_http = lambda: {'data': [{'value': '150', 'value_classification': 'Greed', 'timestamp': '1', 'time_until_update': '5'}]}
    assert get(api, '/v1/market/sentiment').status_code == 503
    api.app.state.fng_http = lambda: {'data': [{'value': '80', 'value_classification': 'Extreme Greed', 'timestamp': '1797811200', 'time_until_update': '5'}]}
    j = get(api, '/v1/market/sentiment').json()
    assert (j['value'], j['classification_vi']) == (80, 'Cực kỳ tham lam')
    assert api.get('/v1/market/sentiment').status_code == 401


def test_volume_is_base_currency_then_contracts():
    """OKX: volCcy24h của SPOT là USDT, của SWAP là đồng cơ sở. Nhầm hai loại làm doanh số BTC hiện 8.938 tỷ USD."""
    t = {'instId': 'X', 'last': '50000', 'bidPx': '1', 'askPx': '1', 'ts': '1'}
    spot = okx_feed.parse_tickers({'code': '0', 'data': [{**t, 'instType': 'SPOT', 'vol24h': '4000', 'volCcy24h': '200000000'}]})
    swap = okx_feed.parse_tickers({'code': '0', 'data': [{**t, 'instType': 'SWAP', 'vol24h': '9000000', 'volCcy24h': '90000'}]})
    assert (spot['X']['vol24h'], swap['X']['vol24h']) == ('4000', '90000')
    assert D(market._contracts('90000', {'contract_size': '0.01'})) == 9000000 and market._contracts(None, {}) is None
