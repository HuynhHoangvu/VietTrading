"""Hỗ trợ (Pha 9): SLA phiếu và các chuyển trạng thái hợp lệ. Thuần, không chạm DB."""
from datetime import datetime, timedelta

SLA_HOURS = {'urgent': 1, 'high': 4, 'normal': 24, 'low': 72}  # hạn trả lời đầu tiên tính từ lúc tạo phiếu
MOVES = {'open': {'pending', 'resolved', 'closed'}, 'pending': {'open', 'resolved', 'closed'}, 'resolved': {'open', 'closed'}, 'closed': set()}
AT_RISK_FRACTION = 0.25  # còn dưới 25% thời gian thì cảnh báo sắp trễ


def sla_due(created: datetime, priority: str) -> datetime:
    return created + timedelta(hours=SLA_HOURS[priority])


def sla_state(created: datetime, priority: str, first_response: datetime | None, now: datetime) -> str:
    """'met' đã trả lời đúng hạn, 'breached' trễ (đã trả lời muộn hoặc chưa trả lời mà quá hạn), 'at_risk' sắp trễ, 'ok' còn dư."""
    due = sla_due(created, priority)
    if first_response is not None:
        return 'met' if first_response <= due else 'breached'
    if now > due:
        return 'breached'
    return 'at_risk' if (due - now) < (due - created) * AT_RISK_FRACTION else 'ok'


def can_move(frm: str, to: str) -> bool:
    return to in MOVES.get(frm, set())
