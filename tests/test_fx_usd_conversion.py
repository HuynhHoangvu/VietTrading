"""Quy đổi P&L và ký quỹ cặp ngoại hối có tiền định giá không phải USD (giá giả, không gọi mạng)."""
from decimal import Decimal as D

from libs.finance.pnl import gross_pnl
from services.api.trading.fxrate import usd_factor
from services.api.trading.prices import FakePriceProvider

NOW = 1_000_000


def prov(**px):
    p = FakePriceProvider()
    for s, v in px.items():
        p.set(s, v, v, NOW)
    return p


def test_usd_like_is_one_even_without_rates():
    assert usd_factor(None, 'USD', NOW) == 1 and usd_factor(None, 'USDT', NOW) == 1


def test_jpy_uses_inverse_usdjpy():
    k = usd_factor(prov(USDJPY='160'), 'JPY', NOW)
    assert abs(k - D(1) / D(160)) < D('1e-15')
    gross_jpy = gross_pnl('buy', D('160'), D('161'), D('1'), D('100000'))  # +1 yên x 100.000
    assert round(gross_jpy * k, 2) == D('625.00')


def test_chf_cad_inverse_and_gbp_direct():
    assert abs(usd_factor(prov(USDCHF='0.8'), 'CHF', NOW) - D('1.25')) < D('1e-15')
    assert abs(usd_factor(prov(USDCAD='1.25'), 'CAD', NOW) - D('0.8')) < D('1e-15')
    assert usd_factor(prov(GBPUSD='1.3'), 'GBP', NOW) == D('1.3')


def test_missing_or_stale_rate_returns_none():
    assert usd_factor(prov(), 'JPY', NOW) is None
    assert usd_factor(prov(USDJPY='160'), 'JPY', NOW + 10**9) is None
