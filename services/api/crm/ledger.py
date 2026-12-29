"""Sổ cái, tóm tắt tài khoản, yêu cầu nạp/rút. Mọi tính toán tiền đi qua libs.finance (Decimal)."""
import json
import re
from decimal import Decimal

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from libs.finance import funding as ff
from libs.finance import ledger as fl
from libs.finance import margin as fm
from libs.finance.money import D, add, round_money
from libs.finance.pnl import gross_pnl
from services.api.trading.fxrate import usd_factor

from ..core.audit import _clean, write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, grant_of, scoped_user_ids
from ..outbox.service import emit
from ..policy.store import get_decimal
from ..trading.prices import is_fresh, now_ms

AMOUNT_RE = re.compile(r'^[0-9]{1,12}(\.[0-9]{1,8})?$')


def fmt(d) -> str:
    return None if d is None else format(round_money(d), 'f')  # luôn 8 chữ số thập phân, không ký hiệu khoa học


def iso(dt) -> str | None:
    return None if dt is None else dt.isoformat(timespec='milliseconds') + 'Z'  # DB lưu UTC


def parse_amount(s: str) -> Decimal:
    if not AMOUNT_RE.match(s or ''):
        raise ApiError(422, 'validation_error', 'amount phải là chuỗi thập phân dương, tối đa 8 chữ số thập phân.')
    a = D(s)
    if a <= 0 or a != round_money(a):
        raise ApiError(422, 'validation_error', 'amount phải > 0.')
    return a


def cash_kind(mode: str) -> str:
    return 'client_cash' if mode == 'live' else 'client_cash_demo'  # tiền ảo ở ví riêng, không lẫn vào báo cáo nạp/rút


def client_cash_id(db: Session, user_id: int, currency: str, mode: str = 'live') -> int:
    k = cash_kind(mode)
    db.execute(text("INSERT IGNORE INTO ledger_accounts (owner_user_id, kind, currency) VALUES (:u, :k, :c)"), {'u': user_id, 'k': k, 'c': currency})
    return db.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id = :u AND kind = :k AND currency = :c"),
                      {'u': user_id, 'k': k, 'c': currency}).scalar_one()


def platform_account_id(engine, kind: str, currency: str) -> int:
    """Tài khoản nền tảng (owner NULL): UNIQUE không chặn trùng khi owner NULL nên tạo dưới GET_LOCK, giao dịch riêng, rồi commit trước khi dùng."""
    sel = text('SELECT MIN(id) FROM ledger_accounts WHERE owner_user_id IS NULL AND kind = :k AND currency = :c')
    with engine.connect() as c:
        v = c.execute(sel, {'k': kind, 'c': currency}).scalar()
        if v:
            return v
        if not c.execute(text("SELECT GET_LOCK('crm_platform_accounts', 10)")).scalar():
            raise ApiError(503, 'dependency_unavailable')
        try:
            v = c.execute(sel, {'k': kind, 'c': currency}).scalar()
            if not v:
                c.execute(text('INSERT INTO ledger_accounts (owner_user_id, kind, currency) VALUES (NULL, :k, :c)'), {'k': kind, 'c': currency})
                c.commit()
                v = c.execute(sel, {'k': kind, 'c': currency}).scalar()
            return v
        finally:
            c.execute(text("SELECT RELEASE_LOCK('crm_platform_accounts')"))


def ledger_balance(db: Session, ledger_account_id: int, currency: str) -> Decimal:
    v = db.execute(text('SELECT balance FROM v_ledger_balances WHERE ledger_account_id = :a AND currency = :c'),
                   {'a': ledger_account_id, 'c': currency}).scalar()
    return D(v) if v is not None else Decimal(0)


