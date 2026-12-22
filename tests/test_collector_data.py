"""Test tầng dữ liệu (seed, importer, collector tăng dần, quality, marketdata, indicators) trên MySQL 8.4 thật. Không cần mạng."""
import json
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path

import pandas as pd
import pytest

from services.collector import common, indicators, quality
from services.collector.common import Candle, dec, upsert_candles
from services.collector.importer import import_dir, import_file, load_feather
from services.collector.incremental import collect
from services.collector.marketdata import DbMarketData
from services.collector.seed import seed_instruments
from services.collector.sources import FakeSource
from services.collector.testsupport import docker_ok, fresh_db, mysql_server

pytestmark = pytest.mark.skipif(not docker_ok(), reason='cần Docker')
T0 = datetime(2026, 1, 1)
NOW = datetime(2026, 1, 2, 12, 0)


@pytest.fixture(scope='module')
def server():
    with mysql_server() as s:
        yield s


@pytest.fixture
def db(server):
    c = fresh_db(server)
    seed_instruments(c)
    return c


def mk(i, tf='1h', base=100, step_h=1, **kw):
    t = T0 + timedelta(hours=step_h * i)
    o, c = Decimal(base + i), Decimal(base + i) + Decimal('0.5')
    d = dict(open_time=t, open=o, high=c + 1, low=o - 1, close=c, volume=Decimal('10.5'))
    d.update(kw)
    return Candle(**d)


def feather(path: Path, candles):
    pd.DataFrame({'date': pd.to_datetime([c.open_time for c in candles], utc=True).as_unit('us'),
                  'open': [float(c.open) for c in candles], 'high': [float(c.high) for c in candles],
                  'low': [float(c.low) for c in candles], 'close': [float(c.close) for c in candles],
                  'volume': [float(c.volume) for c in candles]}).to_feather(path)


def count(db, sql='SELECT COUNT(*) FROM candles', *a):
    with db.cursor() as cur:
        cur.execute(sql, a)
        return cur.fetchone()[0]


# ---------- seed ----------
def test_seed_counts_and_idempotent(db):
    assert count(db, "SELECT COUNT(*) FROM instruments WHERE grp='crypto' AND price_source='okx'") == 24
    assert count(db, "SELECT COUNT(*) FROM instruments WHERE grp<>'crypto'") == 8
    assert count(db, "SELECT COUNT(*) FROM instruments WHERE symbol='BTC-USDT'") == 1
    assert seed_instruments(db) == 0
    assert count(db, 'SELECT COUNT(*) FROM instruments') == 32


# ---------- importer ----------
def test_import_roundtrip_unclosed_and_idempotent(db, tmp_path):
    rows = [mk(i) for i in range(10)]
    last_open = rows[-1].open_time
    now = last_open + timedelta(minutes=30)  # nến cuối chưa đóng
    f = tmp_path / 'BTC_USDT_USDT-1h-futures.feather'
    feather(f, rows)
    r = import_file(db, f, now)
    assert (r['rows_file'], r['rows_imported'], r['unclosed_dropped'], r['rows_db'], r['match']) == (10, 9, 1, 9, True)
    assert count(db) == 9
    assert len(r['checksum']) == 64
    r2 = import_file(db, f, now)  # chạy lại không tăng số dòng, checksum như cũ
    assert count(db) == 9 and r2['checksum'] == r['checksum'] and r2['match']
    with db.cursor() as cur:
        cur.execute("SELECT status, rows_in, checksum FROM ingest_runs WHERE job='import:BTC-USDT:1h' ORDER BY id")
        runs = cur.fetchall()
    assert [x[0] for x in runs] == ['ok', 'ok'] and runs[0][1] == 9 and runs[0][2] == r['checksum']
    # available_at = open_time + 1 giờ; open_time đúng UTC (không lệch do micro giây)
    with db.cursor() as cur:
        cur.execute('SELECT MIN(open_time), MIN(available_at) FROM candles')
        assert cur.fetchone() == (T0, T0 + timedelta(hours=1))
    # giá trị giữ nguyên dạng thập phân
    assert db.cursor().execute("SELECT 1 FROM candles WHERE open=100.0 AND close=100.5") == 1


def test_import_invalid_and_duplicate_rows_are_flagged_not_fixed(db, tmp_path):
    rows = [mk(i) for i in range(5)]
    rows[2] = mk(2, high=Decimal('1'))  # high < close
    rows.append(mk(4))  # trùng giờ
    f = tmp_path / 'ETH_USDT_USDT-1h-futures.feather'
    feather(f, rows)
    r = import_file(db, f, NOW)
    assert (r['rows_imported'], r['invalid_dropped'], r['duplicates'], r['match']) == (4, 1, 1, True)
    kinds = sorted(k for (k,) in _all(db, 'SELECT kind FROM data_issues'))
    assert kinds == ['duplicate', 'ohlc_invalid']


def _all(db, sql, *a):
    with db.cursor() as cur:
        cur.execute(sql, a)
        return list(cur.fetchall())


