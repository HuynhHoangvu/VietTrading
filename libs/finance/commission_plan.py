"""Plan hoa hồng có phiên bản (Pha 5). Hàm thuần: cùng dữ liệu thì cùng kết quả, tính bằng Decimal, làm tròn theo money.

Ba cách tính: per_lot (USD mỗi lot theo cấp), tiered (như per_lot nhưng mức theo khối lượng lot trong kỳ), revenue_share (tỷ lệ phần phí thực thu).
cpa (thưởng một lần khi đủ điều kiện) có hàm riêng. Cấp 1 là IB trực tiếp của khách, cấp 2 là cha của IB đó, v.v.
Ngân sách mỗi lot (budget_per_lot) là trần tổng chi cho một lot: tổng mức các cấp không được vượt, phần dư thuộc sàn.
Ví dụ: ngân sách 5.00, cấp 1 = 3.00, cấp 2 = 1.50 thì mỗi lot chi 3.00 + 1.50 và dư 0.50 cho sàn; chỉ có một cấp thì chi 3.00.
Hoa hồng KHÔNG phụ thuộc lãi lỗ của khách: chỉ lấy lot hoặc phí thực thu.
"""
from dataclasses import dataclass
from decimal import Decimal

from .money import D, money_mul

CALC_TYPES = ('per_lot', 'tiered', 'revenue_share', 'cpa')
STATUSES = ('pending', 'under_review', 'approved', 'accrued', 'paid', 'rejected', 'reversed')  # accrued = Available (giữ tên cũ trong DB)
_NEXT = {
    'pending': {'under_review', 'approved', 'accrued', 'rejected'},
    'under_review': {'approved', 'rejected'},
    'approved': {'accrued', 'rejected'},
    'accrued': {'paid', 'reversed'},
    'paid': {'reversed'},
}


@dataclass(frozen=True)
class Rule:
    level: int
    rate: Decimal
    tier_min_lots: Decimal = Decimal(0)


@dataclass(frozen=True)
class Plan:
    calc_type: str
    budget_per_lot: Decimal
    rules: tuple


@dataclass(frozen=True)
class Line:
    level: int
    ib_user_id: int
    rate: Decimal
    amount: Decimal


def can_move(current: str, target: str) -> bool:
    return target in _NEXT.get(current, set())


def validate_plan(plan: Plan) -> list[str]:
    """Danh sách mã lỗi, rỗng là hợp lệ. Dùng khi kích hoạt plan."""
    errs: list[str] = []
    if plan.calc_type not in CALC_TYPES:
        errs.append('calc_type_invalid')
    if not plan.rules:
        errs.append('rules_empty')
    if any(D(r.rate) < 0 for r in plan.rules):
        errs.append('rate_negative')
    levels = sorted({r.level for r in plan.rules})
    if levels and levels != list(range(1, levels[-1] + 1)):
        errs.append('levels_not_contiguous')  # cấp phải liên tục từ 1
    if plan.calc_type in ('per_lot', 'tiered'):
        top = {lv: max(D(r.rate) for r in plan.rules if r.level == lv) for lv in levels}
        if sum(top.values(), Decimal(0)) > D(plan.budget_per_lot):
            errs.append('exceeds_budget')  # mức cao nhất của mọi cấp cộng lại vẫn không vượt ngân sách mỗi lot
        if plan.calc_type == 'tiered' and any(D(r.tier_min_lots) < 0 for r in plan.rules):
            errs.append('tier_negative')
    if plan.calc_type == 'revenue_share' and sum((D(r.rate) for r in plan.rules), Decimal(0)) > 1:
        errs.append('share_over_100')
    return errs


def pick_rates(plan: Plan, period_lots=0) -> dict[int, Decimal]:
    """Mức áp dụng theo cấp. tiered: lấy rule có tier_min_lots lớn nhất mà khối lượng kỳ đạt tới; loại khác: tier_min bỏ qua."""
    lots, out = D(period_lots), {}
    for r in sorted(plan.rules, key=lambda r: (r.level, D(r.tier_min_lots))):
        if plan.calc_type == 'tiered' and D(r.tier_min_lots) > lots:
            continue
        out[r.level] = D(r.rate)
    return out


def compute_plan_lines(plan: Plan, chain: list[int], lots, fee_collected=0, period_lots=0) -> list[Line]:
    """chain = [IB trực tiếp, cha, ...]. Cấp không có người thì bỏ (phần dư thuộc sàn). Không trả quá ngân sách hoặc quá phí thực thu."""
    if plan.calc_type == 'cpa':
        return []
    lots, rates, lines = D(lots), pick_rates(plan, period_lots), []
    for i, uid in enumerate(chain, start=1):
        rate = rates.get(i)
        if rate is None:
            break
        base = D(fee_collected) if plan.calc_type == 'revenue_share' else lots
        lines.append(Line(i, uid, rate, money_mul(rate, base)))
    if plan.calc_type != 'revenue_share':
        cap, total = money_mul(D(plan.budget_per_lot), lots), sum((ln.amount for ln in lines), Decimal(0))
        if total > cap:  # chỉ xảy ra khi plan cũ không qua validate_plan: cắt từ cấp trên cùng xuống
            left, out = cap, []
            for ln in lines:
                a = min(ln.amount, left)
                left -= a
                out.append(Line(ln.level, ln.ib_user_id, ln.rate, a))
            lines = out
    return lines


def cpa_amount(plan: Plan, qualified: bool, already_paid: bool) -> Decimal:
    """Thưởng một lần cho mỗi người được giới thiệu: chỉ khi đủ điều kiện và chưa trả. Mức lấy từ rule cấp 1."""
    if plan.calc_type != 'cpa' or not qualified or already_paid:
        return Decimal(0)
    return next((D(r.rate) for r in plan.rules if r.level == 1), Decimal(0))
