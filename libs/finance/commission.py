"""Hoa hong IB nhieu tang theo mo hinh CHENH LECH.

Moi nut co rebate_per_lot (r). Giao dich cua khach thuoc IB la L, duong len goc L = n0, n1, ..., nk (goc).
  cum_i  = round_money(r_i * lots)                 (cap IB i, lam tron 8 so HALF_EVEN)
  amount_0 (la)  = cum_0
  amount_i       = cum_i - cum_{i-1}               (= phan chenh lech (r_i - r_con) * lots, da lam tron nhat quan)
  rate_i         = r_i - r_con (rate_0 = r_0)
Tong amount_i = cum_k = round_money(r_goc * lots) CHINH XAC (ket qua dan-tu-triet), moi amount_i >= 0
(vi r_con <= r_cha va lam tron don dieu). Ham thuan: cung du lieu -> cung ket qua.
Bat bien cay: r >= 0, cha ton tai, khong tu lam cha, r_con <= r_cha, khong chu trinh.
Cac IB co amount = 0 van duoc tra ve (de doi chieu); ledger.commission_payout bo qua.
"""
from dataclasses import dataclass, replace
from decimal import ROUND_DOWN
from decimal import Decimal
from typing import Mapping, Optional

from .money import D, div, money_mul, mul, round_money


class TreeError(ValueError):
    pass


@dataclass(frozen=True)
class IbNode:
    user_id: int
    parent_id: Optional[int]
    rebate_per_lot: Decimal


@dataclass(frozen=True)
class CommissionLine:
    ib_user_id: int
    lots: Decimal
    rate: Decimal
    amount: Decimal


def validate_tree(nodes: Mapping[int, IbNode]) -> None:
    """Kiem: key = user_id, rebate >= 0, cha ton tai, khong tu cha, child.rebate <= parent.rebate, khong chu trinh."""
    for uid, n in nodes.items():
        if n.user_id != uid:
            raise TreeError(f"key {uid} != user_id {n.user_id}")
        if D(n.rebate_per_lot) < 0:
            raise TreeError(f"rebate am o {uid}")
        if n.parent_id is not None:
            if n.parent_id == uid:
                raise TreeError(f"{uid} tu lam cha cua chinh no")
            if n.parent_id not in nodes:
                raise TreeError(f"cha {n.parent_id} cua {uid} khong ton tai")
            if D(n.rebate_per_lot) > D(nodes[n.parent_id].rebate_per_lot):
                raise TreeError(f"rebate con {uid} > rebate cha {n.parent_id}")
    for uid in nodes:
        seen, cur = set(), uid
        while cur is not None:
            if cur in seen:
                raise TreeError(f"chu trinh qua {cur}")
            seen.add(cur)
            cur = nodes[cur].parent_id


def path_to_root(nodes: Mapping[int, IbNode], leaf_id: int) -> list:
    """[leaf, cha, ..., goc]; validate_tree duoc goi truoc."""
    validate_tree(nodes)
    if leaf_id not in nodes:
        raise TreeError(f"IB {leaf_id} khong ton tai")
    out, cur = [], leaf_id
    while cur is not None:
        out.append(nodes[cur])
        cur = nodes[cur].parent_id
    return out


def compute_commissions(nodes: Mapping[int, IbNode], leaf_id: int, lots) -> list:
    """Xem docstring module. Tra ve list CommissionLine tu la len goc."""
    lots = D(lots)
    if lots <= 0:
        raise ValueError("lots phai > 0")
    lines, prev_cum, prev_rate = [], Decimal(0), Decimal(0)
    for n in path_to_root(nodes, leaf_id):
        r = D(n.rebate_per_lot)
        cum = money_mul(r, lots)
        lines.append(CommissionLine(n.user_id, lots, r - prev_rate, cum - prev_cum))
        prev_cum, prev_rate = cum, r
    return lines


def cap_commissions(lines: list, cap) -> list:
    """Hoa hong khong duoc vuot phi thuc thu (cap). Tong <= cap thi giu nguyen; vuot thi nhan moi dong voi cap/tong, cat xuong 8 so (khong bao gio vuot cap)."""
    cap, total = D(cap), sum((ln.amount for ln in lines), Decimal(0))
    if cap < 0:
        raise ValueError("cap am")
    if total <= cap:
        return list(lines)
    q = Decimal(1).scaleb(-8)
    return [replace(ln, amount=div(mul(ln.amount, cap), total).quantize(q, rounding=ROUND_DOWN)) for ln in lines]


def max_payout(nodes: Mapping[int, IbNode], leaf_id: int, lots) -> Decimal:
    """Tran = round_money(rebate_goc * lots)."""
    return money_mul(path_to_root(nodes, leaf_id)[-1].rebate_per_lot, lots)