def test_import_skips_1w_and_unknown_symbol(db, tmp_path):
    f = tmp_path / 'BTC_USDT_USDT-1w-futures.feather'
    feather(f, [mk(0)])
    assert 'skipped' in import_file(db, f, NOW)
    g = tmp_path / 'NOPE_USDT_USDT-1h-futures.feather'
    feather(g, [mk(0)])
    with pytest.raises(KeyError):
        import_file(db, g, NOW)


def test_load_feather_microsecond_times_exact(tmp_path):
    f = tmp_path / 'x.feather'
    feather(f, [mk(0), mk(1)])
    got = load_feather(f)
    assert got[0].open_time == T0 and got[1].open_time == T0 + timedelta(hours=1)


REAL = Path(__file__).parent.parent / 'user_data' / 'data' / 'okx' / 'futures' / 'BTC_USDT_USDT-4h-futures.feather'


@pytest.mark.skipif(not REAL.exists(), reason='không có dữ liệu thật')
def test_import_real_file_matches_row_count(db):
    n_file = len(pd.read_feather(REAL))
    r = import_file(db, REAL, datetime(2027, 1, 1))
    assert r['rows_file'] == n_file == r['rows_imported'] == r['rows_db'] and r['match']
    assert count(db) == n_file


# ---------- collector tăng dần ----------
def test_incremental_overwrites_partial_last_candle_and_drops_unclosed(db):
    with db.cursor() as cur:
        cur.execute("UPDATE instruments SET status='delisted' WHERE symbol<>'BTC-USDT' AND price_source='okx'")
    inst = common.instrument_id(db, 'BTC-USDT')
    partial = mk(5, close=Decimal('105.1'), high=Decimal('106'))  # bản dở đã lưu trước đó
    upsert_candles(db, inst, '1h', [mk(i) for i in range(5)] + [partial])
    now = T0 + timedelta(hours=8, minutes=10)  # nến 0..7 đã đóng, nến 8 chưa đóng
    src = FakeSource({('BTC/USDT:USDT', '1h'): [mk(i) for i in range(10)]})  # bản đúng của nến 5 có close 105.5
    res = collect(db, src, timeframes=('1h',), now=now)
    assert [(r['symbol'], r['status'], r['rows']) for r in res] == [('BTC-USDT', 'ok', 3)]  # nến 5,6,7
    assert src.calls[0][2] == partial.open_time  # tải lại từ nến cuối đã lưu
    assert count(db) == 8
    assert _all(db, 'SELECT close FROM candles WHERE open_time=%s', T0 + timedelta(hours=5)) == [(Decimal('105.5000000000'),)]
    collect(db, src, timeframes=('1h',), now=now)  # chạy lại: không trùng
    assert count(db) == 8


def test_incremental_source_failure_recorded_not_invented(db):
    with db.cursor() as cur:
        cur.execute("UPDATE instruments SET status='delisted' WHERE symbol<>'BTC-USDT' AND price_source='okx'")
    res = collect(db, FakeSource(fail=RuntimeError('sàn sập')), timeframes=('1h',), now=NOW)
    assert res[0]['status'] == 'failed' and count(db) == 0
    assert _all(db, "SELECT status, error FROM ingest_runs")[0][0] == 'failed'


# ---------- quality ----------
def _prep(db, sym='BTC-USDT', tf='1h', n=10):
    inst = common.instrument_id(db, sym)
    upsert_candles(db, inst, tf, [mk(i) for i in range(n)])
    return inst


def test_quality_clean_data_has_no_issues(db):
    _prep(db)
    r = quality.run_checks(db, now=T0 + timedelta(hours=10, minutes=30))
    assert sum(r.values()) == 0 and count(db, 'SELECT COUNT(*) FROM data_issues') == 0


def test_quality_detects_gap(db):
    inst = common.instrument_id(db, 'BTC-USDT')
    upsert_candles(db, inst, '1h', [mk(i) for i in (0, 1, 2, 6, 7)])  # thiếu 3,4,5
    assert quality.check_gaps(db, inst, '1h') == 1
    (d,) = _all(db, "SELECT detail FROM data_issues WHERE kind='gap'")[0]
    assert json.loads(d)['missing'] == 3
    assert quality.check_gaps(db, inst, '1h') == 0  # quét lại không nhân bản


def test_quality_detects_invalid_ohlc(db):
    inst = _prep(db)
    with db.cursor() as cur:  # ràng buộc CHECK chặn lúc ghi; gỡ để mô phỏng DB cũ/ghi bằng đường khác
        cur.execute('ALTER TABLE candles DROP CHECK ck_candle_ohlc')
        cur.execute("UPDATE candles SET high = close - 1 WHERE open_time = %s", (T0 + timedelta(hours=3),))
    assert quality.check_ohlc(db, inst, '1h') == 1
    assert _all(db, "SELECT kind FROM data_issues") == [('ohlc_invalid',)]


