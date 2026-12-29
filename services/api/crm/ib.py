"""Cây IB: thêm/sửa nút (giữ ib_closure), cây theo phạm vi, hoa hồng chênh lệch ghi bảng commissions."""
import secrets
from decimal import Decimal

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from libs.finance.commission import CommissionLine, IbNode, TreeError, cap_commissions, compute_commissions, path_to_root, validate_tree
from libs.finance.commission_plan import compute_plan_lines
from libs.finance.money import D, round_money

from ..commissions.service import plan_for_ib
from ..core.errors import ApiError
from ..core.rbac import Principal, grant_of, scoped_user_ids


def load_nodes(db: Session, lock: bool = False) -> dict[int, IbNode]:
    rows = db.execute(text('SELECT user_id, parent_user_id, rebate_per_lot FROM ib_nodes' + (' FOR UPDATE' if lock else '')))
    return {r[0]: IbNode(r[0], r[1], D(r[2])) for r in rows}


def _validate(nodes):
    try:
        validate_tree(nodes)
    except TreeError as e:
        raise ApiError(422, 'invalid_ib_tree', str(e)) from None


def new_referral_code(db: Session) -> str:
    """Mã 8 ký tự in hoa/số, bỏ ký tự dễ nhầm (0 O 1 I), không trùng mã có sẵn."""
    for _ in range(20):
        c = ''.join(secrets.choice('ABCDEFGHJKLMNPQRSTUVWXYZ23456789') for _ in range(8))
        if not db.execute(text('SELECT 1 FROM ib_nodes WHERE referral_code = :c'), {'c': c}).first():
            return c
    raise ApiError(500, 'internal_error', 'Không tạo được mã giới thiệu.')


def check_rebate_cap(db: Session, rebate) -> None:
    """Rebate không được vượt trần quy định (platform_settings.ib_max_rebate_per_lot): vượt thì sàn lỗ trên mỗi lot."""
    from ..policy.store import get_decimal
    cap = get_decimal(db, 'ib_max_rebate_per_lot')
    if D(rebate) > cap:
        raise ApiError(422, 'rebate_exceeds_cap', f'Rebate {D(rebate):f} USD/lot vượt trần {cap:f} USD/lot (trần = phí hai chiều).')


def add_ib_node(db: Session, user_id: int, parent_id: int | None, rebate_per_lot) -> None:
    """Thêm nút IB TRONG giao dịch của người gọi (không commit). Chèn (x,x,0) và một dòng closure cho mỗi tổ tiên của cha."""
    role = db.execute(text('SELECT role FROM users WHERE id = :i'), {'i': user_id}).scalar()
    held = db.execute(text("SELECT 1 FROM user_roles WHERE user_id = :i AND role_code = 'ib' AND effective_from <= NOW(3) AND (effective_to IS NULL OR effective_to > NOW(3))"), {'i': user_id}).first()
    if role != 'ib' and not held:  # IB tạo bởi nhân viên (vai trò chính ib) hoặc Trader được duyệt thành IB (có vai trò ib trong user_roles)
        raise ApiError(422, 'invalid_ib_tree', 'Người dùng không có vai trò ib.')
    nodes = load_nodes(db, lock=True)  # khoá toàn cây để hai lần thêm song song không tạo chu trình
    if user_id in nodes:
        raise ApiError(409, 'ib_exists', 'Nút IB đã tồn tại.')
    r = round_money(D(rebate_per_lot))
    check_rebate_cap(db, r)
    nodes[user_id] = IbNode(user_id, parent_id, r)
    _validate(nodes)
    db.execute(text('INSERT INTO ib_nodes (user_id, parent_user_id, rebate_per_lot, referral_code) VALUES (:u, :p, :r, :c)'),
               {'u': user_id, 'p': parent_id, 'r': r, 'c': new_referral_code(db)})
    db.execute(text('INSERT INTO ib_closure (ancestor_id, descendant_id, depth) VALUES (:u, :u, 0)'), {'u': user_id})
    db.execute(text('INSERT INTO ib_relationship_history (user_id, parent_user_id, rebate_per_lot) VALUES (:u, :p, :r)'), {'u': user_id, 'p': parent_id, 'r': r})
    if not db.execute(text('SELECT 1 FROM ib_profiles WHERE user_id = :u'), {'u': user_id}).first():  # nhân viên tạo thẳng: hồ sơ đối tác hoạt động ngay
        db.execute(text("INSERT INTO ib_profiles (user_id, status, decision_reason) VALUES (:u, 'active', 'tạo bởi nhân viên')"), {'u': user_id})
        db.execute(text("INSERT INTO ib_status_history (user_id, from_status, to_status, reason) VALUES (:u, NULL, 'active', 'tạo bởi nhân viên')"), {'u': user_id})
    if parent_id is not None:
        db.execute(text('INSERT INTO ib_closure (ancestor_id, descendant_id, depth) '
                        'SELECT ancestor_id, :u, depth + 1 FROM ib_closure WHERE descendant_id = :p'), {'u': user_id, 'p': parent_id})


