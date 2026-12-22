"""Mô hình giá FX mô phỏng (fx_model.py), lịch sử nến và seed vào MySQL 8.4 thật (Docker). Không cần mạng."""
from datetime import datetime, timedelta
from decimal import Decimal as Dc

import pytest

from services.collector import fx_model as fm
from services.collector.common import TF_SECONDS, ohlc_ok
from services.collector.seed_fx import HISTORY_TFS, extend_fx_candles, seed_fx_candles, seed_fx_instruments
from services.collector.testsupport import docker_ok, fresh_db, mysql_server

A = fm.load_anchor()
NOW = datetime(2026, 12, 22, 5, 0)  # thứ ba


def test_vectors_equal_go_side():
    """Đúng các số trong services/gateway/fxsim_test.go (TestFXModelMatchesPythonVectors): Go và Python cho cùng kết quả."""
    cases = [('EURUSD', fm.DEFAULT_SEED, 0, 2204, 107305), ('EURUSD', fm.DEFAULT_SEED, 1_700_000_000_000, -493, 107017),
             ('EURUSD', fm.DEFAULT_SEED, 1_766_400_000_123, 451, 107118), ('GBPJPY', fm.DEFAULT_SEED, 0, -429, 206542),
             ('GBPJPY', fm.DEFAULT_SEED, 1_766_577_600_999, -1144, 206372), ('USDJPY', fm.DEFAULT_SEED, 1_999_999_999_999, 2828, 162080)]
    for sym, seed, t, off, mid in cases:
        pp, k = fm.pair_params(A, sym), fm.noise_key(seed, sym)
        assert fm.offset_ppm(k, t) == off and fm.mid_points(k, pp['anchor_pts'], pp['vol_permille'], t) == mid


def test_pair_params_and_spread_pips_by_hand():
    assert fm.pair_params(A, 'EURUSD') == {'anchor_pts': 107070, 'decimals': 5, 'vol_permille': 1000, 'spread_pts': 10}  # 1,0 pip = 10 điểm 0,00001
    assert fm.pair_params(A, 'USDJPY')['spread_pts'] == 10 and fm.pair_params(A, 'USDJPY')['decimals'] == 3  # 1,0 pip = 0,010 JPY
    assert fm.pair_params(A, 'GBPUSD')['spread_pts'] == 12 and fm.pair_params(A, 'NZDUSD')['spread_pts'] == 16
    assert fm.quote(107118, 10) == (107113, 107123) and fm.quote(161623, 9) == (161619, 161628)  # spread lẻ: ask - bid vẫn đúng 9
    with pytest.raises(ValueError):
        fm.spread_points('0.85')


def test_bounded_around_anchor_and_deterministic():
    for sym in A['pairs']:
        pp, k = fm.pair_params(A, sym), fm.noise_key(fm.DEFAULT_SEED, sym)
        lim = pp['anchor_pts'] * 5570 * pp['vol_permille'] // 1_000_000_000
        xs = [fm.mid_points(k, pp['anchor_pts'], pp['vol_permille'], t) for t in range(1_766_000_000_000, 1_766_000_000_000 + 40 * 86_400_000, 97_000)]
        assert max(xs) <= pp['anchor_pts'] + lim + 1 and min(xs) >= pp['anchor_pts'] - lim - 1 and lim / pp['anchor_pts'] < 0.0065
        assert xs == [fm.mid_points(k, pp['anchor_pts'], pp['vol_permille'], t) for t in range(1_766_000_000_000, 1_766_000_000_000 + 40 * 86_400_000, 97_000)]
    assert fm.offset_ppm(fm.noise_key(1, 'EURUSD'), 123_456_789) != fm.offset_ppm(fm.noise_key(2, 'EURUSD'), 123_456_789)


def test_is_closed_weekend():
    assert [fm.is_closed(datetime(2026, 12, d)) for d in range(18, 23)] == [False, True, True, False, False]  # thứ sáu, bảy, chủ nhật, hai, ba


@pytest.mark.parametrize('tf', HISTORY_TFS)
def test_history_shape_ohlc_weekday_and_continuity(tf):
    c = fm.history_candles(A, 'EURUSD', tf, 500, NOW)
    sec = TF_SECONDS[tf]
    assert len(c) == 500 and all(ohlc_ok(x) for x in c) and c[-1].open_time + timedelta(seconds=sec) <= NOW
    assert all(not fm.is_closed(x.open_time) for x in c) and all(x.open_time < y.open_time for x, y in zip(c, c[1:]))
    assert all(x.volume == sec for x in c)
    for x, y in zip(c, c[1:]):  # nến liền nhau (không cách cuối tuần): close = open của nến kế
        if y.open_time - x.open_time == timedelta(seconds=sec):
            assert x.close == y.open
    assert all(x.open == x.open.quantize(Dc('1e-5')) for x in c)
    assert c == fm.history_candles(A, 'EURUSD', tf, 500, NOW)  # tất định


