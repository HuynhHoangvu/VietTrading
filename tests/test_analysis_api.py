"""GET /v1/analysis/scenario với MySQL 8.4 + Redis thật (Docker, container tên duy nhất, luôn dọn bởi fixture infra). jsonschema theo hợp đồng."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from services.engine.analysis import Bar, analyze
from test_analysis_scenario import BARS, check
from test_analysis_scenario import KW as _KW

KW = {**_KW, 'symbol': 'SYN-USD'}
from test_api_trading_env import api, bearer, infra, make_client, q, tw, world  # noqa: F401

TFS = ('1m', '5m', '15m', '1h', '4h', '1d')


def put(tw, sym, tf, rows, secs, avail=None):
    """rows: list[(open_time naive, bar)]; available_at mặc định = giờ đóng."""
    with tw['engine'].begin() as c:
        iid = c.execute(text('SELECT id FROM instruments WHERE symbol=:s'), {'s': sym}).scalar_one()
        for t, b in rows:
            c.execute(text('INSERT INTO candles (instrument_id, timeframe, open_time, open, high, low, close, volume, available_at) '
                           'VALUES (:i,:tf,:t,:o,:h,:l,:c,:v,:a)'),
                      {'i': iid, 'tf': tf, 't': t, 'o': b.open, 'h': b.high, 'l': b.low, 'c': b.close, 'v': b.volume,
                       'a': avail(t) if avail else t + timedelta(seconds=secs)})


@pytest.fixture
def syn(tw):
    with tw['engine'].begin() as c:
        c.execute(text("INSERT INTO instruments (symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, "
                       "commission_per_lot, price_source, source_symbol) VALUES ('SYN-USD','SYN','metal',1,0.01,2,0.05,0.025,0,'sim','SYN-USD')"))
    return tw


def naive(sec):
    return datetime.fromtimestamp(sec, timezone.utc).replace(tzinfo=None)


def test_auth_unknown_symbol_and_validation(api, syn):
    assert api.get('/v1/analysis/scenario?symbol=SYN-USD&timeframe=1h').status_code == 401
    h = api.h['c1']
    r = api.get('/v1/analysis/scenario?symbol=NOPE&timeframe=1h', headers=h)
    assert r.status_code == 404 and r.json()['code'] == 'instrument_not_found'
    assert api.get('/v1/analysis/scenario?symbol=SYN-USD&timeframe=2h', headers=h).status_code == 422
    assert api.get('/v1/analysis/scenario?timeframe=1h', headers=h).status_code == 422


def test_replay_as_of_equals_engine_and_is_deterministic(api, syn):
    put(syn, 'SYN-USD', '1h', [(naive(b.time), b) for b in BARS], 3600)  # nến tháng 1/2026: quá khứ xa
    h = api.h['c1']
    url = f'/v1/analysis/scenario?symbol=SYN-USD&timeframe=1h&as_of={BARS[83].time}'
    r = api.get(url, headers=h)
    assert r.status_code == 200, r.text
    s = r.json()
    check(s)
    want = analyze(BARS[:84], **KW)
    assert s == want and s['status'] == 'triggered' and s['idea']['side'] == 'buy' and s['as_of'] == BARS[83].time
    assert api.get(url, headers=h).json() == s  # cùng dữ liệu, cùng kết quả, cùng input_hash
    # as_of sau nến cuối: dùng nến đóng cuối cùng; không as_of nhưng dữ liệu cũ hơn 2 khung so với bây giờ: stale_feed, không idea
    assert api.get(f'/v1/analysis/scenario?symbol=SYN-USD&timeframe=1h&as_of={BARS[-1].time + 10 ** 6}', headers=h).json()['as_of'] == BARS[-1].time
    st = api.get('/v1/analysis/scenario?symbol=SYN-USD&timeframe=1h', headers=h).json()
    check(st)
    assert st['status'] == 'stale_feed' and st['idea'] is None and st['as_of'] == BARS[-1].time
    # as_of trước toàn bộ dữ liệu: insufficient_data
    z = api.get('/v1/analysis/scenario?symbol=SYN-USD&timeframe=1h&as_of=1000', headers=h).json()
    check(z)
    assert z['status'] == 'insufficient_data' and z['idea'] is None


def test_live_uses_only_closed_and_available_candles(api, syn):
    now = int(datetime.now(timezone.utc).timestamp())
    t0 = now // 3600 * 3600 - 84 * 3600  # nến 83 mở lúc (giờ tròn hiện tại - 1h), đã đóng
    shifted = [Bar(t0 + 3600 * k, b.open, b.high, b.low, b.close, b.volume) for k, b in enumerate(BARS[:91])]
    # nến 84..90: giờ mở >= bây giờ (chưa đóng, tương lai) -> không được dùng dù nằm trong bảng
    put(syn, 'SYN-USD', '1h', [(naive(b.time), b) for b in shifted], 3600, avail=lambda t: t + timedelta(seconds=3600) if t < naive(now) else t)
    h = api.h['c1']
    s = api.get('/v1/analysis/scenario?symbol=SYN-USD&timeframe=1h', headers=h).json()
    check(s)
    want = analyze(shifted[:84], now=now, **KW)
    assert s['as_of'] == shifted[83].time and s['status'] == 'triggered' and s['idea'] is not None
    assert {k: v for k, v in s.items()} == {k: v for k, v in want.items()}
    # nến 83 đã đóng nhưng available_at ở tương lai (chưa nạp xong): engine chỉ thấy tới nến 82
    with syn['engine'].begin() as c:
        c.execute(text('UPDATE candles SET available_at = :a WHERE open_time = :t'), {'a': naive(now) + timedelta(hours=1), 't': naive(shifted[83].time)})
    s2 = api.get('/v1/analysis/scenario?symbol=SYN-USD&timeframe=1h', headers=h).json()
    check(s2)
    assert s2['as_of'] == shifted[82].time and s2['status'] == 'armed'  # nến 82 vẫn trước nhịp kiểm tra lại 83
    assert s2['input_hash'] != s['input_hash']


@pytest.mark.parametrize('tf', TFS)
def test_all_six_timeframes_match_contract(api, syn, tf):
    h = api.h['c1']
    r = api.get(f'/v1/analysis/scenario?symbol=SYN-USD&timeframe={tf}', headers=h)
    assert r.status_code == 200
    check(r.json())
    assert r.json()['timeframe'] == tf and r.json()['status'] == 'insufficient_data' and r.json()['idea'] is None
