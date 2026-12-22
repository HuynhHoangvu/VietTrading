"""Vàng kỳ hạn = giá OKX x (1 + basis). Vector giống services/gateway/basis_test.go (tính bằng Fraction, làm tròn nửa lên)."""
from datetime import date, datetime
from decimal import Decimal as D
from fractions import Fraction

import pytest

from services.collector import basis
from services.collector.common import Candle
from services.collector.seed import TERM_CONTRACTS
from services.collector.sources import FakeSource


@pytest.fixture
def model():
    return basis.load()


@pytest.mark.parametrize('price,days,want', [
    ('3600.50', 0, '3600.50'), ('3600.50', 9, '3604.05'), ('3600.50', 68, '3627.33'), ('3600.50', 190, '3675.47'),
    ('3599.95', 365, '3743.95'), ('0.005', 0, '0.01'), ('1234.567', 100, '1248.10'), ('3600.50', 1000, '3995.08')])
def test_scale_matches_go_vectors(model, price, days, want):
    f = 1 + model.annual * Fraction(days, 365)
    assert format(basis.scale(price, f, 2), 'f') == want


def test_days_left_clamped_and_perpetual_zero():
    at = datetime(2026, 12, 22, 23, 59, 59)
    assert basis.days_left(date(2026, 12, 31), at) == 9 and basis.days_left(date(2027, 2, 28), at) == 68 and basis.days_left(date(2027, 6, 30), at) == 190
    assert basis.days_left(date(2026, 12, 31), datetime(2027, 1, 5)) == 0 and basis.days_left(date(2026, 12, 31), datetime(2026, 12, 31, 12)) == 0
    assert basis.days_left(None, at) == 0


def test_perpetual_equals_okx_and_longer_expiry_is_higher(model):
    at = datetime(2026, 12, 22, 10)
    px = {s: D(basis.scale_price(s, '3600.50', at, model)) for s in model.legs}
    assert px['XAU-USD'] == D('3600.50')  # vĩnh cửu: basis 0
    assert px['XAU-USD'] < px['XAU-USD-26Z'] < px['XAU-USD-27G'] < px['XAU-USD-27M']  # càng xa đáo hạn càng cao (basis dương)


def test_negative_or_bad_price_rejected(model):
    with pytest.raises(ValueError):
        basis.scale('-1', Fraction(1), 2)
    with pytest.raises(ValueError):
        basis.scale('abc', Fraction(1), 2)


def test_candles_scaled_by_bar_day_volume_untouched(model):
    t = datetime(2026, 12, 22, 10)
    c = Candle(t, D('3600.50'), D('3601'), D('3599'), D('3600.50'), D('12.5'))
    out = basis.scale_ohlcv('XAU-USD-26Z', [c], model)[0]
    assert (out.open, out.high, out.low, out.close, out.volume, out.open_time) == (D('3604.05'), D('3604.55'), D('3602.55'), D('3604.05'), D('12.5'), t)
    src = basis.ScaledSource(FakeSource({('XAU-USDT-SWAP', '1h'): [c]}), 'XAU-USD-27M', model)
    got = src.fetch_ohlcv('XAU-USDT-SWAP', '1h', None, 10)
    assert src.name == 'okx_basis' and got[0].close == D('3675.47') and got[0].volume == D('12.5')


def test_term_contracts_no_longer_use_the_basis_formula(model):
    """Production dùng giá COMEX thật qua Yahoo cho mọi kỳ hạn vàng: không còn công thức basis trong seed (basis.py chỉ còn để tham khảo/kiểm thử)."""
    for row in TERM_CONTRACTS:
        assert row[11] == 'yahoo' and row[12].endswith('.CMX'), row[0]