def set_rebate(db: Session, user_id: int, rebate_per_lot) -> None:
    """Sửa rebate một nút; kiểm lại con <= cha trên cả cây. Không commit."""
    nodes = load_nodes(db, lock=True)
    if user_id not in nodes:
        raise ApiError(404, 'not_found', 'Nút IB không tồn tại.')
    r = round_money(D(rebate_per_lot))
    check_rebate_cap(db, r)
    nodes[user_id] = IbNode(user_id, nodes[user_id].parent_id, r)
    _validate(nodes)
    db.execute(text('UPDATE ib_nodes SET rebate_per_lot = :r WHERE user_id = :u'), {'r': r, 'u': user_id})
    db.execute(text('UPDATE ib_relationship_history SET effective_to = NOW(3) WHERE user_id = :u AND effective_to IS NULL'), {'u': user_id})
    db.execute(text('INSERT INTO ib_relationship_history (user_id, parent_user_id, rebate_per_lot) VALUES (:u, :p, :r)'), {'u': user_id, 'p': nodes[user_id].parent_id, 'r': r})


_NODE_SQL = ('SELECT n.user_id, n.parent_user_id, u.full_name, n.rebate_per_lot, n.referral_code, {depth} AS depth, '
             '(SELECT COUNT(*) FROM client_profiles cp WHERE cp.ib_user_id = n.user_id) AS client_count '
             'FROM {frm} JOIN users u ON u.id = n.user_id {where} ORDER BY depth, n.user_id')


def tree_for(db: Session, p: Principal) -> list[dict]:
    grant, user_id = grant_of(db, p, 'ib.view'), p.id
    if grant is None:
        return []
    if 'network' not in grant.scopes or 'all' in grant.scopes:
        sql = _NODE_SQL.format(depth='(SELECT MAX(c.depth) FROM ib_closure c WHERE c.descendant_id = n.user_id)',
                               frm='ib_nodes n', where='')
        rows = db.execute(text(sql)).mappings().all()
        ids = scoped_user_ids(db, p, 'ib.view')
        if ids is None:
            return [dict(r) for r in rows]
        # phạm vi phòng, chi nhánh: IB đang phụ trách khách trong phạm vi; cha nằm ngoài thì coi như gốc, không lộ
        mine = {r[0] for r in db.execute(text('SELECT DISTINCT ib_user_id FROM client_profiles WHERE ib_user_id IS NOT NULL AND user_id IN :ids').bindparams(
            bindparam('ids', expanding=True)), {'ids': sorted(ids)})}
        return [{**r, 'parent_user_id': r['parent_user_id'] if r['parent_user_id'] in mine else None} for r in rows if r['user_id'] in mine]
    sql = _NODE_SQL.format(depth='c.depth', frm='ib_closure c JOIN ib_nodes n ON n.user_id = c.descendant_id',
                           where='WHERE c.ancestor_id = :me')
    out = [dict(r) for r in db.execute(text(sql), {'me': user_id}).mappings()]
    for r in out:
        if r['user_id'] == user_id:
            r['parent_user_id'] = None  # cha của chính người gọi nằm ngoài phạm vi, không lộ
        else:
            r['referral_code'] = None  # mã của IB cấp dưới không lộ cho IB cấp trên
    return out


