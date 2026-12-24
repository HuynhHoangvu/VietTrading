"""Đối tác IB và Trader Referral: quy tắc thuần và thao tác cây IB có hiệu lực theo thời gian. Cây IB tách khỏi cây nhân sự và phân công khách."""
import secrets
from dataclasses import replace
from datetime import datetime

from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance.commission import IbNode, TreeError, validate_tree

from ..core.errors import ApiError
from ..crm.ib import load_nodes

IB_TRANSITIONS = {('active', 'suspended'), ('suspended', 'active'), ('active', 'terminated'), ('suspended', 'terminated')}
BLOCKS_ACCRUAL = ('suspended', 'terminated')  # đình chỉ hoặc kết thúc: khách giữ nguyên quan hệ, hoa hồng đã phát sinh giữ trạng thái, ngừng phát sinh mới


def transition_ok(current: str, target: str) -> bool:
    return (current, target) in IB_TRANSITIONS


def apply_move(nodes: dict[int, IbNode], user_id: int, new_parent: int | None, move_subtree: bool) -> dict[int, IbNode]:
    """Cây đề xuất sau khi chuyển user_id dưới new_parent. move_subtree=False: các con trực tiếp được nối lên cha cũ của user_id. Hàm thuần."""
    out, old_parent = dict(nodes), nodes[user_id].parent_id
    if not move_subtree:
        for uid, n in nodes.items():
            if n.parent_id == user_id:
                out[uid] = replace(n, parent_id=old_parent)
    out[user_id] = replace(nodes[user_id], parent_id=new_parent)
    return out


def propose(nodes: dict[int, IbNode], user_id: int, new_parent: int | None, move_subtree: bool) -> dict[int, IbNode]:
    """apply_move rồi kiểm bất biến cây (không vòng lặp, rebate con không vượt cha). Lỗi thì ApiError 422 invalid_ib_tree."""
    if user_id not in nodes or (new_parent is not None and new_parent not in nodes):
        raise ApiError(404, 'not_found', 'Nút IB không tồn tại.')
    if new_parent == user_id:
        raise ApiError(422, 'invalid_ib_tree', 'Nút không thể là cha của chính nó.')
    new = apply_move(nodes, user_id, new_parent, move_subtree)
    try:
        validate_tree(new)
    except TreeError as e:
        raise ApiError(422, 'invalid_ib_tree', str(e)) from None
    return new


def rebuild_closure(s: Session) -> None:
    """Dựng lại ib_closure từ ib_nodes (gọi sau khi đổi cha). shortcut: dựng lại toàn bộ cho cây nhỏ, đổi sang cập nhật cục bộ khi cây lớn."""
    s.execute(text('DELETE FROM ib_closure'))
    s.execute(text('INSERT INTO ib_closure (ancestor_id, descendant_id, depth) WITH RECURSIVE t (a, d, depth) AS ('
                   'SELECT user_id, user_id, 0 FROM ib_nodes UNION ALL SELECT t.a, n.user_id, t.depth + 1 FROM t JOIN ib_nodes n ON n.parent_user_id = t.d) '
                   'SELECT a, d, depth FROM t'))


def apply_change(s: Session, req: dict) -> list[int]:
    """Áp một yêu cầu đổi cây đã duyệt: cập nhật cha, đóng và mở dòng lịch sử quan hệ tại effective_at, dựng lại closure. Trả danh sách nút đổi cha."""
    nodes = load_nodes(s, lock=True)
    new = propose(nodes, req['user_id'], req['new_parent_user_id'], bool(req['move_subtree']))
    changed = [u for u in new if new[u].parent_id != nodes[u].parent_id]
    for u in changed:
        s.execute(text('UPDATE ib_nodes SET parent_user_id = :p WHERE user_id = :u'), {'p': new[u].parent_id, 'u': u})
        s.execute(text('UPDATE ib_relationship_history SET effective_to = :at WHERE user_id = :u AND effective_to IS NULL'), {'at': req['effective_at'], 'u': u})
        s.execute(text('INSERT INTO ib_relationship_history (user_id, parent_user_id, rebate_per_lot, effective_from, request_id) VALUES (:u, :p, :r, :at, :q)'),
                  {'u': u, 'p': new[u].parent_id, 'r': new[u].rebate_per_lot, 'at': req['effective_at'], 'q': req['id']})
    if changed:
        rebuild_closure(s)
    return changed


def apply_due(eng) -> int:
    """Áp mọi yêu cầu đã duyệt tới hạn. Yêu cầu không còn hợp lệ (cây đã đổi) thì huỷ. shortcut: gọi lười khi mở màn đối tác, đổi sang worker ở Pha 8."""
    done = 0
    with Session(eng) as s:
        ids = [r[0] for r in s.execute(text("SELECT id FROM ib_tree_change_requests WHERE status = 'approved' AND effective_at <= NOW(3) ORDER BY effective_at, id"))]
    for rid in ids:
        with Session(eng) as s, s.begin():
            req = s.execute(text("SELECT * FROM ib_tree_change_requests WHERE id = :i AND status = 'approved' FOR UPDATE"), {'i': rid}).mappings().first()
            if not req:
                continue
            try:
                apply_change(s, dict(req))
                s.execute(text("UPDATE ib_tree_change_requests SET status = 'applied', applied_at = NOW(3) WHERE id = :i"), {'i': rid})
                done += 1
            except ApiError:
                s.execute(text("UPDATE ib_tree_change_requests SET status = 'cancelled' WHERE id = :i"), {'i': rid})
    return done


def parent_at(db: Session, user_id: int, ts: datetime) -> int | None:
    """Cha của một IB tại thời điểm ts (theo lịch sử quan hệ), không phải cha hiện tại."""
    return db.execute(text('SELECT parent_user_id FROM ib_relationship_history WHERE user_id = :u AND effective_from <= :t AND (effective_to IS NULL OR effective_to > :t) '
                           'ORDER BY id DESC LIMIT 1'), {'u': user_id, 't': ts}).scalar()


def chain_at(db: Session, leaf_id: int, ts: datetime) -> list[int]:
    """[leaf, cha, ..., gốc] theo cây tại thời điểm ts. Dùng để tính lại hoặc đối chiếu hoa hồng đúng cây lúc giao dịch."""
    out, cur, seen = [], leaf_id, set()
    while cur is not None and cur not in seen:
        out.append(cur)
        seen.add(cur)
        cur = parent_at(db, cur, ts)
    return out


def set_status(s: Session, user_id: int, to: str, by: int | None, reason: str | None) -> None:
    cur = s.execute(text('SELECT status FROM ib_profiles WHERE user_id = :u'), {'u': user_id}).scalar()
    s.execute(text('UPDATE ib_profiles SET status = :t, status_changed_at = NOW(3) WHERE user_id = :u'), {'t': to, 'u': user_id})
    s.execute(text('INSERT INTO ib_status_history (user_id, from_status, to_status, changed_by, reason) VALUES (:u, :f, :t, :b, :r)'), {'u': user_id, 'f': cur, 't': to, 'b': by, 'r': reason})


def new_trader_code(db: Session) -> str:
    for _ in range(20):
        c = ''.join(secrets.choice('ABCDEFGHJKLMNPQRSTUVWXYZ23456789') for _ in range(8))
        if not db.execute(text('SELECT 1 FROM trader_referral_codes WHERE code = :c UNION SELECT 1 FROM ib_nodes WHERE referral_code = :c'), {'c': c}).first():
            return c
    raise ApiError(500, 'internal_error', 'Không tạo được mã giới thiệu.')
