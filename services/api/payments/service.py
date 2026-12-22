"""Đơn nạp tiền (payment_intents): tạo, IPN, trang trả về, danh sách. Tiền vào sổ CHỈ từ process_ipn (chữ ký đúng),
đi qua funding_requests của crm.ledger (create_funding rồi decide_funding bằng người dùng hệ thống payment-gateway)."""
import hashlib
import logging
import re
import secrets
from decimal import Decimal

from sqlalchemy import bindparam, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from libs.finance.money import D, round_money

from ..core import ratelimit
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, visible_user_ids
from ..crm import ledger as crm
from . import vnpay
from .config import PaymentsConfig

log = logging.getLogger('payments')
GATEWAY_EMAIL = 'payment-gateway@system.local'
INT_RE = re.compile(r'^[0-9]{1,12}$')
COLS = ('id, user_id, account_id, provider, amount_vnd, fx_vnd_per_usd, amount_usd, status, txn_ref, provider_txn_no, response_code, '
        'funding_request_id, idempotency_key, created_at, expires_at, paid_at')
RC_STATUS = {'24': 'cancelled', '11': 'expired'}  # vnp_ResponseCode: 24 khách huỷ, 11 hết hạn thanh toán; còn lại 'failed'


def require_enabled(cfg: PaymentsConfig) -> PaymentsConfig:
    why = cfg.disabled_reason()
    if why:
        raise ApiError(503, 'payments_disabled', why)
    return cfg


def intent_out(r) -> dict:
    return {'id': r['id'], 'account_id': r['account_id'], 'user_id': r['user_id'], 'provider': r['provider'],
            'amount_vnd': str(int(r['amount_vnd'])), 'fx_vnd_per_usd': format(D(r['fx_vnd_per_usd']), 'f'),
            'amount_usd': crm.fmt(D(r['amount_usd'])), 'status': r['status'], 'response_code': r['response_code'],
            'funding_request_id': r['funding_request_id'], 'created_at': crm.iso(r['created_at']),
            'expires_at': crm.iso(r['expires_at']), 'paid_at': crm.iso(r['paid_at'])}


def _now(s: Session):
    return s.execute(text('SELECT UTC_TIMESTAMP(3)')).scalar()


def expire_overdue(db: Session) -> int:
    """Chuyển 'created' quá expires_at sang 'expired'. Gọi khi tạo/đọc đơn (lười) thay vì thêm vòng lặp vào worker: không thêm tiến trình,
    kết quả đúng ngay khi ai đó nhìn; IPN và đối soát tự kiểm hạn nên không phụ thuộc job này. Chỉ đổi trạng thái, không đụng sổ cái.
    Không commit: người gọi quyết định (create_intent gọi trong giao dịch đang giữ khoá tài khoản)."""
    return db.execute(text("UPDATE payment_intents SET status = 'expired' WHERE status = 'created' AND expires_at <= UTC_TIMESTAMP(3)")).rowcount


def payment_url(cfg: PaymentsConfig, r, ip: str | None) -> str:
    params = {'vnp_Version': '2.1.0', 'vnp_Command': 'pay', 'vnp_TmnCode': cfg.tmn_code, 'vnp_Amount': str(int(r['amount_vnd']) * 100),
              'vnp_CreateDate': vnpay.vn_time(r['created_at']), 'vnp_CurrCode': 'VND', 'vnp_IpAddr': ip or '127.0.0.1', 'vnp_Locale': 'vn',
              'vnp_OrderInfo': f"Nap tien tai khoan live {r['txn_ref']}", 'vnp_OrderType': 'other', 'vnp_ReturnUrl': cfg.return_url,
              'vnp_ExpireDate': vnpay.vn_time(r['expires_at']), 'vnp_TxnRef': r['txn_ref']}
    return vnpay.build_url(cfg.pay_url, cfg.hash_secret, params)


