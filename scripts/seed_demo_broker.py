"""Seed dữ liệu mô phỏng cho các màn môi giới (Pha 2 đến 9): tổ chức, pipeline CRM, đối tác, plan hoa hồng, sản phẩm và rủi ro, tài chính,
outbox, tuân thủ, hỗ trợ. Chạy SAU scripts/seed_demo.py và db.migrate. Chạy lại không nhân đôi (mỗi nhóm kiểm theo khoá tự nhiên).

Env: DATABASE_URL (như API), DEMO_DOMAIN (mặc định demo.test). Không đặt mật khẩu mới: người dùng nhân viên và trader tạo ở đây có mật khẩu
ngẫu nhiên không ai biết (không đăng nhập được); xem dữ liệu bằng tài khoản admin/manager của seed_demo.py. Toàn bộ là dữ liệu mô phỏng.
Không tạo hoa hồng (commissions cần lệnh thật) và không đụng tài khoản của seed_demo.py trừ gán IB, chủ sở hữu khách mới.
"""
import json
import os
import secrets
import sys
import uuid
from decimal import Decimal
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.api.core.security import hash_password  # noqa: E402
from services.api.crm.ib import add_ib_node  # noqa: E402
from services.api.crm.ledger import platform_account_id, post  # noqa: E402
from services.api.finance.service import adjustment_tx  # noqa: E402
from services.api.pipeline.service import record_assignment  # noqa: E402

# (tên email, vai trò, họ tên, phòng, nhóm, chức danh)
STAFF = [
    ('giamdoc', 'branch_manager', 'Trần Quốc Bảo', None, None, 'Giám đốc chi nhánh'),
    ('truongphong', 'sales_manager', 'Lê Thu Hà', 'KD', None, 'Trưởng phòng kinh doanh'),
    ('truongnhom', 'team_leader', 'Phạm Đức Minh', 'KD', 'KD-A', 'Trưởng nhóm A'),
    ('sales1', 'sales', 'Nguyễn Minh Anh', 'KD', 'KD-A', 'Nhân viên kinh doanh'),
    ('sales2', 'sales', 'Võ Thanh Tâm', 'KD', 'KD-A', 'Nhân viên kinh doanh'),
    ('sales3', 'sales', 'Đỗ Khánh Linh', 'KD', 'KD-B', 'Nhân viên kinh doanh'),
    ('finance', 'finance', 'Hoàng Mai Chi', 'VH', None, 'Kế toán sổ cái'),
    ('compliance', 'compliance', 'Bùi Gia Huy', 'TT', None, 'Chuyên viên tuân thủ'),
    ('cskh', 'customer_support', 'Ngô Bảo Châu', 'CS', None, 'Chăm sóc khách hàng'),
    ('auditor', 'auditor', 'Đặng Văn Long', 'TT', None, 'Kiểm toán nội bộ'),
]
# reports_to: (người, quản lý)
LINES = [('truongphong', 'giamdoc'), ('truongnhom', 'truongphong'), ('sales1', 'truongnhom'), ('sales2', 'truongnhom'), ('sales3', 'truongphong'),
         ('finance', 'giamdoc'), ('compliance', 'giamdoc'), ('cskh', 'giamdoc'), ('auditor', 'giamdoc')]
IBS = [('ib2', 'IB cấp dưới', 'ib', '3'), ('ib3', 'IB độc lập', None, '4')]  # (email, tên, cha là email, rebate)
TRADERS = [('trader1', 'Lê Hoàng Nam', 'pending'), ('trader2', 'Phạm Thị Lan', 'verified'), ('trader3', 'Trần Văn Khoa', 'pending'), ('trader4', 'Nguyễn Thu Hiền', 'rejected')]
# (họ tên, stage, chủ sở hữu hoặc None, nguồn, ghi chú)
LEADS = [
    ('Khách tiềm năng 01', 'new_lead', None, 'facebook', 'Để lại số điện thoại qua form quảng cáo'),
    ('Khách tiềm năng 02', 'new_lead', None, 'website', None),
    ('Khách tiềm năng 03', 'new_lead', 'sales1', 'referral', 'Do IB giới thiệu'),
    ('Khách tiềm năng 04', 'contacted', 'sales1', 'facebook', 'Gọi lần một, hẹn gọi lại'),
    ('Khách tiềm năng 05', 'contacted', 'sales2', 'zalo', None),
    ('Khách tiềm năng 06', 'interested', 'sales2', 'website', 'Hỏi về ký quỹ vàng'),
    ('Khách tiềm năng 07', 'interested', 'sales3', 'event', 'Gặp tại hội thảo'),
    ('Khách tiềm năng 08', 'registered', 'sales3', 'website', 'Đã đăng ký, chưa xác minh'),
    ('Khách tiềm năng 09', 'verified', 'sales1', 'referral', None),
    ('Khách tiềm năng 10', 'inactive', 'sales2', 'facebook', 'Không nghe máy ba lần'),
]


