"""GET /v1/instruments nhanh: ETag + 304, cache danh mục, lời gọi OKX chạy song song, luồng giữ ấm cache OKX tự dừng khi không ai gọi.
Dữ liệu OKX là fixture (không gọi mạng)."""
import dataclasses
import time

from sqlalchemy import text

from test_api_market_env import Clock, FakeOkx, add_instr  # noqa: F401
from test_api_market_env import api, infra, make_client, tw, world  # noqa: F401
from services.api.trading import okx_feed

SYM = 'BTC-USD-261225'


def names(api):
    r = api.get('/v1/instruments', headers=api.h['c1'])
    assert r.status_code == 200, r.text
    return {i['symbol']: i['name'] for i in r.json()}


def test_etag_and_304(api):
    api.fake.set('XAU-USD', '2000', '2000.5', ts_ms=int(time.time() * 1000))  # giá cố định để hai lần gọi cho cùng một nội dung
    r = api.get('/v1/instruments', headers=api.h['c1'])
    assert r.status_code == 200 and r.headers['cache-control'] == 'private, no-cache' and r.headers['etag'].startswith('W/"')
    assert int(r.headers['x-total-count']) == len(r.json())
    r2 = api.get('/v1/instruments', headers={**api.h['c1'], 'If-None-Match': r.headers['etag']})
    assert r2.status_code == 304 and r2.content == b'' and r2.headers['etag'] == r.headers['etag'] and r2.headers['x-total-count'] == r.headers['x-total-count']
    assert api.get('/v1/instruments', headers={**api.h['c1'], 'If-None-Match': 'W/"khac"'}).status_code == 200


def test_catalog_cache_hides_db_change_until_cleared(api):
    api.app.state.cfg = dataclasses.replace(api.app.state.cfg, catalog_cache_s=60)
    assert names(api)['XAU-USD'] == 'XAU-USD'
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE instruments SET name = 'Vàng đã đổi tên' WHERE symbol = 'XAU-USD'"))
    assert names(api)['XAU-USD'] == 'XAU-USD'  # còn trong cache
    api.app.state.catalog_rows = None  # nơi ghi bảng instruments (policy, products) làm đúng việc này
    assert names(api)['XAU-USD'] == 'Vàng đã đổi tên'


def test_catalog_cache_off_by_default(api):
    assert names(api)['XAU-USD'] == 'XAU-USD'
    with api.tw['engine'].begin() as c:
        c.execute(text("UPDATE instruments SET name = 'Vàng mới' WHERE symbol = 'XAU-USD'"))
    assert names(api)['XAU-USD'] == 'Vàng mới'


class SlowOkx(FakeOkx):
    def __call__(self, path, params, timeout=3.0):
        time.sleep(0.3)  # OKX thật chờ ~300 ms mỗi lời gọi
        return super().__call__(path, params, timeout)


def test_okx_snapshots_run_in_parallel(api):
    api.app.state.okx_http = SlowOkx(Clock(int(time.time() * 1000)))
    t0 = time.monotonic()
    snaps = okx_feed.snapshots(api.app.state, {'SWAP', 'FUTURES', 'SPOT'}, int(time.time() * 1000))  # 3 ticker + 2 mark = 5 lời gọi ~1,5 giây nếu lần lượt
    assert time.monotonic() - t0 < 0.9 and set(snaps) == {'SWAP', 'FUTURES', 'SPOT'} and all(snaps.values())


def test_keepwarm_refreshes_then_stops_when_idle(api):
    add_instr(api.tw, SYM, tick='0.1', cs='1', grp='crypto', source='okx', expiry='2999-01-01', underlying='BTC-USD')
    api.app.state.cfg = dataclasses.replace(api.app.state.cfg, okx_keepwarm_s=2)
    api.app.state.okx_http = fake = FakeOkx(Clock(int(time.time() * 1000)))
    assert api.get('/v1/instruments', headers=api.h['c1']).status_code == 200
    n0 = len(fake.calls)
    time.sleep(1.4)  # chu kỳ 1 giây, chưa quá okx_keepwarm_s=2
    assert len(fake.calls) > n0  # luồng nền đã làm mới ticker/mark khi TTL hết, người dùng khỏi chờ OKX
    time.sleep(2.2)
    w = api.app.state.okx_warmer
    assert w.t is None  # quá okx_keepwarm_s không ai gọi: tự dừng
    n1 = len(fake.calls)
    time.sleep(1.2)
    assert len(fake.calls) == n1  # và không còn gọi OKX


def test_expired_contract_is_listed_as_not_tradable(api):
    from datetime import timedelta
    from test_api_market_env import today_utc
    add_instr(api.tw, 'BTC-USD-EXPIRED', expiry=today_utc() - timedelta(days=2), underlying='BTC-USD')
    add_instr(api.tw, 'BTC-USD-LIVE', expiry=today_utc() + timedelta(days=30), underlying='BTC-USD')
    st = {i['symbol']: i['status'] for i in api.get('/v1/instruments', headers=api.h['c1']).json()}
    assert st['BTC-USD-EXPIRED'] == 'delisted' and st['BTC-USD-LIVE'] == 'active'