# ---- tạo đơn ----
def create_intent(engine, redis, cfg: PaymentsConfig, p: Principal, account_id: int, amount_s: str, key: str, ip: str | None) -> tuple[dict, bool]:
    ratelimit.hit(redis, f'rl:pay:create:{p.id}', cfg.rl_create, cfg.rl_window)
    if not INT_RE.match(amount_s or ''):
        raise ApiError(422, 'validation_error', 'amount_vnd phải là số nguyên đồng, không dấu phân cách.')
    amount = int(amount_s)
    fx = cfg.vnd_per_usd.quantize(Decimal('0.0001'))
    try:
        with Session(engine.execution_options(isolation_level='READ COMMITTED')) as s, s.begin():
            a = s.execute(text('SELECT id, user_id, currency, mode, status FROM trading_accounts WHERE id = :i FOR UPDATE'), {'i': account_id}).mappings().first()
            if not a:
                raise ApiError(404, 'not_found', 'Không có tài khoản giao dịch.')
            if a['user_id'] != p.id:
                raise ApiError(403, 'forbidden_scope', 'Chỉ chủ tài khoản được nạp tiền.')
            old = s.execute(text(f'SELECT {COLS} FROM payment_intents WHERE user_id = :u AND idempotency_key = :k'), {'u': p.id, 'k': key}).mappings().first()
            if old:
                if (old['account_id'], int(old['amount_vnd'])) != (account_id, amount):
                    raise ApiError(422, 'idempotency_key_reuse', 'Idempotency-Key đã dùng cho nội dung khác.')
                return {**intent_out(old), 'payment_url': payment_url(cfg, old, ip)}, False
            if a['mode'] != 'live':
                raise ApiError(403, 'account_not_live', 'Chỉ tài khoản live mới nạp qua cổng thanh toán.')
            if a['status'] != 'active' or a['currency'] != 'USD':
                raise ApiError(409, 'account_not_tradable', 'Tài khoản phải ở trạng thái active và tiền tệ USD.')
            usd = round_money(D(amount) / fx)  # chụp một lần, Decimal; không tính lại khi IPN về
            if not cfg.min_vnd <= amount <= cfg.max_vnd or usd <= 0:
                raise ApiError(422, 'payment_amount_out_of_range', f'Số tiền nạp từ {cfg.min_vnd} đến {cfg.max_vnd} VND.')
            expire_overdue(s)
            pending = s.execute(text("SELECT COUNT(*) FROM payment_intents WHERE user_id = :u AND status = 'created' AND expires_at > UTC_TIMESTAMP(3)"),
                                {'u': p.id}).scalar()
            if pending >= cfg.max_pending:
                raise ApiError(429, 'rate_limited', f'Tối đa {cfg.max_pending} đơn đang chờ thanh toán.', {'Retry-After': str(cfg.expire_minutes * 60)})
            new_id = s.execute(text('INSERT INTO payment_intents (user_id, account_id, amount_vnd, fx_vnd_per_usd, amount_usd, txn_ref, idempotency_key, created_at, expires_at) '
                                    'VALUES (:u, :a, :v, :fx, :usd, :t, :k, UTC_TIMESTAMP(3), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL :m MINUTE))'),
                               {'u': p.id, 'a': account_id, 'v': amount, 'fx': fx, 'usd': usd, 't': secrets.token_hex(16), 'k': key, 'm': cfg.expire_minutes}).lastrowid
            row = s.execute(text(f'SELECT {COLS} FROM payment_intents WHERE id = :i'), {'i': new_id}).mappings().one()
            out = {**intent_out(row), 'payment_url': payment_url(cfg, row, ip)}
    except IntegrityError as e:
        if 'uq_pi_idem' in str(e):  # hai yêu cầu song song cùng khoá khác tài khoản: coi như phát lại
            with Session(engine) as s:
                old = s.execute(text(f'SELECT {COLS} FROM payment_intents WHERE user_id = :u AND idempotency_key = :k'), {'u': p.id, 'k': key}).mappings().first()
            if old and (old['account_id'], int(old['amount_vnd'])) == (account_id, amount):
                return {**intent_out(old), 'payment_url': payment_url(cfg, old, ip)}, False
            raise ApiError(422, 'idempotency_key_reuse', 'Idempotency-Key đã dùng cho nội dung khác.') from None
        raise
    write_audit(engine, 'payment.create', 'payment_intent', out['id'], actor_id=p.id, ip=ip,
                detail={'amount_vnd': out['amount_vnd'], 'amount_usd': out['amount_usd'], 'account_id': account_id})
    return out, True


# ---- IPN ----
def _digest(params: dict) -> str:
    return hashlib.sha256((vnpay.hash_data(params) + '|' + str(params.get('vnp_SecureHash', ''))).encode()).hexdigest()  # chỉ băm, không lưu payload


def _event(s: Session, intent_id, kind: str, valid: bool, outcome: str, params: dict, ip) -> None:
    s.execute(text('INSERT INTO payment_events (intent_id, kind, signature_valid, outcome, payload_sha256, ip) VALUES (:i, :k, :v, :o, :h, :ip)'),
              {'i': intent_id, 'k': kind, 'v': int(valid), 'o': outcome[:32], 'h': _digest(params), 'ip': ip})


def _log_event(engine, intent_id, kind, valid, outcome, params, ip) -> None:
    with Session(engine) as s, s.begin():
        _event(s, intent_id, kind, valid, outcome, params, ip)


