"""Plan hoa hồng trong DB: đọc plan đang hiệu lực của IB, tính dòng hoa hồng theo plan. Phép tính thuần nằm ở libs/finance/commission_plan.py."""
from datetime import datetime

from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance.commission_plan import Plan, Rule
from libs.finance.money import D


def load_plan(db: Session, plan_id: int) -> tuple[dict, Plan] | None:
    row = db.execute(text('SELECT id, plan_key, version, name, calc_type, status, budget_per_lot, instrument_group, requires_review, effective_from, effective_to, created_by, approved_by '
                          'FROM commission_plans WHERE id = :i'), {'i': plan_id}).mappings().first()
    if not row:
        return None
    rules = tuple(Rule(r[0], D(r[1]), D(r[2])) for r in db.execute(text('SELECT level, rate, tier_min_lots FROM commission_rules WHERE plan_id = :i ORDER BY level, tier_min_lots'), {'i': plan_id}))
    return dict(row), Plan(row['calc_type'], D(row['budget_per_lot']), rules)


def plan_for_ib(db: Session, ib_user_id: int, at: datetime | None = None) -> tuple[dict, Plan] | None:
    """Plan đang gán cho IB tại thời điểm `at` (mặc định bây giờ) và plan đó đang active. None: IB dùng mô hình chênh lệch cũ."""
    pid = db.execute(text("SELECT a.plan_id FROM commission_plan_assignments a JOIN commission_plans p ON p.id = a.plan_id "
                          "WHERE a.ib_user_id = :u AND a.effective_from <= COALESCE(:t, NOW(3)) AND (a.effective_to IS NULL OR a.effective_to > COALESCE(:t, NOW(3))) AND p.status = 'active' "
                          "ORDER BY a.id DESC LIMIT 1"), {'u': ib_user_id, 't': at}).scalar()
    return load_plan(db, pid) if pid else None
