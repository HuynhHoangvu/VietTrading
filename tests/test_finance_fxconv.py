"""Quy đổi USD cho ngoại hối: mọi con số tính tay (ghi trong test)."""
from decimal import Decimal as Dc

import pytest

from libs.finance import fxconv as fx, margin as mg, pnl as pl

RATES = {"EURUSD": Dc("1.0707"), "GBPUSD": Dc("1.28"), "USDJPY": Dc("160"), "USDCAD": Dc("1.25")}
rate_of = RATES.get


def test_usd_per():
    assert fx.usd_per("USD", rate_of) == 1
    assert fx.usd_per("EUR", rate_of) == Dc("1.0707")      # có EURUSD
    assert fx.usd_per("JPY", rate_of) == Dc("1") / Dc("160")  # chỉ có USDJPY -> 1/160 = 0.00625
    assert fx.usd_per("CAD", rate_of) == Dc("0.8")          # 1/1.25
    with pytest.raises(LookupError):
        fx.usd_per("CHF", rate_of)


def test_usdjpy_buy_one_lot_hand():
    # mua 1 lot (100000 USD) vào 160.00, đóng 160.50: lãi (160.50-160.00) x 100000 = 50000 JPY; quy đổi theo giá đóng 160.50:
    # 50000 / 160.50 = 311.5264797... USD. Engine cũ coi 50000 là USD (sai gấp ~160 lần).
    gross = pl.gross_pnl("buy", "160.00", "160.50", "1", "100000")
    assert gross == Dc("50000.00000000")
    rates = {"USDJPY": Dc("160.50")}
    assert fx.pnl_usd(gross, "JPY", rates.get) == Dc("311.52647975")  # 50000/160.5 = 311.526479750779


def test_eurusd_unchanged_by_conversion():
    # quote USD: hệ số 1, giữ nguyên kết quả của engine hiện có: (1.0720-1.0700) x 100000 = 200 USD
    gross = pl.gross_pnl("buy", "1.0700", "1.0720", "1", "100000")
    assert gross == Dc("200.00000000") and fx.pnl_usd(gross, "USD", rate_of) == gross


def test_margin_usd_by_hand():
    # margin_rate 1% (đòn bẩy 1:100), 1 lot = 100000 đơn vị tiền cơ sở.
    # EURUSD: 100000 x 1.0707 x 0.01 = 1070.70 USD (trùng công thức cũ qty*cs*price*mr)
    assert fx.initial_margin_usd("1", "100000", "0.01", "EUR", rate_of) == Dc("1070.70000000")
    assert fx.initial_margin_usd("1", "100000", "0.01", "EUR", rate_of) == mg.initial_margin("1", "100000", "1.0707", "0.01")
    # USDJPY: cơ sở là USD: 100000 x 0.01 = 1000 USD (công thức cũ cho 100000 x 160 x 0.01 = 160000: sai)
    assert fx.initial_margin_usd("1", "100000", "0.01", "USD", rate_of) == Dc("1000.00000000")
    # EURJPY: cơ sở EUR -> 100000 x 0.01 x 1.0707 = 1070.70 USD; GBPJPY 0.5 lot: 50000 x 0.01 x 1.28 = 640 USD
    assert fx.initial_margin_usd("0.5", "100000", "0.01", "GBP", rate_of) == Dc("640.00000000")


def test_cross_pnl_eurgbp_by_hand():
    # EURGBP: lãi ra GBP. Mua 1 lot vào 0.8400, đóng 0.8410: 0.001 x 100000 = 100 GBP; GBPUSD 1.28 -> 128 USD
    gross = pl.gross_pnl("buy", "0.8400", "0.8410", "1", "100000")
    assert gross == Dc("100.00000000") and fx.pnl_usd(gross, "GBP", rate_of) == Dc("128.00000000")


def test_validation():
    with pytest.raises(ValueError):
        fx.initial_margin_usd("0", "100000", "0.01", "USD", rate_of)
    with pytest.raises(ValueError):
        fx.initial_margin_usd("1", "100000", "1.5", "USD", rate_of)
