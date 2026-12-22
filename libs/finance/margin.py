"""Ky quy, equity, muc ky quy, margin call / stop-out.

Cong thuc (Decimal, lam tron tien 8 chu so HALF_EVEN mot lan o ket qua):
  initial_margin = qty * contract_size * price * margin_rate
  equity         = balance + unrealized_pnl
  margin_used    = SUM(margin_used cac vi the mo)           (gia tri co dinh luc mo)
  free_margin    = equity - margin_used
  margin_level % = equity / margin_used * 100               (None neu margin_used = 0)
Trang thai (so sanh CHINH XAC, khong dung gia tri da lam tron, tranh sai o bien):
  stop_out    neu equity <= stop_out_level/100 * margin_used     (uu tien)
  margin_call neu equity <= margin_call_level/100 * margin_used
  ok          nguoc lai (kể ca margin_used = 0)
Equity am => level am => stop_out.
Du ky quy mo lenh moi: free_margin >= initial_margin_moi + phi.
Chon vi the dong khi stop_out: dong tung vi the theo thu tu LO LON NHAT TRUOC (unrealized_pnl tang dan),
hoa nhau thi margin_used lon hon truoc, roi id nho truoc. Moi buoc dong o gia hien tai: balance += pnl,
unrealized -= pnl nen equity KHONG doi, margin_used giam. Dung khi status != stop_out (level > stop_out_level)
hoac het vi the.
"""
from dataclasses import dataclass
from decimal import Decimal
from typing import Optional, Sequence

from .money import CTX, D, add, div, mul, round_money

OK, MARGIN_CALL, STOP_OUT = "ok", "margin_call", "stop_out"
HUNDRED = Decimal(100)


@dataclass(frozen=True)
class OpenPosition:
    id: int
    margin_used: Decimal
    unrealized_pnl: Decimal


def initial_margin(qty, contract_size, price, margin_rate) -> Decimal:
    """initial_margin = qty * contract_size * price * margin_rate (lam tron 8 so)."""
    for n, v in (("qty", qty), ("contract_size", contract_size), ("price", price)):
        if D(v) <= 0:
            raise ValueError(f"{n} phai > 0")
    r = D(margin_rate)
    if not (0 < r <= 1):
        raise ValueError("margin_rate phai trong (0, 1]")
    return round_money(mul(qty, contract_size, price, r))


def equity(balance, unrealized_pnl) -> Decimal:
    """equity = balance + unrealized_pnl."""
    return add(balance, unrealized_pnl)


def total_margin_used(positions: Sequence[OpenPosition]) -> Decimal:
    """margin_used = SUM(margin_used cac vi the mo)."""
    return add(*(p.margin_used for p in positions))


def free_margin(eq, margin_used) -> Decimal:
    """free_margin = equity - margin_used."""
    return add(eq, -D(margin_used))


def margin_level(eq, margin_used) -> Optional[Decimal]:
    """margin_level % = equity / margin_used * 100, lam tron 8 so; None neu margin_used = 0."""
    mu = D(margin_used)
    if mu < 0:
        raise ValueError("margin_used < 0")
    if mu == 0:
        return None
    return round_money(CTX.multiply(div(eq, mu), HUNDRED))


def margin_status(eq, margin_used, margin_call_level, stop_out_level) -> str:
    """'stop_out' neu equity <= stop_out_level/100*margin_used; 'margin_call' neu <= margin_call_level/100*margin_used; con lai 'ok'."""
    mc, so = D(margin_call_level), D(stop_out_level)
    if not (0 < so <= mc):
        raise ValueError("can 0 < stop_out_level <= margin_call_level")
    mu, e = D(margin_used), D(eq)
    if mu == 0:
        return OK
    if e * 100 <= so * mu:
        return STOP_OUT
    if e * 100 <= mc * mu:
        return MARGIN_CALL
    return OK


def can_open(eq, margin_used, new_margin, fee=0) -> bool:
    """True neu free_margin >= new_margin + fee, voi free_margin = equity - margin_used."""
    return free_margin(eq, margin_used) >= add(new_margin, fee)


def stop_out_victims(balance, positions: Sequence[OpenPosition], margin_call_level, stop_out_level) -> list:
    """Danh sach id vi the bi dong (theo thu tu dong) cho toi khi level > stop_out_level.
    Thu tu: unrealized_pnl tang dan (lo lon nhat truoc), margin_used giam dan, id tang dan."""
    open_ = sorted(positions, key=lambda p: (D(p.unrealized_pnl), -D(p.margin_used), p.id))
    eq = equity(balance, add(*(p.unrealized_pnl for p in open_)))  # bat bien khi dong o gia hien tai
    mu = total_margin_used(open_)
    victims = []
    for p in open_:
        if margin_status(eq, mu, margin_call_level, stop_out_level) != STOP_OUT:
            break
        victims.append(p.id)
        mu = add(mu, -D(p.margin_used))
    return victims