def _intent_id_by_ref(engine, ref) -> int | None:
    if not ref:
        return None
    with Session(engine) as s:
        return s.execute(text('SELECT id FROM payment_intents WHERE txn_ref = :t'), {'t': str(ref)[:40]}).scalar()


def _gateway_principal(s: Session) -> Principal:
    r = s.execute(text('SELECT id, role FROM users WHERE email = :e'), {'e': GATEWAY_EMAIL}).first()
    if not r or r[1] != 'admin':
        raise ApiError(503, 'dependency_unavailable', 'Thiếu người dùng hệ thống payment-gateway (migration 0004).')
    return Principal(r[0], 'admin', GATEWAY_EMAIL, '', '', 0)


def process_ipn(engine, cfg: PaymentsConfig, params: dict, ip: str | None) -> tuple[str, str]:
    """Trả (RspCode, Message). Thứ tự theo tài liệu VNPay: chữ ký, tìm đơn, số tiền, trạng thái, rồi mới ghi sổ."""
    if not vnpay.verify(cfg.hash_secret, params):
        _log_event(engine, _intent_id_by_ref(engine, params.get('vnp_TxnRef')), 'ipn', False, 'bad_signature', params, ip)
        return '97', 'Invalid Checksum'
    ref, amt, rc, ts = (params.get(k) for k in ('vnp_TxnRef', 'vnp_Amount', 'vnp_ResponseCode', 'vnp_TransactionStatus'))
    if not (ref and amt and rc is not None and ts is not None) or params.get('vnp_TmnCode') != cfg.tmn_code:
        _log_event(engine, _intent_id_by_ref(engine, ref), 'ipn', True, 'malformed', params, ip)
        return '99', 'Invalid request'
    try:
        with Session(engine.execution_options(isolation_level='READ COMMITTED')) as s:
            res = _ipn_tx(engine, s, params, ip, ref, amt, rc == '00' and ts == '00', rc, params.get('vnp_TransactionNo') or None)
            s.commit()
    except Exception as e:  # ghi sổ lỗi: đơn giữ nguyên 'created', VNPay gọi lại; luôn trả 200 theo hợp đồng
        log.error('IPN lỗi khi xử lý: %s', type(e).__name__)
        _log_event(engine, _intent_id_by_ref(engine, ref), 'ipn', True, 'error', params, ip)
        return '99', 'Unknown error'
    if res[0] == '00' and res[2]:
        write_audit(engine, 'payment.credited', 'payment_intent', res[2], ip=ip, detail={'txn_ref': ref})
    return res[0], res[1]


def _ipn_tx(engine, s: Session, params, ip, ref, amt, success: bool, rc: str, txn_no) -> tuple[str, str, int | None]:
    r = s.execute(text(f'SELECT {COLS} FROM payment_intents WHERE txn_ref = :t FOR UPDATE'), {'t': ref[:40]}).mappings().first()
    if not r:
        _event(s, None, 'ipn', True, 'unknown_order', params, ip)
        return '01', 'Order not found', None
    iid = r['id']
    if not (amt.isdigit() and int(amt) == int(r['amount_vnd']) * 100):
        _event(s, iid, 'ipn', True, 'amount_mismatch', params, ip)
        return '04', 'Invalid amount', None
    if r['status'] == 'paid':
        _event(s, iid, 'ipn', True, 'duplicate', params, ip)
        return '02', 'Order already confirmed', None
    if r['status'] in ('created', 'expired') and s.execute(text("SELECT 1 FROM funding_requests WHERE user_id = :u AND idempotency_key = :k AND status = 'completed'"),
                                                           {'u': r['user_id'], 'k': f'payment:{iid}'}).first():
        # sổ cái đã ghi (giao dịch riêng của decide_funding) nhưng tiến trình dừng trước khi đơn thành paid: hoàn tất đơn, KHÔNG cộng thêm, kể cả khi đơn đã quá hạn
        s.execute(text("UPDATE payment_intents SET status = 'paid', paid_at = UTC_TIMESTAMP(3), response_code = :c, provider_txn_no = :n WHERE id = :i"), {'c': rc[:8], 'n': txn_no, 'i': iid})
        _event(s, iid, 'ipn', True, 'healed', params, ip)
        return '02', 'Order already confirmed', None
    if r['status'] != 'created':  # cancelled / failed / expired: không cộng; thành công muộn để lại dấu cho đối soát
        _event(s, iid, 'ipn', True, f"rejected_{r['status']}" if success else 'ignored', params, ip)
        return '02', 'Order is not payable', None
    if r['expires_at'] <= _now(s):
        s.execute(text("UPDATE payment_intents SET status = 'expired', response_code = :c, provider_txn_no = :n WHERE id = :i"), {'c': rc[:8], 'n': txn_no, 'i': iid})
        _event(s, iid, 'ipn', True, 'rejected_expired' if success else 'expired', params, ip)
        return '02', 'Order is not payable', None
    if not success:
        st = RC_STATUS.get(rc, 'failed')
        s.execute(text('UPDATE payment_intents SET status = :st, response_code = :c, provider_txn_no = :n WHERE id = :i'), {'st': st, 'c': rc[:8], 'n': txn_no, 'i': iid})
        _event(s, iid, 'ipn', True, st, params, ip)
        return '00', 'Confirm Success', None
    # thành công: tạo deposit (idempotent theo payment:{id}) rồi duyệt bằng payment-gateway. Hàng intent đang bị khoá nên IPN song song chờ ở đây.
    gw = _gateway_principal(s)
    client = Principal(r['user_id'], 'client', '', '', '', 0)
    fr, _ = crm.create_funding(engine, client, r['account_id'], 'deposit', crm.fmt(D(r['amount_usd'])), f'payment:{iid}', ip)
    if fr['status'] == 'pending':
        fr = crm.decide_funding(engine, gw, fr['id'], 'approve', None, ip)
    if fr['status'] != 'completed':
        raise ApiError(409, 'invalid_transition', f"Yêu cầu nạp #{fr['id']} ở trạng thái {fr['status']}.")  # ví dụ quản lý đã từ chối tay
    s.execute(text("UPDATE payment_intents SET status = 'paid', paid_at = UTC_TIMESTAMP(3), response_code = :c, provider_txn_no = :n, funding_request_id = :f WHERE id = :i"),
              {'c': rc[:8], 'n': txn_no, 'f': fr['id'], 'i': iid})
    _event(s, iid, 'ipn', True, 'credited', params, ip)
    return '00', 'Confirm Success', iid