def accrue_commissions(db: Session, trade_id: int) -> list:
    """Tính hoa hồng chênh lệch cho một giao dịch (trade) và ghi bảng commissions TRONG giao dịch của người gọi (không commit).
    Gọi lại không trả hai lần: UNIQUE (trade_id, ib_user_id) + ON DUPLICATE KEY không đổi gì. Bỏ dòng amount = 0.
    Trả danh sách CommissionLine đã tính (kể cả dòng 0) để đối chiếu."""
    row = db.execute(text('SELECT t.qty, cp.ib_user_id, a.mode, t.position_id FROM trades t JOIN positions p ON p.id = t.position_id '
                          'JOIN trading_accounts a ON a.id = p.account_id JOIN client_profiles cp ON cp.user_id = a.user_id '
                          'WHERE t.id = :t'), {'t': trade_id}).first()
    if row is None:
        raise LookupError(f'trade {trade_id} không tồn tại hoặc khách không có hồ sơ')
    if row[1] is None or row[2] != 'live':  # tài khoản demo là tiền ảo, không phát sinh hoa hồng
        return []
    nodes = load_nodes(db)
    blocked = {r[0] for r in db.execute(text("SELECT user_id FROM ib_profiles WHERE status IN ('suspended', 'terminated')"))}  # đối tác bị đình chỉ hoặc kết thúc: ngừng phát sinh mới
    meta = {'plan_id': None, 'plan_version': None, 'status': 'accrued'}
    levels: dict[int, int] = {}
    plan = plan_for_ib(db, row[1])
    grp = db.execute(text('SELECT i.grp FROM positions p JOIN instruments i ON i.id = p.instrument_id WHERE p.id = :p'), {'p': row[3]}).scalar()
    if plan and plan[0]['instrument_group'] in (None, grp):  # plan có phạm vi sản phẩm thì chỉ áp cho nhóm đó, ngoài phạm vi dùng mô hình chênh lệch cũ
        info, pl = plan
        chain = [n.user_id for n in path_to_root(nodes, row[1])]
        period = D(db.execute(text("SELECT COALESCE(SUM(t.qty), 0) FROM trades t JOIN positions p ON p.id = t.position_id JOIN trading_accounts a ON a.id = p.account_id "
                                   "JOIN client_profiles cp ON cp.user_id = a.user_id WHERE cp.ib_user_id = :i AND a.mode = 'live' AND t.created_at >= DATE_FORMAT(NOW(3), '%Y-%m-01')"), {'i': row[1]}).scalar()) \
            if pl.calc_type == 'tiered' else 0
        collected = D(db.execute(text('SELECT COALESCE(SUM(fee), 0) FROM trades WHERE position_id = :p'), {'p': row[3]}).scalar())
        pls = compute_plan_lines(pl, chain, D(row[0]), collected, period)
        lines = [CommissionLine(x.ib_user_id, D(row[0]), x.rate, x.amount) for x in pls]
        levels = {x.ib_user_id: x.level for x in pls}
        meta = {'plan_id': info['id'], 'plan_version': info['version'], 'status': 'pending' if info['requires_review'] else 'accrued'}
    else:
        lines = compute_commissions(nodes, row[1], D(row[0]))
    lines = [ln for ln in lines if ln.ib_user_id not in blocked]
    # chốt chặn: tổng hoa hồng không vượt tổng phí thực thu của vị thế này (mở + đóng). Sản phẩm phí 0 thì không có hoa hồng.
    collected = D(db.execute(text('SELECT COALESCE(SUM(fee), 0) FROM trades WHERE position_id = :p'), {'p': row[3]}).scalar())
    lines = cap_commissions(lines, collected)
    acct = db.execute(text('SELECT account_id FROM positions WHERE id = :p'), {'p': row[3]}).scalar()
    for ln in lines:
        if ln.amount > Decimal(0):
            db.execute(text('INSERT INTO commissions (trade_id, ib_user_id, lots, rate, amount, status, plan_id, plan_version, rule_level, account_id) '
                            'VALUES (:t, :i, :l, :r, :a, :s, :pi, :pv, :lv, :ac) ON DUPLICATE KEY UPDATE id = id'),
                       {'t': trade_id, 'i': ln.ib_user_id, 'l': ln.lots, 'r': ln.rate, 'a': ln.amount, 's': meta['status'], 'pi': meta['plan_id'], 'pv': meta['plan_version'],
                        'lv': levels.get(ln.ib_user_id), 'ac': acct})
    return lines