def post(db: Session, tx: fl.LedgerTransaction, *, ref_type: str, ref_id: int, created_by: int, description: str | None = None) -> int:
    """Ghi một giao dịch sổ cái (đã cân bằng bởi libs.finance) trong giao dịch DB của người gọi."""
    r = db.execute(text('INSERT INTO ledger_transactions (idempotency_key, kind, ref_type, ref_id, description, created_by) '
                        'VALUES (:k, :kind, :rt, :ri, :d, :b)'),
                   {'k': tx.idempotency_key, 'kind': tx.kind, 'rt': ref_type, 'ri': ref_id, 'd': description, 'b': created_by})
    tid = r.lastrowid
    for e in tx.entries:
        db.execute(text('INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount, currency) VALUES (:t, :a, :m, :c)'),
                   {'t': tid, 'a': e.account_id, 'm': e.amount, 'c': e.currency})
    return tid


def open_positions_ex(db: Session, account_id: int, provider=None) -> tuple[list[fm.OpenPosition], bool]:
    """Lãi lỗ chưa chốt theo giá phía đóng của nguồn giá hiện tại. Không có provider hoặc giá cũ/thiếu thì tính 0 cho vị thế đó
    và trả complete=False (để giao diện không hiện số 0 như thể là số thật)."""
    rows = db.execute(text("SELECT p.id, p.margin_used, p.side, p.qty, p.entry_price, i.symbol, i.contract_size, i.quote_currency FROM positions p "
                           "JOIN instruments i ON i.id = p.instrument_id WHERE p.account_id = :a AND p.status = 'open' ORDER BY p.id"),
                      {'a': account_id}).mappings().all()
    now, out, complete = now_ms(), [], True
    for r in rows:
        upnl = Decimal(0)
        q = provider.get_quote(r['symbol']) if provider is not None else None
        k = usd_factor(provider, r['quote_currency'], now) if is_fresh(q, now) else None
        if k is not None:
            upnl = gross_pnl(r['side'], D(r['entry_price']), q.bid if r['side'] == 'buy' else q.ask, D(r['qty']), D(r['contract_size'])) * k
        else:
            complete = False
        out.append(fm.OpenPosition(r['id'], D(r['margin_used']), upnl))
    return out, complete


def open_positions(db: Session, account_id: int, provider=None) -> list[fm.OpenPosition]:
    return open_positions_ex(db, account_id, provider)[0]


def account_summary(db: Session, acct: dict, provider=None) -> dict:
    row = db.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id = :u AND kind = :k AND currency = :c"),
                     {'u': acct['user_id'], 'k': cash_kind(acct['mode']), 'c': acct['currency']}).first()
    bal = ledger_balance(db, row[0], acct['currency']) if row else Decimal(0)
    pos, complete = open_positions_ex(db, acct['id'], provider)
    upnl = add(*(p.unrealized_pnl for p in pos))
    eq = fm.equity(bal, upnl)
    mu = fm.total_margin_used(pos)
    ml = fm.margin_level(eq, mu)
    return {'account_id': acct['id'], 'currency': acct['currency'], 'balance': fmt(bal), 'unrealized_pnl': fmt(upnl),
            'equity': fmt(eq), 'margin_used': fmt(mu), 'free_margin': fmt(fm.free_margin(eq, mu)),
            'margin_level': fmt(ml), 'margin_call_level': format(D(acct['margin_call_level']), 'f'),
            'stop_out_level': format(D(acct['stop_out_level']), 'f'), 'prices_complete': complete, 'status': acct['status']}


def get_account(db: Session, account_id: int, lock: bool = False) -> dict:
    r = db.execute(text('SELECT id, user_id, currency, mode, leverage, margin_call_level, stop_out_level, status FROM trading_accounts WHERE id = :i' + (' FOR UPDATE' if lock else '')),
                   {'i': account_id}).mappings().first()
    if not r:
        raise ApiError(404, 'not_found', 'Không có tài khoản giao dịch.')
    return dict(r)


FR_COLS = 'id, user_id, kind, amount, currency, status, requested_at, decided_at, reject_reason, idempotency_key'


