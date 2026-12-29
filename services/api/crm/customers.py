"""CRM: tạo/đọc khách hàng theo phạm vi."""
from decimal import Decimal

from sqlalchemy import bindparam, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from libs.finance.money import D

from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, grant_of, visible_user_ids
from ..core.security import hash_password
from .ledger import BRANCH_CLIENTS, client_cash_id, fmt, iso

SEL = ('SELECT u.id, u.email, u.full_name, u.phone, cp.ib_user_id, cp.assigned_to, asg.full_name AS assigned_name, cp.kyc_status, cp.risk_level '
       'FROM users u JOIN client_profiles cp ON cp.user_id = u.id LEFT JOIN users asg ON asg.id = cp.assigned_to')


def _esc(q: str) -> str:
    return q.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')


def list_customers(db: Session, p: Principal, q: str | None, page: int, size: int, ib_user_id: int | None = None) -> dict:
    where, args = ["u.role = 'client'"], {}
    ids = visible_user_ids(db, p)
    if ids is not None:
        if not ids:
            return {'page': page, 'page_size': size, 'total': 0, 'items': []}
        where.append('u.id IN :ids')
        args['ids'] = sorted(ids)
    if ib_user_id is not None:
        if ids is not None and ib_user_id not in ids:  # lọc ngoài nhánh của mình: 403 (cùng phản hồi dù IB có tồn tại hay không)
            raise ApiError(403, 'forbidden_scope', 'ib_user_id nằm ngoài phạm vi của bạn.')
        where.append(f'u.id IN {BRANCH_CLIENTS}')
        args['ibf'] = ib_user_id
    if q and q.strip():
        where.append('(u.full_name LIKE :q OR u.email LIKE :q)')
        args['q'] = f'%{_esc(q.strip())}%'
    w = ' WHERE ' + ' AND '.join(where)

    def run(sql):
        t = text(sql)
        if 'ids' in args:
            t = t.bindparams(bindparam('ids', expanding=True))
        return t
    total = db.execute(run(f'SELECT COUNT(*) FROM users u JOIN client_profiles cp ON cp.user_id = u.id{w}'), args).scalar()
    rows = db.execute(run(f'{SEL}{w} ORDER BY u.id LIMIT :lim OFFSET :off'), {**args, 'lim': size, 'off': (page - 1) * size}).mappings().all()
    return {'page': page, 'page_size': size, 'total': total, 'items': [dict(r) for r in rows]}


def get_customer(db: Session, p: Principal, cid: int) -> dict:
    """Hồ sơ khách: thông tin, IB phụ trách, tài khoản, tóm tắt nạp/rút (tổng lấy từ sổ cái, chỉ yêu cầu đã ghi sổ)."""
    ids = visible_user_ids(db, p)
    r = db.execute(text('SELECT u.id, u.email, u.full_name, u.phone, cp.ib_user_id, cp.assigned_to, cp.kyc_status, cp.risk_level, ibu.full_name AS ib_name, asg.full_name AS assigned_name, '
                        'u.created_at, cp.note FROM users u JOIN client_profiles cp ON cp.user_id = u.id '
                        "LEFT JOIN users ibu ON ibu.id = cp.ib_user_id LEFT JOIN users asg ON asg.id = cp.assigned_to WHERE u.id = :i AND u.role = 'client'"), {'i': cid}).mappings().first()
    if not r or (ids is not None and cid not in ids):
        raise ApiError(404, 'not_found', 'Không có khách hàng.')  # ngoài phạm vi cũng 404, không lộ sự tồn tại
    out = dict(r)
    out['created_at'] = iso(out['created_at'])
    out['accounts'] = [dict(a) for a in db.execute(text('SELECT id, currency, leverage, status, mode FROM trading_accounts WHERE user_id = :u ORDER BY id'), {'u': cid}).mappings()]
    pending = db.execute(text("SELECT COUNT(*) FROM funding_requests WHERE user_id = :u AND status = 'pending'"), {'u': cid}).scalar()
    sums = db.execute(text("SELECT fr.kind, COALESCE(SUM(ABS(e.amount)), 0) AS total FROM funding_requests fr "
                           "JOIN ledger_entries e ON e.transaction_id = fr.ledger_transaction_id "
                           "JOIN ledger_accounts la ON la.id = e.ledger_account_id AND la.kind = 'client_cash' AND la.owner_user_id = fr.user_id "
                           "WHERE fr.user_id = :u AND fr.ledger_transaction_id IS NOT NULL GROUP BY fr.kind"), {'u': cid}).all()
    tot = {k: D(v) for k, v in sums}
    out['funding_summary'] = {'pending_count': pending, 'total_deposit': fmt(tot.get('deposit', Decimal(0))),
                              'total_withdrawal': fmt(tot.get('withdrawal', Decimal(0)))}
    return out


def create_customer(engine, p: Principal, b, ip: str | None) -> dict:
    email = b.email.strip().lower()
    pw_hash = hash_password(b.password)
    try:
        with Session(engine) as s, s.begin():
            ib_id = b.ib_user_id
            grant = grant_of(s, p, 'customers.create')
            scopes = grant.scopes if grant else frozenset()
            if 'network' in scopes and 'all' not in scopes:
                allowed = {r[0] for r in s.execute(text('SELECT descendant_id FROM ib_closure WHERE ancestor_id = :i'), {'i': p.id})} | {p.id}
                if ib_id is None:
                    ib_id = p.id
                elif ib_id not in allowed:
                    raise ApiError(403, 'forbidden_scope', 'ib_user_id nằm ngoài cây của bạn.')
            if ib_id is not None and not s.execute(text('SELECT 1 FROM ib_nodes WHERE user_id = :i'), {'i': ib_id}).first():
                raise ApiError(422, 'validation_error', 'ib_user_id không phải nút IB.')
            uid = s.execute(text("INSERT INTO users (email, password_hash, full_name, phone, role) VALUES (:e, :h, :n, :ph, 'client')"),
                            {'e': email, 'h': pw_hash, 'n': b.full_name.strip(), 'ph': b.phone}).lastrowid
            s.execute(text('INSERT INTO client_profiles (user_id, ib_user_id, assigned_to) VALUES (:u, :i, :a)'),
                      {'u': uid, 'i': ib_id, 'a': p.id if p.role == 'support' or ('all' not in scopes and scopes & {'assigned', 'team', 'department', 'branch'}) else None})  # người chỉ thấy khách được phân công thì khách họ tạo phải thuộc họ, nếu không tạo xong là mất dấu
            client_cash_id(s, uid, 'USD', 'live')
            s.execute(text("INSERT INTO trading_accounts (user_id, currency, mode) VALUES (:u, 'USD', 'live')"), {'u': uid})
            out = dict(s.execute(text(f'{SEL} WHERE u.id = :i'), {'i': uid}).mappings().one())
    except IntegrityError as e:
        if 'uq_users_email' in str(e):
            raise ApiError(409, 'email_exists', 'Email đã được dùng.') from None
        raise
    write_audit(engine, 'customer.create', 'user', out['id'], actor_id=p.id, ip=ip, detail={'email': email, 'ib_user_id': ib_id})
    return out
