"""May trang thai nap/rut (funding_requests.status).

Bang chuyen hop le:
  pending  -> approved | rejected | cancelled
  approved -> completed | cancelled
  completed, rejected, cancelled: cuoi (khong chuyen tiep)
Quyen:
  duyet (approve), tu choi (reject), hoan tat (complete), huy khi da approved: vai tro 'admin' hoac 'manager',
    va nguoi duyet KHONG duoc la chinh chu yeu cau (chia tach nhiem vu).
  huy khi pending: chinh chu yeu cau, hoac admin/manager.
  ib, client khong duoc duyet. Moi chuyen trang thai phai ghi audit_log (dich vu chiu trach nhiem).
Rut tien: amount + SUM(yeu cau rut dang pending/approved) <= free_margin (yeu cau dang cho giu cho truoc).
Nap tien: chi can amount > 0.
"""
from decimal import Decimal
from typing import Iterable

from .money import D, add

PENDING, APPROVED, COMPLETED, REJECTED, CANCELLED = "pending", "approved", "completed", "rejected", "cancelled"
STATUSES = (PENDING, APPROVED, COMPLETED, REJECTED, CANCELLED)
TRANSITIONS = {
    PENDING: frozenset({APPROVED, REJECTED, CANCELLED}),
    APPROVED: frozenset({COMPLETED, CANCELLED}),
    COMPLETED: frozenset(),
    REJECTED: frozenset(),
    CANCELLED: frozenset(),
}
APPROVER_ROLES = frozenset({"admin", "manager", "risk"})  # risk chỉ dưới ngưỡng bốn mắt (kiểm ở dịch vụ, cần số tiền)
RESERVING = (PENDING, APPROVED)


class FundingError(ValueError):
    pass


def can_transition(current: str, target: str) -> bool:
    """True neu target in TRANSITIONS[current]."""
    return target in TRANSITIONS.get(current, frozenset())


def check_actor(current: str, target: str, actor_role: str, actor_id: int, requester_id: int) -> None:
    """Kiem quyen theo docstring module; sai -> FundingError."""
    if target == CANCELLED and current == PENDING:
        if actor_id == requester_id or actor_role in APPROVER_ROLES:
            return
        raise FundingError("chi chu yeu cau hoac admin/manager duoc huy")
    if actor_role not in APPROVER_ROLES:
        raise FundingError(f"vai tro {actor_role} khong duoc {current}->{target}")
    if actor_id == requester_id:
        raise FundingError("khong duoc tu duyet yeu cau cua chinh minh")


def transition(current: str, target: str, actor_role: str, actor_id: int, requester_id: int) -> str:
    """Tra ve target neu chuyen hop le va du quyen; nguoc lai FundingError."""
    if current not in TRANSITIONS or target not in TRANSITIONS:
        raise FundingError("trang thai khong biet")
    if not can_transition(current, target):
        raise FundingError(f"chuyen {current}->{target} khong hop le")
    check_actor(current, target, actor_role, actor_id, requester_id)
    return target


def check_withdrawal(amount, free_margin, open_withdrawals: Iterable = ()) -> None:
    """Rut hop le neu amount > 0 va amount + SUM(open_withdrawals) <= free_margin (open = pending/approved)."""
    a = D(amount)
    if a <= 0:
        raise FundingError("so tien rut phai > 0")
    reserved = add(*(D(x) for x in open_withdrawals))
    if add(a, reserved) > D(free_margin):
        raise FundingError("vuot so du kha dung (free_margin) sau khi tru yeu cau rut dang cho")


def check_deposit(amount) -> None:
    """Nap hop le neu amount > 0."""
    if D(amount) <= 0:
        raise FundingError("so tien nap phai > 0")