# Bản đọc đầy đủ cho phản hồi (có tên khách, người xử lý, tài khoản). KHÔNG dùng với FOR UPDATE (khoá cả bảng users).
FR_SEL = ('SELECT fr.id, fr.user_id, u.full_name AS user_name, '
          '(SELECT ta.id FROM trading_accounts ta WHERE ta.user_id = fr.user_id AND ta.currency = fr.currency AND ta.mode = \'live\') AS account_id, '
          'fr.kind, fr.amount, fr.currency, fr.status, fr.requested_at, fr.decided_by, d.full_name AS decided_by_name, fr.decided_at, '
          'fr.reject_reason, fr.ledger_transaction_id FROM funding_requests fr JOIN users u ON u.id = fr.user_id '
          'LEFT JOIN users d ON d.id = fr.decided_by')
# yêu cầu nằm trong nhánh IB :ibf (chính IB đó và cấp dưới), theo client_profiles.ib_user_id + ib_closure
BRANCH_CLIENTS = ('(SELECT cp.user_id FROM client_profiles cp JOIN ib_closure ic ON ic.descendant_id = cp.ib_user_id WHERE ic.ancestor_id = :ibf)')


def fr_out(r) -> dict:
    return {'id': r['id'], 'user_id': r['user_id'], 'user_name': r['user_name'], 'account_id': r['account_id'], 'kind': r['kind'],
            'amount': fmt(r['amount']), 'currency': r['currency'], 'status': r['status'], 'requested_at': iso(r['requested_at']),
            'decided_by': r['decided_by'], 'decided_by_name': r['decided_by_name'], 'decided_at': iso(r['decided_at']),
            'reject_reason': r['reject_reason'], 'ledger_transaction_id': r['ledger_transaction_id']}


def fr_get(db: Session, where: str, args: dict):
    return db.execute(text(f'{FR_SEL} WHERE {where}'), args).mappings().first()


def _audit_tx(s: Session, action: str, fr_id: int, actor: int, ip: str | None, detail: dict) -> None:
    """Nhật ký trong CÙNG giao dịch với việc ghi sổ: duyệt/từ chối và dấu vết cùng thành công hoặc cùng huỷ."""
    s.execute(text("INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, ip, detail) VALUES (:a, :ac, 'funding_request', :e, :ip, :d)"),
              {'a': actor, 'ac': action, 'e': str(fr_id), 'ip': ip, 'd': json.dumps(_clean(detail), ensure_ascii=False)})


def _other_open_withdrawals(db: Session, user_id: int, currency: str, exclude_id: int = 0) -> list[Decimal]:
    return [D(x[0]) for x in db.execute(
        text("SELECT amount FROM funding_requests WHERE user_id = :u AND kind = 'withdrawal' AND currency = :c "
             "AND status IN ('pending','approved') AND id <> :x"), {'u': user_id, 'c': currency, 'x': exclude_id})]


def _withdraw_code(db: Session, acct: dict, provider=None) -> str:
    """Rút vượt mức: không có ký quỹ đang giữ thì là thiếu số dư, còn lại là thiếu ký quỹ khả dụng."""
    return 'insufficient_margin' if account_summary(db, acct, provider)['margin_used'] != fmt(Decimal(0)) else 'insufficient_balance'