def test_quality_detects_stale(db):
    inst = _prep(db)
    last_close = T0 + timedelta(hours=10)
    assert quality.check_stale(db, inst, '1h', last_close + timedelta(hours=1)) == 0
    assert quality.check_stale(db, inst, '1h', last_close + timedelta(hours=5)) == 1
    assert _all(db, 'SELECT kind FROM data_issues') == [('stale',)]


def test_quality_detects_duplicate_bucket(db):
    inst = _prep(db)
    with db.cursor() as cur:
        cur.execute("INSERT INTO candles (instrument_id,timeframe,open_time,open,high,low,close,volume,available_at) "
                    "VALUES (%s,'1h',%s,1,2,1,1.5,1,%s)", (inst, T0 + timedelta(hours=2, seconds=30), NOW))
    assert quality.check_duplicates(db, inst, '1h') == 1


def test_quality_detects_exchange_mismatch(db):
    inst = _prep(db)
    theirs = [mk(i) for i in range(10)]
    theirs[4] = mk(4, close=Decimal('777'), high=Decimal('800'))
    src = FakeSource({('BTC/USDT:USDT', '1h'): theirs})
    assert quality.check_mismatch(db, inst, '1h', 'BTC/USDT:USDT', src, T0 + timedelta(hours=12), 20) >= 1
    assert quality.check_mismatch(db, inst, '1h', 'BTC/USDT:USDT', FakeSource({('BTC/USDT:USDT', '1h'): [mk(i) for i in range(10)]}),
                                  T0 + timedelta(hours=12), 20) == 0


def test_quality_run_checks_reports_all_three_injected(db):
    inst = common.instrument_id(db, 'BTC-USDT')
    upsert_candles(db, inst, '1h', [mk(i) for i in (0, 1, 2, 6, 7, 8)])
    with db.cursor() as cur:
        cur.execute('ALTER TABLE candles DROP CHECK ck_candle_ohlc')
        cur.execute("UPDATE candles SET high = low - 1 WHERE open_time = %s", (T0 + timedelta(hours=1),))
    r = quality.run_checks(db, now=T0 + timedelta(days=3))
    assert r['gap'] >= 1 and r['ohlc_invalid'] >= 1 and r['stale'] >= 1


# ---------- marketdata ----------
def test_marketdata_never_leaks_future_candles(db):
    inst = _prep(db, n=10)
    md = DbMarketData(db)
    as_of = T0 + timedelta(hours=5)  # nến 0..4 đã có (available_at = open+1h <= as_of); nến 5 mở đúng lúc này nên chưa đóng
    got = md.read_candles('BTC-USDT', '1h', 100, as_of)
    assert [c.open_time for c in got] == [T0 + timedelta(hours=i) for i in range(5)]
    assert all(c.available_at <= as_of for c in got)
    assert [c.open_time for c in md.read_candles('BTC-USDT', '1h', 2, as_of)] == [T0 + timedelta(hours=3), T0 + timedelta(hours=4)]
    assert md.read_candles('BTC-USDT', '1h', 100, T0) == []
    assert isinstance(got[0].close, Decimal)
    with pytest.raises(KeyError):
        md.read_candles('ZZZ-USDT', '1h', 5, as_of)


# ---------- indicators ----------
def test_indicators_ok_and_available_at(db):
    ts = int(datetime(2026, 1, 1).replace(tzinfo=__import__('datetime').timezone.utc).timestamp())
    fng = {'data': [{'value': '25', 'value_classification': 'Fear', 'timestamp': str(ts)}, {'value': '30', 'timestamp': str(ts + 86400)}]}
    r = indicators.fetch_fear_greed(db, get=lambda u: fng)
    assert r == {'series': 'fear_greed', 'status': 'ok', 'rows': 2}
    assert _all(db, "SELECT ts, value, available_at FROM market_indicators WHERE series='fear_greed' ORDER BY ts")[0] == \
        (datetime(2026, 1, 1), 25.0, datetime(2026, 1, 2))
    stable = [{'date': str(ts), 'totalCirculatingUSD': {'peggedUSD': 1.5e11}}]
    assert indicators.fetch_stablecoin_mcap(db, get=lambda u: stable)['rows'] == 1
    indicators.fetch_fear_greed(db, get=lambda u: fng)  # chạy lại không trùng
    assert count(db, "SELECT COUNT(*) FROM market_indicators WHERE series='fear_greed'") == 2


def test_indicators_source_failure_no_fake_numbers(db):
    def boom(u):
        raise ConnectionError('mất mạng')
    assert indicators.fetch_fear_greed(db, get=boom)['status'] == 'failed'
    assert indicators.fetch_stablecoin_mcap(db, get=lambda u: {'oops': 1})['status'] == 'failed'
    assert count(db, 'SELECT COUNT(*) FROM market_indicators') == 0
    assert [r[0] for r in _all(db, 'SELECT status FROM ingest_runs')] == ['failed', 'failed']
