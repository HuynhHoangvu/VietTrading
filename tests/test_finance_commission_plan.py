"""Pha 5: phép tính plan hoa hồng (hàm thuần, không cần DB). Ví dụ ngân sách 5 USD mỗi lot chia 3.00 và 1.50, dư 0.50 cho sàn."""
from decimal import Decimal as D

import pytest

from libs.finance.commission_plan import Plan, Rule, can_move, compute_plan_lines, cpa_amount, pick_rates, validate_plan

STD = Plan('per_lot', D('5'), (Rule(1, D('3.00')), Rule(2, D('1.50'))))


def test_worked_example_five_usd_per_lot():
    lines = compute_plan_lines(STD, [10, 11, 12], D('1'))
    assert [(x.level, x.ib_user_id, x.amount) for x in lines] == [(1, 10, D('3.00')), (2, 11, D('1.50'))]  # cấp 3 không có rule
    assert D('5') - sum(x.amount for x in lines) == D('0.50')  # dư thuộc sàn
    assert [x.amount for x in compute_plan_lines(STD, [10], D('2'))] == [D('6.00')]  # chỉ một cấp trong chuỗi


def test_commission_ignores_client_pnl_and_is_deterministic():
    a = compute_plan_lines(STD, [1, 2], D('0.37'))
    assert a == compute_plan_lines(STD, [1, 2], D('0.37'))
    assert sum(x.amount for x in a) <= D('5') * D('0.37')


def test_validate_plan_rules():
    assert validate_plan(STD) == []
    assert 'exceeds_budget' in validate_plan(Plan('per_lot', D('4'), STD.rules))
    assert 'levels_not_contiguous' in validate_plan(Plan('per_lot', D('9'), (Rule(2, D('1')),)))
    assert 'rate_negative' in validate_plan(Plan('per_lot', D('9'), (Rule(1, D('-1')),)))
    assert 'rules_empty' in validate_plan(Plan('per_lot', D('9'), ()))
    assert 'share_over_100' in validate_plan(Plan('revenue_share', D(0), (Rule(1, D('0.7')), Rule(2, D('0.4')))))
    assert 'calc_type_invalid' in validate_plan(Plan('magic', D('1'), (Rule(1, D('1')),)))


def test_tiered_picks_highest_reached_tier_per_level():
    t = Plan('tiered', D('5'), (Rule(1, D('2')), Rule(1, D('3'), D('100')), Rule(2, D('1'))))
    assert pick_rates(t, 50) == {1: D('2'), 2: D('1')}
    assert pick_rates(t, 100) == {1: D('3'), 2: D('1')}
    assert compute_plan_lines(t, [1, 2], D('1'), period_lots=150)[0].amount == D('3')


def test_revenue_share_uses_collected_fee_not_lots():
    r = Plan('revenue_share', D(0), (Rule(1, D('0.30')), Rule(2, D('0.10'))))
    assert [x.amount for x in compute_plan_lines(r, [1, 2], D('5'), fee_collected=D('10'))] == [D('3.00'), D('1.00')]
    assert compute_plan_lines(r, [1, 2], D('5'), fee_collected=0)[0].amount == 0


def test_over_budget_legacy_plan_is_clipped_from_top_level():
    bad = Plan('per_lot', D('4'), STD.rules)  # không qua validate_plan
    assert [x.amount for x in compute_plan_lines(bad, [1, 2], D('1'))] == [D('3.00'), D('1.00')]


def test_cpa_pays_once_when_qualified():
    cpa = Plan('cpa', D(0), (Rule(1, D('25')),))
    assert cpa_amount(cpa, True, False) == D('25')
    assert cpa_amount(cpa, True, True) == 0 and cpa_amount(cpa, False, False) == 0 and cpa_amount(STD, True, False) == 0


@pytest.mark.parametrize('a,b,ok', [('pending', 'accrued', True), ('pending', 'rejected', True), ('under_review', 'approved', True), ('approved', 'accrued', True),
                                    ('accrued', 'paid', True), ('accrued', 'reversed', True), ('paid', 'reversed', True),
                                    ('paid', 'accrued', False), ('rejected', 'accrued', False), ('reversed', 'accrued', False), ('accrued', 'rejected', False)])
def test_entry_state_machine(a, b, ok):
    assert can_move(a, b) is ok