def create_funding(engine, p: Principal, account_id: int, kind: str, amount_s: str, key: str, ip: str | None, provider=None) -> tuple[dict, bool]:
    amount = parse_amount(amount_s)
    try:
        with Session(engine.execution_options(isolation_level='READ COMMITTED')) as s, s.begin():
            acct = get_account(s, account_id)
            if acct['user_id'] != p.id:
                raise ApiError(403, 'forbidden_scope', 'Chỉ chủ tài khoản được tạo yêu cầu nạp/rút.')
            if acct['mode'] != 'live':
                raise ApiError(403, 'account_not_live', 'Nạp/rút chỉ dành cho tài khoản Live. Tài khoản demo dùng Nhận tiền ảo.')
            cash = client_cash_id(s, p.id, acct['currency'], 'live')
            s.execute(text('SELECT id FROM ledger_accounts WHERE id = :i FOR UPDATE'), {'i': cash})  # tuần tự hoá theo tài khoản
            old = fr_get(s, 'fr.user_id = :u AND fr.idempotency_key = :k', {'u': p.id, 'k': key})
            if old:
                if (old['kind'], D(old['amount']), old['currency']) != (kind, amount, acct['currency']):
                    raise ApiError(422, 'idempotency_key_reuse', 'Idempotency-Key đã dùng cho nội dung khác.')
                return fr_out(old), False
            if acct['status'] != 'active':
                raise ApiError(409, 'account_not_tradable', 'Tài khoản không ở trạng thái active.')
            try:
                if kind == 'deposit':
                    ff.check_deposit(amount)
                else:
                    ff.check_withdrawal(amount, account_summary(s, acct, provider)['free_margin'],
                                        _other_open_withdrawals(s, p.id, acct['currency']))
            except ff.FundingError as e:
                raise ApiError(422, _withdraw_code(s, acct, provider) if kind == 'withdrawal' else 'validation_error', str(e)) from None
            new_id = s.execute(text('INSERT INTO funding_requests (user_id, kind, amount, currency, idempotency_key) VALUES (:u, :k, :a, :c, :i)'),
                               {'u': p.id, 'k': kind, 'a': amount, 'c': acct['currency'], 'i': key}).lastrowid
            out = fr_out(fr_get(s, 'fr.id = :i', {'i': new_id}))
    except IntegrityError as e:
        if 'uq_fr_idem' in str(e):  # hai yêu cầu song song cùng khoá, bên kia thắng: coi như phát lại
            with Session(engine) as s:
                old = fr_get(s, 'fr.user_id = :u AND fr.idempotency_key = :k', {'u': p.id, 'k': key})
            if old:
                return fr_out(old), False
        raise
    write_audit(engine, 'funding.create', 'funding_request', out['id'], actor_id=p.id, ip=ip,
                detail={'kind': kind, 'amount': out['amount'], 'account_id': account_id})
    return out, True


# Ngưỡng bốn mắt (platform_settings.four_eyes_usd, admin sửa được, có lịch sử): khoản lớn hơn chỉ manager/admin duyệt; vai trò có funding.decide dưới ngưỡng (risk, finance) bị chặn.


