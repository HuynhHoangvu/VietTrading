"""Pipeline CRM: quy tắc thuần (không chạm DB) và đồng bộ khách thật vào pipeline. Trạng thái CRM tách khỏi KYC, tài khoản, user."""
from sqlalchemy import text
from sqlalchemy.orm import Session

STAGES = ('new_lead', 'contacted', 'interested', 'registered', 'verified', 'funded', 'active', 'inactive')
RANK = {s: i for i, s in enumerate(STAGES)}
CRM_ROLES = ('sales', 'support', 'team_leader', 'sales_manager', 'branch_manager', 'manager', 'admin', 'super_admin')


def fact_stage(kyc_verified: bool, funded: bool, ordered: bool) -> str:
    """Giai đoạn cao nhất mà dữ kiện thật chứng minh cho một khách đã đăng ký."""
    return 'active' if ordered else 'funded' if funded else 'verified' if kyc_verified else 'registered'


def auto_target(current: str, fact: str, applied: str | None = None) -> str | None:
    """Tự đẩy stage khi có dữ kiện MỚI (cao hơn dữ kiện đã áp dụng lần trước). Không kéo lùi card nhân viên đã kéo tay.
    Khách inactive chỉ sống lại khi có nạp tiền hoặc đặt lệnh mới."""
    if applied is not None and RANK[fact] <= RANK[applied]:
        return None
    if current == 'inactive':
        return fact if RANK[fact] >= RANK['funded'] else None
    return fact if RANK[fact] > RANK[current] else None


def record_assignment(s: Session, client_id: int, owner_id: int | None, by: int | None, reason: str | None) -> bool:
    """Đổi chủ sở hữu khách: đóng dòng lịch sử đang mở, mở dòng mới, cập nhật giá trị hiện tại và card CRM. Trả False nếu không đổi."""
    cur = s.execute(text('SELECT assigned_to FROM client_profiles WHERE user_id = :i FOR UPDATE'), {'i': client_id}).scalar()
    if cur == owner_id:
        return False
    s.execute(text('UPDATE client_assignments SET effective_to = NOW(3) WHERE client_user_id = :i AND effective_to IS NULL'), {'i': client_id})
    status = 'unassigned' if owner_id is None else 'transferred' if cur is not None else 'assigned'
    s.execute(text('INSERT INTO client_assignments (client_user_id, owner_user_id, status, assigned_by, reason) VALUES (:c, :o, :s, :b, :r)'),
              {'c': client_id, 'o': owner_id, 's': status, 'b': by, 'r': reason})
    s.execute(text('UPDATE client_profiles SET assigned_to = :o WHERE user_id = :i'), {'o': owner_id, 'i': client_id})
    s.execute(text('UPDATE crm_leads SET owner_user_id = :o WHERE client_user_id = :i'), {'o': owner_id, 'i': client_id})
    return True


def sync_clients(s: Session) -> int:
    """Đưa khách đã đăng ký vào pipeline và đẩy stage theo dữ kiện thật (KYC, nạp tiền, lệnh live). Idempotent.
    shortcut: chạy lười mỗi lần mở bảng, đổi sang consumer của outbox ở Pha 8. Trả số card đã tiến stage."""
    # MySQL không cho UPDATE bảng đang được đọc trong truy vấn con (lỗi 1093), nên chọn trước rồi cập nhật từng dòng
    taken: set[int] = set()
    for lid, uid in s.execute(text("SELECT l.id, u.id FROM crm_leads l JOIN users u ON u.email = l.email AND u.role = 'client' "
                                   "WHERE l.client_user_id IS NULL AND NOT EXISTS (SELECT 1 FROM crm_leads x WHERE x.client_user_id = u.id) ORDER BY l.id")).all():
        if uid not in taken:
            taken.add(uid)
            s.execute(text('UPDATE crm_leads SET client_user_id = :u WHERE id = :i AND client_user_id IS NULL'), {'u': uid, 'i': lid})
    s.execute(text("INSERT INTO crm_leads (full_name, email, phone, source, stage, owner_user_id, client_user_id) "
                   "SELECT u.full_name, u.email, u.phone, 'signup', 'registered', cp.assigned_to, u.id FROM client_profiles cp JOIN users u ON u.id = cp.user_id "
                   "WHERE NOT EXISTS (SELECT 1 FROM crm_leads x WHERE x.client_user_id = cp.user_id)"))
    rows = s.execute(text(
        "SELECT l.id, l.stage, l.auto_stage, cp.kyc_status = 'verified' AS kyc, "
        "EXISTS (SELECT 1 FROM funding_requests f WHERE f.user_id = l.client_user_id AND f.kind = 'deposit' AND f.status = 'completed') AS funded, "
        "EXISTS (SELECT 1 FROM orders o JOIN trading_accounts ta ON ta.id = o.account_id WHERE ta.user_id = l.client_user_id AND ta.mode = 'live') AS ordered "
        "FROM crm_leads l JOIN client_profiles cp ON cp.user_id = l.client_user_id")).mappings().all()
    moved = 0
    for r in rows:
        fs = fact_stage(bool(r['kyc']), bool(r['funded']), bool(r['ordered']))
        to = auto_target(r['stage'], fs, r['auto_stage'])
        if r['auto_stage'] is None or RANK[fs] > RANK[r['auto_stage']]:
            s.execute(text('UPDATE crm_leads SET auto_stage = :f WHERE id = :i'), {'f': fs, 'i': r['id']})
        if to:
            s.execute(text('UPDATE crm_leads SET stage = :t WHERE id = :i'), {'t': to, 'i': r['id']})
            s.execute(text("INSERT INTO crm_activities (lead_id, kind, from_value, to_value, body) VALUES (:i, 'stage_change', :f, :t, 'auto')"), {'i': r['id'], 'f': r['stage'], 't': to})
            moved += 1
    return moved
