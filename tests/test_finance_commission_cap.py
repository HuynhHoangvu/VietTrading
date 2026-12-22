from decimal import Decimal as D

import pytest

from libs.finance.commission import CommissionLine, cap_commissions


def L(*amts):
    return [CommissionLine(i + 1, D(1), D(1), D(a)) for i, a in enumerate(amts)]


def test_under_cap_unchanged():
    assert cap_commissions(L('1', '2'), D('3')) == L('1', '2')


def test_over_cap_scaled_down_never_above_cap():
    out = cap_commissions(L('3', '9'), D('6'))  # tổng 12, cap 6: nhân 1/2
    assert [x.amount for x in out] == [D('1.5'), D('4.5')]
    assert sum(x.amount for x in out) == D('6')


def test_zero_cap_zeroes_everything_and_rounding_floors():
    assert all(x.amount == 0 for x in cap_commissions(L('3', '9'), D(0)))
    out = cap_commissions(L('1', '1', '1'), D('1'))  # 1/3 mỗi dòng, cắt xuống nên tổng <= 1
    assert sum(x.amount for x in out) <= D(1) and all(x.amount == D('0.33333333') for x in out)


def test_negative_cap_rejected():
    with pytest.raises(ValueError):
        cap_commissions(L('1'), D(-1))