def decide_funding(engine, p: Principal, fr_id: int, decision: str, reason: str | None, ip: str | None, provider=None) -> dict:
    if decision == 'reject' and not (reason or '').strip():
        raise ApiError(422, 'validation_error', 'Từ chối phải có lý do (reason).')
    platform = {}  # tạo tài khoản nền tảng TRƯỚC giao dịch chính (commit riêng, có GET_LOCK)
    target = ff.APPROVED if decision == 'approve' else ff.REJECTED
    denied = denied_from = None
    denied_code = 'self_approval_forbidden'
    with Session(engine.execution_options(isolation_level='READ COMMITTED')) as s, s.begin():
        fr = s.execute(text(f'SELECT {FR_COLS} FROM funding_requests WHERE id = :i FOR UPDATE'), {'i': fr_id}).mappings().first()
        if not fr:
            raise ApiError(404, 'not_found', 'Không có yêu cầu.')
        grant = grant_of(s, p, 'funding.decide')
        if grant is None:
            raise ApiError(403, 'forbidden_role')
        ids = scoped_user_ids(s, p, 'funding.decide')
        if ids is not None and fr['user_id'] not in ids:
            raise ApiError(403, 'forbidden_scope')
        if not ff.can_transition(fr['status'], target):
            raise ApiError(409, 'invalid_transition', f"Yêu cầu đang ở trạng thái {fr['status']}.")
        try:
            ff.transition(fr['status'], target, 'manager', p.id, fr['user_id'])  # quyền đã kiểm bằng funding.decide ở trên, đây chỉ còn kiểm trạng thái và tự duyệt
        except ff.FundingError as e:
            denied, denied_from = str(e), fr['status']
        if denied is None and grant.below_threshold and D(fr['amount']) > (limit := get_decimal(s, 'four_eyes_usd')):
            denied, denied_from, denied_code = f'Khoản trên {fmt(limit)} cần quản lý hoặc quản trị duyệt (bốn mắt).', fr['status'], 'four_eyes_required'
        if denied is None:
            if target == ff.REJECTED:
                s.execute(text("UPDATE funding_requests SET status = 'rejected', decided_by = :b, decided_at = UTC_TIMESTAMP(3), "
                               "reject_reason = :r WHERE id = :i"), {'b': p.id, 'r': reason.strip()[:255], 'i': fr_id})
                action = 'funding.reject'
            else:
                platform['clearing'] = platform_account_id(engine, 'platform_clearing', fr['currency'])
                acct = s.execute(text("SELECT id, user_id, currency, mode, leverage, margin_call_level, stop_out_level, status FROM trading_accounts WHERE user_id = :u AND currency = :c AND mode = 'live'"),
                                 {'u': fr['user_id'], 'c': fr['currency']}).mappings().first()
                if not acct:
                    raise ApiError(409, 'invalid_transition', 'Khách không có tài khoản giao dịch cùng tiền tệ.')
                cash = client_cash_id(s, fr['user_id'], fr['currency'], 'live')
                s.execute(text('SELECT id FROM ledger_accounts WHERE id = :i FOR UPDATE'), {'i': cash})
                amount, key = D(fr['amount']), f"funding:{fr['id']}"
                if fr['kind'] == 'deposit':
                    tx = fl.deposit(key, cash, platform['clearing'], amount, fr['currency'])
                else:
                    try:
                        ff.check_withdrawal(amount, account_summary(s, dict(acct), provider)['free_margin'],
                                            _other_open_withdrawals(s, fr['user_id'], fr['currency'], fr['id']))
                    except ff.FundingError as e:
                        raise ApiError(422, _withdraw_code(s, dict(acct), provider), str(e)) from None
                    tx = fl.withdrawal(key, cash, platform['clearing'], amount, fr['currency'])
                bal = ledger_balance(s, cash, fr['currency'])
                if fl.would_overdraw([fl.PostingEntry(cash, bal, fr['currency'])] if bal != 0 else [], tx, [cash]):
                    raise ApiError(422, 'insufficient_balance', 'Số dư client_cash sẽ âm.')
                tid = post(s, tx, ref_type='funding_request', ref_id=fr['id'], created_by=p.id,
                           description=f"{fr['kind']} #{fr['id']}")
                ff.transition(ff.APPROVED, ff.COMPLETED, 'manager', p.id, fr['user_id'])  # mô phỏng: duyệt = hoàn tất ngay trong cùng giao dịch
                s.execute(text("UPDATE funding_requests SET status = 'completed', decided_by = :b, decided_at = UTC_TIMESTAMP(3), "
                               "ledger_transaction_id = :t WHERE id = :i"), {'b': p.id, 't': tid, 'i': fr_id})
                action = 'funding.approve'
                emit(s, 'funding.completed', 'funding_request', fr_id, {'funding_request_id': fr_id, 'user_id': fr['user_id'], 'kind': fr['kind']})
            out = fr_out(fr_get(s, 'fr.id = :i', {'i': fr_id}))
            _audit_tx(s, action, fr_id, p.id, ip, {'kind': out['kind'], 'user_id': out['user_id'], 'amount': out['amount'],
                                                   'from_status': fr['status'], 'to_status': out['status'], 'reason': (reason or '').strip() or None,
                                                   'ledger_transaction_id': out['ledger_transaction_id']})
    if denied is not None:
        write_audit(engine, 'funding.decision_denied', 'funding_request', fr_id, actor_id=p.id, ip=ip,
                    detail={'reason': denied, 'decision': decision, 'from_status': denied_from})
        raise ApiError(403, denied_code, denied)
    return out
