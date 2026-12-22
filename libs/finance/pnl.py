"""Lai lo vi the, phi, SL/TP.

  sign        = +1 mua (buy), -1 ban (sell)
  gross_pnl   = (exit - entry) * qty * contract_size * sign          (lam tron 8 so)
  fee         = lots * commission_per_lot  (moi chieu; mo + dong = 2 lan)
  net_pnl     = gross_pnl - tong phi
SL/TP hop le:  buy: sl < entry < tp ;  sell: tp < entry < sl.
Kich hoat:     buy: SL khi gia <= sl, TP khi gia >= tp ;  sell: SL khi gia >= sl, TP khi gia <= tp.
(Goi voi gia dong cua chieu dong: lenh mua dong bang bid, lenh ban dong bang ask - do dich vu chon.)
"""
from decimal import Decimal
from typing import Optional

from .money import D, add, money_mul, mul, round_money

SIDES = {"buy": 1, "sell": -1}


def _sign(side: str) -> int:
    try:
        return SIDES[side]
    except KeyError:
        raise ValueError(f"side khong hop le: {side}") from None


def gross_pnl(side: str, entry, exit_price, qty, contract_size) -> Decimal:
    """(exit - entry) * qty * contract_size * (+1 buy / -1 sell)."""
    for n, v in (("entry", entry), ("exit", exit_price), ("qty", qty), ("contract_size", contract_size)):
        if D(v) <= 0:
            raise ValueError(f"{n} phai > 0")
    return round_money(mul(D(exit_price) - D(entry), qty, contract_size, _sign(side)))


def fee(lots, commission_per_lot, sides: int = 1) -> Decimal:
    """fee = lots * commission_per_lot * sides (sides = so chieu tinh phi)."""
    if D(lots) <= 0 or D(commission_per_lot) < 0 or sides < 1:
        raise ValueError("tham so phi khong hop le")
    return money_mul(lots, commission_per_lot, sides)


def net_pnl(gross, *fees) -> Decimal:
    """net = gross - SUM(fees)."""
    return add(gross, *(-D(f) for f in fees))


def validate_sl_tp(side: str, entry, sl=None, tp=None) -> None:
    """buy: sl < entry < tp; sell: tp < entry < sl. Sai -> ValueError."""
    s, e = _sign(side), D(entry)
    if sl is not None and (D(sl) - e) * s >= 0:
        raise ValueError("SL sai chieu")
    if tp is not None and (D(tp) - e) * s <= 0:
        raise ValueError("TP sai chieu")


def triggered(side: str, price, sl=None, tp=None) -> Optional[str]:
    """'sl' / 'tp' / None. buy: sl khi price<=sl, tp khi price>=tp; sell nguoc lai. Neu ca hai (du lieu loi) uu tien 'sl'."""
    s, p = _sign(side), D(price)
    if sl is not None and (p - D(sl)) * s <= 0:
        return "sl"
    if tp is not None and (p - D(tp)) * s >= 0:
        return "tp"
    return None
