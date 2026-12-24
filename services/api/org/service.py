"""Tổ chức nhân sự: kiểm cây báo cáo và đơn vị. Hàm thuần để test không cần DB."""


def would_cycle(manager_of: dict[int, int | None], user_id: int, new_manager: int | None) -> bool:
    """Đặt new_manager làm quản lý của user_id có tạo vòng lặp (kể cả tự báo cáo cho mình) không. manager_of = quan hệ đang hiệu lực, chưa gồm thay đổi này."""
    cur, seen = new_manager, set()
    while cur is not None:
        if cur == user_id or cur in seen:
            return True
        seen.add(cur)
        cur = manager_of.get(cur)
    return False


def unit_chain_ok(branch: dict | None, dept: dict | None, team: dict | None) -> str | None:
    """Kiểm phòng thuộc chi nhánh, nhóm thuộc phòng, đơn vị còn hoạt động. Trả mã lỗi hoặc None. Mỗi dict là hàng DB (id, status, branch_id / department_id)."""
    if not branch or branch['status'] != 'active':
        return 'org_unit_closed'
    if team and not dept:
        return 'org_unit_mismatch'
    if dept and (dept['branch_id'] != branch['id'] or dept['status'] != 'active'):
        return 'org_unit_mismatch' if dept['branch_id'] != branch['id'] else 'org_unit_closed'
    if team and (team['department_id'] != dept['id'] or team['status'] != 'active'):
        return 'org_unit_mismatch' if team['department_id'] != dept['id'] else 'org_unit_closed'
    return None