def test_history_prices_inside_band_and_jpy_decimals():
    j = fm.history_candles(A, 'USDJPY', '1h', 200, NOW)
    anchor = Dc(A['pairs']['USDJPY']['rate'])
    assert all(abs(x.high - anchor) / anchor < Dc('0.0065') and abs(x.low - anchor) / anchor < Dc('0.0065') for x in j)
    assert all(x.close == x.close.quantize(Dc('0.001')) for x in j)


@pytest.fixture(scope='module')
def server():
    with mysql_server() as s:
        yield s


def n(db, sql, *a):
    with db.cursor() as cur:
        cur.execute(sql, a)
        return cur.fetchone()[0]


@pytest.mark.skipif(not docker_ok(), reason='cần Docker')
def test_seed_instruments_and_candles_idempotent(server):
    db = fresh_db(server)  # migrate baseline + 0001..0006 (0006 thêm 'fx' vào ENUM grp)
    assert seed_fx_instruments(db) == 10 and seed_fx_instruments(db) == 0
    assert n(db, "SELECT COUNT(*) FROM instruments WHERE grp='fx' AND price_source='sim' AND kind='perpetual'") == 10
    with db.cursor() as cur:
        cur.execute("SELECT contract_size, tick_size, price_decimals, qty_step, min_qty, max_qty, margin_rate, maintenance_rate, quote_currency, name, status "
                    "FROM instruments WHERE symbol='EURUSD'")
        assert cur.fetchone() == (Dc('100000'), Dc('0.00001'), 5, Dc('0.01'), Dc('0.01'), Dc('100'), Dc('0.033333'), Dc('0.016667'), 'USD', 'EUR/USD, ngoại hối (mô phỏng)', 'active')
        cur.execute("SELECT tick_size, price_decimals, quote_currency, status, trading_hours FROM instruments WHERE symbol='USDJPY'")
        tick, dp, q, st, hours = cur.fetchone()
        assert (tick, dp, q, st) == (Dc('0.001'), 3, 'JPY', 'halted') and '"days": [1, 2, 3, 4, 5]' in hours
        cur.execute("SELECT margin_rate, maintenance_rate FROM instruments WHERE symbol='NZDUSD'")
        assert cur.fetchone() == (Dc('0.05'), Dc('0.025'))  # AUD, NZD: đòn bẩy tối đa 1:20 (docs/finance/instrument_specs.json)
        cur.execute("SELECT symbol FROM instruments WHERE grp='fx' AND status='active' ORDER BY symbol")
        assert [r[0] for r in cur.fetchall()] == ['AUDUSD', 'EURUSD', 'GBPUSD', 'NZDUSD']  # tiền định giá USD
    assert seed_fx_instruments(db) == 0
    assert seed_fx_candles(db, now=NOW) == 60  # 10 cặp x 6 khung
    for tf in HISTORY_TFS:
        assert n(db, "SELECT MIN(c) FROM (SELECT COUNT(*) c FROM candles c JOIN instruments i ON i.id=c.instrument_id WHERE i.grp='fx' AND c.timeframe=%s GROUP BY i.id) t", tf) >= 500
    assert seed_fx_candles(db, now=NOW) == 0  # chạy lại không nạp gì
    assert n(db, "SELECT COUNT(*) FROM candles c JOIN instruments i ON i.id=c.instrument_id WHERE i.grp='fx'") == 60 * 500
    # nến lưu đúng giá mô hình và available_at = open_time + khung
    with db.cursor() as cur:
        cur.execute("SELECT open_time, open, high, low, close, volume, available_at FROM candles c JOIN instruments i ON i.id=c.instrument_id "
                    "WHERE i.symbol='EURUSD' AND c.timeframe='1h' ORDER BY open_time DESC LIMIT 1")
        t, o, h, lo, cl, v, av = cur.fetchone()
    last = fm.history_candles(A, 'EURUSD', '1h', 1, NOW)[0]
    assert (t, o, h, lo, cl, v) == (last.open_time, last.open, last.high, last.low, last.close, last.volume) and av == t + timedelta(hours=1)
    # nến định kỳ: 3 giờ sau, bổ sung đủ nến 1h còn thiếu (tất định, chạy lại không thêm dòng)
    later = NOW + timedelta(hours=3)
    assert extend_fx_candles(db, now=later) == 60
    want = fm.history_candles(A, 'EURUSD', '1h', 3, later)
    with db.cursor() as cur:
        cur.execute("SELECT open_time, close FROM candles c JOIN instruments i ON i.id=c.instrument_id WHERE i.symbol='EURUSD' AND c.timeframe='1h' ORDER BY open_time DESC LIMIT 3")
        got = sorted(cur.fetchall())
    assert got == [(x.open_time, x.close) for x in want]
    rows = n(db, "SELECT COUNT(*) FROM candles c JOIN instruments i ON i.id=c.instrument_id WHERE i.grp='fx'")
    extend_fx_candles(db, now=later)
    assert n(db, "SELECT COUNT(*) FROM candles c JOIN instruments i ON i.id=c.instrument_id WHERE i.grp='fx'") == rows
    # seed_demo gọi seed_fx_candles khi instrument chưa có: báo lỗi rõ
    with pytest.raises(KeyError):
        seed_fx_candles(fresh_db(server), now=NOW)
