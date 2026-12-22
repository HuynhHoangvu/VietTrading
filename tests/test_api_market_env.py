"""Hạ tầng chung cho test_api_market_*, test_api_trading_cancel/ticklot/terms, test_api_demo_*: thêm hợp đồng, OKX giả (fixture thật), đồng hồ giả."""
import json
from datetime import date, timedelta
from pathlib import Path

from sqlalchemy import text

from services.api.trading import market, okx_feed
from services.api.trading import service as svc
from test_api_trading_env import (api, assert_ledger_balanced, bearer, cash_balance, check, check_list, close, fund,  # noqa: F401
                                  infra, make_client, order, platform_balance, q, tw, world)

FIX = Path(__file__).parent / 'fixtures' / 'okx'
BOOK = json.loads((FIX / 'books_BTC-USD-261225.json').read_text(encoding='utf-8'))
TRADES = json.loads((FIX / 'trades_BTC-USD-261225.json').read_text(encoding='utf-8'))
TICKERS = json.loads((FIX / 'tickers_FUTURES.json').read_text(encoding='utf-8'))
MARKS = json.loads((FIX / 'mark_FUTURES.json').read_text(encoding='utf-8'))
CANDLES = json.loads((FIX / 'candles_BTC-USD-261225_1H.json').read_text(encoding='utf-8'))
FNG = json.loads((FIX.parent / 'fng_30.json').read_text(encoding='utf-8'))


def add_instr(tw, symbol, *, tick='0.01', cs='100', mr='0.05', comm='0', source='sim', status='active', expiry=None, underlying=None,
              qty_step='0.01', min_qty='0.01', max_qty='100', grp='metal'):
    with tw['engine'].begin() as c:
        c.execute(text("INSERT INTO instruments (symbol, name, grp, underlying, contract_size, tick_size, price_decimals, qty_step, min_qty, max_qty, margin_rate, "
                       "maintenance_rate, commission_per_lot, price_source, source_symbol, status, expiry_date) "
                       "VALUES (:s,:s,:g,:u,:cs,:t,2,:qs,:mn,:mx,:mr,:mr,:cm,:src,:s,:st,:e)"),
                  {'s': symbol, 'g': grp, 'u': underlying, 'cs': cs, 't': tick, 'qs': qty_step, 'mn': min_qty, 'mx': max_qty, 'mr': mr, 'cm': comm,
                   'src': source, 'st': status, 'e': expiry})


def today_utc() -> date:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).date()


def days(n: int) -> date:
    return today_utc() + timedelta(days=n)


class Clock:
    """Đồng hồ giả cho market.now_ms."""
    def __init__(self, t=1_800_000_000_000):
        self.t = t

    def __call__(self):
        return self.t


class FakeOkx:
    """Thay market.okx_http_get: trả fixture thật của OKX (ts đặt lại theo đồng hồ giả), đếm số lần gọi, có thể bật lỗi."""
    def __init__(self, clock: Clock):
        self.clock, self.calls, self.fail, self.override = clock, [], None, None

    def __call__(self, path, params, timeout=3.0):
        self.calls.append((path, dict(params)))
        if self.fail:
            raise self.fail
        if self.override is not None:
            return self.override
        if path == okx_feed.OKX_PATHS['tickers']:
            d = json.loads(json.dumps(TICKERS))
            for t in d['data']:
                t['ts'] = str(self.clock.t - 200)
            return d
        if path == okx_feed.OKX_PATHS['mark']:
            return MARKS
        if path in (okx_feed.OKX_PATHS['candles'], okx_feed.OKX_PATHS['history_candles']):
            return CANDLES
        if path == market.OKX_PATHS['books']:
            d = json.loads(json.dumps(BOOK))
            d['data'][0]['ts'] = str(self.clock.t - 100)
            return d
        d = json.loads(json.dumps(TRADES))
        for i, t in enumerate(d['data']):
            t['ts'] = str(self.clock.t - 1000 * (i + 1))
        return d


def use_clock(monkeypatch, api):
    clk = Clock()
    monkeypatch.setattr(market, 'now_ms', clk)
    monkeypatch.setattr(svc, '_now_ms', clk)
    api.app.state.okx_http = fake = FakeOkx(clk)
    return clk, fake