# ---- trang trả về của trình duyệt: không bao giờ ghi sổ ----
def process_return(engine, cfg: PaymentsConfig, params: dict, ip: str | None) -> dict:
    ok = vnpay.verify(cfg.hash_secret, params)
    iid = _intent_id_by_ref(engine, params.get('vnp_TxnRef'))
    _log_event(engine, iid, 'return', ok, ('return_ok' if iid else 'unknown_order') if ok else 'bad_signature', params, ip)
    if not ok or not iid:
        return {'signature_valid': ok, 'status': 'failed', 'payment_id': None}
    with Session(engine) as s:
        expire_overdue(s)
        s.commit()
        st = s.execute(text('SELECT status FROM payment_intents WHERE id = :i'), {'i': iid}).scalar()
    return {'signature_valid': True, 'status': st, 'payment_id': iid}


# ---- đọc ----
def list_intents(db: Session, p: Principal, status: str | None, user_id: int | None, page: int, page_size: int) -> dict:
    expire_overdue(db)
    db.commit()
    where, args = [], {}
    ids = visible_user_ids(db, p)
    if ids is not None:
        where.append('user_id IN :ids')
        args['ids'] = sorted(ids)
        if user_id is not None and user_id not in ids:
            raise ApiError(403, 'forbidden_scope', 'Bộ lọc nằm ngoài phạm vi của bạn.')
    for col, v in (('status', status), ('user_id', user_id)):
        if v is not None:
            where.append(f'{col} = :{col}')
            args[col] = v
    w = (' WHERE ' + ' AND '.join(where)) if where else ''

    def run(sql):
        t = text(sql)
        return t.bindparams(bindparam('ids', expanding=True)) if 'ids' in args else t
    total = db.execute(run(f'SELECT COUNT(*) FROM payment_intents{w}'), args).scalar()
    rows = db.execute(run(f'SELECT {COLS} FROM payment_intents{w} ORDER BY id DESC LIMIT :lim OFFSET :off'),
                      {**args, 'lim': page_size, 'off': (page - 1) * page_size}).mappings().all()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [intent_out(r) for r in rows]}


def get_intent(db: Session, p: Principal, iid: int) -> dict:
    expire_overdue(db)
    db.commit()
    r = db.execute(text(f'SELECT {COLS} FROM payment_intents WHERE id = :i'), {'i': iid}).mappings().first()
    ids = visible_user_ids(db, p)
    if not r or (ids is not None and r['user_id'] not in ids):
        raise ApiError(404, 'not_found', 'Không có đơn nạp.')  # ngoài phạm vi cũng 404, không lộ sự tồn tại (như GET /customers/{id})
    return intent_out(r)
