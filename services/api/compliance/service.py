"""Tuân thủ (Pha 9): quyết định xác minh và chuyển trạng thái vụ việc. Thuần, không chạm DB."""

KYC_DECISIONS = {'approve': ('approved', 'verified'), 'reject': ('rejected', 'rejected'), 'needs_info': ('needs_info', 'pending')}  # quyết định -> (trạng thái yêu cầu, client_profiles.kyc_status)
NOTE_REQUIRED = {'reject', 'needs_info'}
CASE_MOVES = {'open': {'in_review', 'escalated', 'closed'}, 'in_review': {'open', 'escalated', 'closed'}, 'escalated': {'in_review', 'closed'}, 'closed': set()}


def case_can_move(frm: str, to: str) -> bool:
    return to in CASE_MOVES.get(frm, set())