def main() -> None:
    eng = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)
    domain = os.environ.get('DEMO_DOMAIN', 'demo.test')
    em = lambda n: f'{n}@{domain}'  # noqa: E731
    stats: dict[str, int] = {}
    unusable = hash_password(secrets.token_urlsafe(32))  # không ai biết mật khẩu này

    def user(s: Session, name: str, role: str, full: str) -> int:
        uid = s.execute(text('SELECT id FROM users WHERE email = :e'), {'e': em(name)}).scalar()
        if uid is None:
            uid = s.execute(text('INSERT INTO users (email, password_hash, full_name, role) VALUES (:e, :h, :n, :r)'), {'e': em(name), 'h': unusable, 'n': full, 'r': role}).lastrowid
            stats['users'] = stats.get('users', 0) + 1
        return uid

    with Session(eng) as s, s.begin():
        need = {n: s.execute(text('SELECT id FROM users WHERE email = :e'), {'e': em(n)}).scalar() for n in ('admin', 'manager', 'ib', 'client1', 'client2', 'client3')}
        if not all(need.values()):
            raise SystemExit('Thiếu tài khoản của seed_demo.py, chạy scripts/seed_demo.py trước.')
        admin, manager, ib = need['admin'], need['manager'], need['ib']
        for code, name in (('KD', 'Phòng Kinh doanh'), ('VH', 'Phòng Vận hành và Tài chính'), ('TT', 'Phòng Tuân thủ'), ('CS', 'Phòng Chăm sóc khách hàng')):
            s.execute(text('INSERT IGNORE INTO departments (branch_id, code, name) VALUES (1, :c, :n)'), {'c': code, 'n': name})
        dept = {c: i for i, c in s.execute(text('SELECT id, code FROM departments WHERE branch_id = 1')).all()}
        for code, name in (('KD-A', 'Nhóm A'), ('KD-B', 'Nhóm B')):
            s.execute(text('INSERT IGNORE INTO teams (department_id, code, name) VALUES (:d, :c, :n)'), {'d': dept['KD'], 'c': code, 'n': name})
        team = {c: i for i, c in s.execute(text('SELECT id, code FROM teams WHERE department_id = :d'), {'d': dept['KD']}).all()}
        ids: dict[str, int] = {}
        for name, role, full, d, t, title in STAFF:
            ids[name] = user(s, name, role, full)
            if not s.execute(text('SELECT 1 FROM staff_profiles WHERE user_id = :u'), {'u': ids[name]}).first():
                s.execute(text('INSERT INTO staff_profiles (user_id, branch_id, department_id, team_id, job_title) VALUES (:u, 1, :d, :t, :j)'),
                          {'u': ids[name], 'd': dept.get(d), 't': team.get(t), 'j': title})
                s.execute(text("INSERT INTO staff_assignment_history (user_id, branch_id, department_id, team_id, job_title, changed_by, reason) VALUES (:u, 1, :d, :t, :j, :b, 'seed mô phỏng')"),
                          {'u': ids[name], 'd': dept.get(d), 't': team.get(t), 'j': title, 'b': admin})
        for who, mgr in LINES:
            if not s.execute(text('SELECT 1 FROM staff_reporting_lines WHERE user_id = :u AND effective_to IS NULL'), {'u': ids[who]}).first():
                s.execute(text('INSERT INTO staff_reporting_lines (user_id, manager_user_id, changed_by) VALUES (:u, :m, :b)'), {'u': ids[who], 'm': ids[mgr], 'b': admin})
        for name, full, kyc in TRADERS:
            ids[name] = user(s, name, 'client', full)
            s.execute(text('INSERT INTO client_profiles (user_id, ib_user_id, kyc_status) VALUES (:u, :i, :k) ON DUPLICATE KEY UPDATE user_id = user_id'),
                      {'u': ids[name], 'i': ib if name in ('trader1', 'trader2') else None, 'k': kyc})
            if not s.execute(text('SELECT 1 FROM trading_accounts WHERE user_id = :u'), {'u': ids[name]}).first():
                s.execute(text("INSERT INTO trading_accounts (user_id, currency, leverage, mode) VALUES (:u, 'USD', 20, 'demo')"), {'u': ids[name]})
        for name, full, parent, rebate in IBS:
            ids[name] = user(s, name, 'ib', full)
            if not s.execute(text('SELECT 1 FROM ib_nodes WHERE user_id = :u'), {'u': ids[name]}).first():
                add_ib_node(s, ids[name], ib if parent == 'ib' else None, rebate)
                stats['ib_nodes'] = stats.get('ib_nodes', 0) + 1

        if not s.execute(text('SELECT 1 FROM crm_leads WHERE email = :e'), {'e': em('lead01')}).first():
            for i, (full, stage, owner, src, note) in enumerate(LEADS, 1):
                lid = s.execute(text('INSERT INTO crm_leads (full_name, email, phone, source, stage, owner_user_id, note, created_by, created_at) '
                                     'VALUES (:n, :e, :p, :src, :st, :o, :nt, :b, NOW(3) - INTERVAL :d DAY)'),
                                {'n': full, 'e': em(f'lead{i:02d}'), 'p': f'09000000{i:02d}', 'src': src, 'st': stage, 'o': ids[owner] if owner else None, 'nt': note, 'b': admin, 'd': 14 - i}).lastrowid
                if stage != 'new_lead':
                    s.execute(text("INSERT INTO crm_activities (lead_id, kind, from_value, to_value, actor_user_id) VALUES (:l, 'stage_change', 'new_lead', :t, :a)"),
                              {'l': lid, 't': stage, 'a': ids[owner] if owner else admin})
                    s.execute(text("INSERT INTO crm_activities (lead_id, kind, body, actor_user_id) VALUES (:l, 'call', 'Gọi giới thiệu sản phẩm, khách cần thêm thời gian', :a)"), {'l': lid, 'a': ids[owner] if owner else admin})
                if owner:
                    s.execute(text("INSERT INTO crm_activities (lead_id, kind, to_value, actor_user_id) VALUES (:l, 'assign', :o, :a)"), {'l': lid, 'o': owner, 'a': admin})
                    if stage in ('new_lead', 'contacted', 'interested'):
                        s.execute(text('INSERT INTO crm_tasks (lead_id, owner_user_id, title, due_at) VALUES (:l, :o, :t, NOW(3) + INTERVAL :d DAY)'),
                                  {'l': lid, 'o': ids[owner], 't': 'Gọi lại sau khi khách xem tài liệu', 'd': (i % 4) - 1})  # có việc quá hạn, hôm nay, sắp tới
            done = s.execute(text('SELECT id FROM crm_leads WHERE email = :e'), {'e': em('lead04')}).scalar()
            s.execute(text("INSERT INTO crm_tasks (lead_id, owner_user_id, title, due_at, done_at) VALUES (:l, :o, 'Gửi bảng giá ký quỹ', NOW(3) - INTERVAL 3 DAY, NOW(3) - INTERVAL 2 DAY)"),
                      {'l': done, 'o': ids['sales1']})
            stats['leads'] = len(LEADS)
        # khách thật: card đã có từ backfill hoặc sync_clients; thêm card cho trader mới, giao chủ sở hữu bằng đúng hàm của API (có lịch sử)
        for name, stage, owner in (('trader1', 'registered', 'sales1'), ('trader2', 'verified', 'sales1'), ('trader3', 'registered', 'sales3'), ('trader4', 'inactive', 'sales2')):
            if not s.execute(text('SELECT 1 FROM crm_leads WHERE client_user_id = :u'), {'u': ids[name]}).first():
                s.execute(text("INSERT INTO crm_leads (full_name, email, phone, source, stage, client_user_id, created_by) SELECT full_name, email, phone, 'seed', :st, id, :b FROM users WHERE id = :u"),
                          {'st': stage, 'u': ids[name], 'b': admin})
                record_assignment(s, ids[name], ids[owner], admin, 'seed mô phỏng')
        if s.execute(text("SELECT assigned_to FROM client_profiles WHERE user_id = :u"), {'u': ids['trader2']}).scalar() == ids['sales1']:
            record_assignment(s, ids['trader2'], ids['sales2'], admin, 'Chuyển nhóm theo khu vực')  # một dòng "transferred" trong lịch sử
        for cl, owner in (('client1', 'sales1'), ('client2', 'sales2')):  # khách demo cũ: giao để màn Khách của tôi có dữ liệu
            if s.execute(text('SELECT assigned_to FROM client_profiles WHERE user_id = :u'), {'u': need[cl]}).scalar() is None:
                record_assignment(s, need[cl], ids[owner], admin, 'seed mô phỏng')

        if not s.execute(text('SELECT 1 FROM ib_profiles WHERE user_id = :u'), {'u': ids['trader1']}).first():
            s.execute(text("INSERT INTO ib_profiles (user_id, status, message) VALUES (:u, 'pending', 'Tôi quản lý cộng đồng giao dịch khoảng 2.000 người và muốn làm đối tác.')"), {'u': ids['trader1']})
            s.execute(text("INSERT INTO ib_status_history (user_id, from_status, to_status, changed_by) VALUES (:u, NULL, 'pending', :u)"), {'u': ids['trader1']})
            s.execute(text("INSERT INTO ib_profiles (user_id, status, message, decided_by, decided_at, decision_reason) VALUES (:u, 'rejected', 'Muốn làm IB.', :a, NOW(3) - INTERVAL 2 DAY, 'Chưa đủ thời gian hoạt động')"), {'u': ids['trader4'], 'a': admin})
            s.execute(text("INSERT INTO ib_status_history (user_id, from_status, to_status, changed_by) VALUES (:u, NULL, 'pending', :u)"), {'u': ids['trader4']})
            s.execute(text("INSERT INTO ib_status_history (user_id, from_status, to_status, changed_by, reason) VALUES (:u, 'pending', 'rejected', :a, 'Chưa đủ thời gian hoạt động')"), {'u': ids['trader4'], 'a': admin})
        if not s.execute(text("SELECT 1 FROM ib_tree_change_requests WHERE user_id = :u AND status = 'pending'"), {'u': ids['ib2']}).first():
            s.execute(text("INSERT INTO ib_tree_change_requests (user_id, new_parent_user_id, move_subtree, effective_at, reason, requested_by) VALUES (:u, :p, 1, NOW(3) + INTERVAL 3 DAY, 'Chuyển sang nhánh IB độc lập theo thoả thuận', :b)"),
                      {'u': ids['ib2'], 'p': ids['ib3'], 'b': manager})
        s.execute(text('INSERT IGNORE INTO trader_referral_codes (user_id, code) VALUES (:u, :c)'), {'u': ids['trader2'], 'c': 'TRADER2V'})
        s.execute(text("INSERT IGNORE INTO trader_referrals (referrer_user_id, referred_user_id, status) VALUES (:a, :b, 'qualified')"), {'a': ids['trader2'], 'b': ids['trader3']})

        def plan(key: str, ver: int, name: str, calc: str, budget: str, status: str, review: int, rules: list) -> int:
            pid = s.execute(text('SELECT id FROM commission_plans WHERE plan_key = :k AND version = :v'), {'k': key, 'v': ver}).scalar()
            if pid is None:
                pid = s.execute(text('INSERT INTO commission_plans (plan_key, version, name, calc_type, status, budget_per_lot, requires_review, created_by, approved_by, activated_at, effective_from) '
                                     "VALUES (:k, :v, :n, :c, :st, :b, :r, :u, :ap, IF(:st = 'active', NOW(3), NULL), IF(:st = 'active', NOW(3), NULL))"),
                                {'k': key, 'v': ver, 'n': name, 'c': calc, 'st': status, 'b': budget, 'r': review, 'u': manager, 'ap': admin if status == 'active' else None}).lastrowid
                for lv, rate, tier in rules:
                    s.execute(text('INSERT INTO commission_rules (plan_id, level, rate, tier_min_lots) VALUES (:p, :l, :r, :t)'), {'p': pid, 'l': lv, 'r': rate, 't': tier})
                stats['plans'] = stats.get('plans', 0) + 1
            return pid
        std1 = plan('STD', 1, 'Tiêu chuẩn', 'per_lot', '5', 'active', 0, [(1, '3.00', '0'), (2, '1.50', '0')])
        plan('STD', 2, 'Tiêu chuẩn (nháp, tăng cấp 1)', 'per_lot', '6', 'draft', 0, [(1, '3.50', '0'), (2, '2.00', '0')])
        plan('VIP', 1, 'VIP theo khối lượng', 'tiered', '7', 'draft', 1, [(1, '3.50', '0'), (1, '4.00', '100'), (2, '1.50', '0'), (2, '2.00', '100')])
        for who in ('ib2', 'ib3'):
            if not s.execute(text('SELECT 1 FROM commission_plan_assignments WHERE ib_user_id = :u AND effective_to IS NULL'), {'u': ids[who]}).first():
                s.execute(text('INSERT INTO commission_plan_assignments (ib_user_id, plan_id, assigned_by) VALUES (:u, :p, :a)'), {'u': ids[who], 'p': std1, 'a': admin})

        if not s.execute(text("SELECT 1 FROM instrument_param_changes WHERE reason LIKE 'seed:%'")).first():
            xau = s.execute(text("SELECT id, margin_rate FROM instruments WHERE symbol = 'XAU-USD'")).mappings().first()
            other = s.execute(text("SELECT id, maintenance_rate FROM instruments WHERE status = 'active' AND symbol <> 'XAU-USD' ORDER BY id LIMIT 1")).mappings().first()
            if xau:
                new = min(Decimal(1), (Decimal(xau['margin_rate']) * Decimal('1.25')).quantize(Decimal('0.0001')))
                s.execute(text("INSERT INTO instrument_param_changes (instrument_id, old_values, new_values, reason, requested_by) VALUES (:i, :o, :n, 'seed: tăng ký quỹ vàng khi biến động lớn', :u)"),
                          {'i': xau['id'], 'o': json.dumps({'margin_rate': str(xau['margin_rate'])}), 'n': json.dumps({'margin_rate': str(new)}), 'u': manager})
            if other:
                s.execute(text("INSERT INTO instrument_param_changes (instrument_id, status, old_values, new_values, reason, requested_by, decided_by, decided_at) "
                               "VALUES (:i, 'rejected', :o, :n, 'seed: nới ký quỹ duy trì, bị từ chối', :u, :a, NOW(3) - INTERVAL 1 DAY)"),
                          {'i': other['id'], 'o': json.dumps({'maintenance_rate': str(other['maintenance_rate'])}), 'n': json.dumps({'maintenance_rate': str(Decimal(other['maintenance_rate']) * Decimal('0.8'))}), 'u': manager, 'a': admin})
        s.execute(text("INSERT IGNORE INTO risk_limits (scope_kind, scope_value, max_open_lots, updated_by) VALUES ('global', '', 500, :u)"), {'u': admin})
        s.execute(text("INSERT INTO risk_limits (scope_kind, scope_value, max_open_lots, updated_by) SELECT 'instrument', 'XAU-USD', 100, :u FROM instruments WHERE symbol = 'XAU-USD' ON DUPLICATE KEY UPDATE scope_kind = scope_kind"), {'u': admin})

    counter = platform_account_id(eng, 'platform_clearing', 'USD')
    with Session(eng) as s, s.begin():
        if not s.execute(text("SELECT 1 FROM ledger_adjustments WHERE reason LIKE 'seed:%'")).first():
            fin = ids['finance']
            rows = [(ids['trader2'], '75', 'seed: hoàn phí giao dịch bị tính trùng', 'posted', admin),
                    (ids['trader3'], '30', 'seed: bù chênh lệch tỷ giá khi nạp', 'pending', None),
                    (ids['trader4'], '500', 'seed: thưởng ngoài chương trình', 'rejected', admin)]
            for uid, amount, reason, status, decider in rows:
                aid = s.execute(text('INSERT INTO ledger_adjustments (user_id, amount, reason, requested_by, requested_at) VALUES (:u, :a, :r, :b, NOW(3) - INTERVAL 1 DAY)'),
                                {'u': uid, 'a': amount, 'r': reason, 'b': fin}).lastrowid
                tid = None
                if status == 'posted':
                    s.execute(text("INSERT IGNORE INTO ledger_accounts (owner_user_id, kind, currency) VALUES (:u, 'client_cash', 'USD')"), {'u': uid})
                    target = s.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id = :u AND kind = 'client_cash' AND currency = 'USD'"), {'u': uid}).scalar_one()
                    tid = post(s, adjustment_tx(aid, target, counter, amount, 'USD'), ref_type='ledger_adjustment', ref_id=aid, created_by=admin, description=reason[:255])
                if status != 'pending':
                    s.execute(text('UPDATE ledger_adjustments SET status = :st, decided_by = :d, decided_at = NOW(3), reject_reason = :rr, ledger_transaction_id = :t WHERE id = :i'),
                              {'st': status, 'd': decider, 'rr': 'Không có quyết định của quản lý' if status == 'rejected' else None, 't': tid, 'i': aid})
            stats['adjustments'] = len(rows)

        if not s.execute(text("SELECT 1 FROM outbox_events WHERE idempotency_key = 'seed:outbox:1'")).first():
            for n in range(1, 6):
                eid = s.execute(text("INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload, idempotency_key, correlation_id, status, attempts, processed_at, created_at) "
                                     "VALUES ('funding.completed', 'funding_request', :a, :p, :k, :c, 'done', 1, NOW(3) - INTERVAL :h HOUR, NOW(3) - INTERVAL :h HOUR)"),
                                {'a': n, 'p': json.dumps({'funding_request_id': n, 'seed': True}), 'k': f'seed:outbox:{n}', 'c': str(uuid.uuid4()), 'h': n}).lastrowid
                s.execute(text("INSERT INTO outbox_consumer_log (event_id, consumer) VALUES (:e, 'crm.sync')"), {'e': eid})
            s.execute(text("INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload, idempotency_key, correlation_id, status, attempts, max_attempts, last_error, processed_at) "
                           "VALUES ('trade.closed', 'trade', 999999, :p, 'seed:outbox:dead', :c, 'dead', 5, 5, 'trade_not_found: 999999 (sự kiện mô phỏng)', NOW(3) - INTERVAL 30 MINUTE)"),
                      {'p': json.dumps({'trade_id': 999999, 'seed': True}), 'c': str(uuid.uuid4())})
            stats['outbox'] = 6

        if not s.execute(text('SELECT 1 FROM kyc_requests WHERE user_id = :u'), {'u': ids['trader1']}).first():
            comp = ids['compliance']
            for name, status, note, docs in (('trader1', 'pending', None, ('id_card', 'selfie')), ('trader2', 'approved', 'Hồ sơ đầy đủ', ('id_card', 'selfie', 'address_proof')),
                                             ('trader3', 'needs_info', 'Ảnh CCCD mờ, vui lòng gửi lại', ('id_card',)), ('trader4', 'rejected', 'Giấy tờ hết hạn', ('passport',))):
                kid = s.execute(text('INSERT INTO kyc_requests (user_id, status, submitted_at, reviewed_by, reviewed_at, review_note) '
                                     "VALUES (:u, :st, NOW(3) - INTERVAL 3 DAY, :r, IF(:st = 'pending', NULL, NOW(3) - INTERVAL 1 DAY), :n)"),
                                {'u': ids[name], 'st': status, 'r': None if status == 'pending' else comp, 'n': note}).lastrowid
                for d in docs:
                    s.execute(text('INSERT INTO verification_documents (kyc_request_id, doc_type, file_name) VALUES (:k, :t, :f)'), {'k': kid, 't': d, 'f': f'{name}_{d}.jpg'})
            for uid, kind, sev, st, summary, res, assignee, closed in (
                    (ids['trader4'], 'kyc_review', 'medium', 'in_review', 'Giấy tờ KYC bị từ chối, khách khiếu nại', None, comp, False),
                    (ids['trader2'], 'suspicious_activity', 'high', 'open', 'Nạp và rút liên tiếp trong một giờ', None, None, False),
                    (None, 'sanction_screening', 'low', 'closed', 'Rà soát danh sách trừng phạt định kỳ', 'Không phát hiện trùng khớp', comp, True)):
                cid = s.execute(text('INSERT INTO compliance_cases (user_id, kind, severity, status, summary, resolution, opened_by, assigned_to, closed_at) '
                                     'VALUES (:u, :k, :sv, :st, :s, :r, :o, :a, IF(:c, NOW(3), NULL))'),
                                {'u': uid, 'k': kind, 'sv': sev, 'st': st, 's': summary, 'r': res, 'o': comp, 'a': assignee, 'c': closed}).lastrowid
                s.execute(text('INSERT INTO compliance_case_notes (case_id, author_user_id, body) VALUES (:c, :a, :b)'), {'c': cid, 'a': comp, 'b': 'Đã mở hồ sơ, đang đối chiếu giấy tờ và lịch sử giao dịch.'})
            stats['kyc'] = 4

        if not s.execute(text("SELECT 1 FROM tickets WHERE subject LIKE 'Không đăng nhập được 2FA%'")).first():
            cs = ids['cskh']
            for uid, subj, cat, pri, st, asg, sla_h, first, body in (
                    (ids['trader1'], 'Không đăng nhập được 2FA', 'account', 'high', 'open', cs, -2, False, 'Tôi mất điện thoại, không nhận được mã xác thực.'),
                    (ids['trader2'], 'Hỏi về phí qua đêm', 'trading', 'normal', 'pending', cs, 20, True, 'Phí qua đêm của vàng tính thế nào?'),
                    (ids['trader3'], 'Rút tiền chưa về', 'funding', 'urgent', 'open', None, 1, False, 'Tôi rút hôm qua mà chưa thấy tiền.'),
                    (ids['trader4'], 'Xác minh tài khoản bị từ chối', 'kyc', 'normal', 'resolved', cs, 5, True, 'Vì sao hồ sơ của tôi bị từ chối?'),
                    (ids['trader2'], 'Cảm ơn hỗ trợ', 'other', 'low', 'closed', cs, 40, True, 'Cảm ơn bạn đã giúp.')):
                tid = s.execute(text('INSERT INTO tickets (user_id, subject, category, priority, status, assigned_to, sla_due_at, first_response_at, resolved_at, created_at) '
                                     "VALUES (:u, :s, :c, :p, :st, :a, NOW(3) + INTERVAL :h HOUR, IF(:f, NOW(3) - INTERVAL 1 HOUR, NULL), IF(:st IN ('resolved','closed'), NOW(3) - INTERVAL 30 MINUTE, NULL), NOW(3) - INTERVAL 1 DAY)"),
                                {'u': uid, 's': subj, 'c': cat, 'p': pri, 'st': st, 'a': asg, 'h': sla_h, 'f': first}).lastrowid
                s.execute(text('INSERT INTO ticket_messages (ticket_id, author_user_id, body) VALUES (:t, :a, :b)'), {'t': tid, 'a': uid, 'b': body})
                if first:
                    s.execute(text('INSERT INTO ticket_messages (ticket_id, author_user_id, body) VALUES (:t, :a, :b)'), {'t': tid, 'a': cs, 'b': 'Chào bạn, bộ phận hỗ trợ đã nhận yêu cầu và đang kiểm tra.'})
                    s.execute(text('INSERT INTO ticket_messages (ticket_id, author_user_id, body, is_internal) VALUES (:t, :a, :b, 1)'), {'t': tid, 'a': cs, 'b': 'Ghi chú nội bộ: đã đối chiếu với bộ phận tài chính.'})
            stats['tickets'] = 5
    print('seed môi giới xong:', stats or 'không có gì mới (đã seed trước đó)')
    print('Người dùng mới có mật khẩu ngẫu nhiên không ai biết; xem dữ liệu bằng admin/manager.')


if __name__ == '__main__':
    main()
