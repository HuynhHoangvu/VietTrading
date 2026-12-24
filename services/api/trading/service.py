"""Nghiệp vụ giao dịch mô phỏng. Mọi hàm ghi mở Session RIÊNG mức READ COMMITTED và KHOÁ HÀNG trading_accounts trước mọi truy vấn khác
(đọc số dư sau khoá luôn thấy dữ liệu mới nhất; hai lệnh song song cùng tài khoản được xếp hàng). Tiền/giá chỉ Decimal, tính qua libs.finance."""
from __future__ import annotations

import hashlib
import logging
import os
from datetime import datetime, timezone
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_EVEN, Decimal

from sqlalchemy import text
from sqlalchemy.orm import Session

from libs.finance import commission as fcom
from libs.finance import ledger as fled
from libs.finance import margin as fmargin
from libs.finance import pnl as fpnl
from libs.finance.money import D, add, round_money
from services.api.core.audit import write_audit
from services.api.core.errors import ApiError
from services.api.crm.ib import accrue_commissions  # một bản duy nhất, của gói CRM
from services.api.outbox.service import emit

from .fxrate import usd_factor
from .prices import DEFAULT_MAX_AGE_MS, Quote, is_fresh, now_ms as _now_ms

log = logging.getLogger('trading')
HOLD = {'suspended', 'closed'}  # tài khoản không được giao dịch
DEFAULT_BAND_BPS = 500  # dải giá lệnh limit: ±5% quanh giá đánh dấu (điểm cơ bản, 100 = 1%); cấu hình qua Settings.price_band_bps
JOIN_POS = 'FROM positions p JOIN instruments i ON i.id=p.instrument_id'


class Reject(Exception):
    def __init__(self, code: str, detail: str = ''):
        super().__init__(code)
        self.code, self.detail = code, detail


def fmt(d) -> str:
    return format(D(d), 'f')


def hum(d) -> str:
    """Số gọn cho thông báo lỗi (bỏ số 0 thừa): 0.0100000000 -> 0.01."""
    return format(D(d).normalize(), 'f')


def fmt_dt(dt) -> str | None:
    return None if dt is None else dt.strftime('%Y-%m-%dT%H:%M:%S.') + f'{dt.microsecond // 1000:03d}Z'


def session(engine) -> Session:
    return Session(engine.execution_options(isolation_level='READ COMMITTED'))


def fresh_quote(provider, symbol: str, now: int) -> Quote | None:
    q = provider.get_quote(symbol)
    return q if is_fresh(q, now, DEFAULT_MAX_AGE_MS) else None


def open_price(side: str, q: Quote) -> Decimal:
    return q.ask if side == 'buy' else q.bid  # mua theo ask, bán theo bid


def close_price(side: str, q: Quote) -> Decimal:
    return q.bid if side == 'buy' else q.ask  # mua đóng bằng bid, bán đóng bằng ask


def mark_price(tick_size, q: Quote) -> Decimal:
    """Giá đánh dấu = trung điểm bid/ask (bid+ask)/2, làm tròn về bội gần nhất của tick_size (half-even).
    Tách khỏi giá khớp gần nhất (last): mid không nhảy theo từng lệnh khớp lẻ. Với hợp đồng mô phỏng, sổ lệnh sinh quanh đúng bid/ask này nên mid sổ lệnh = giá đánh dấu."""
    t = D(tick_size)
    return ((q.bid + q.ask) / 2 / t).quantize(Decimal(1), ROUND_HALF_EVEN) * t


def price_band(tick_size, mark: Decimal, band_bps: int) -> tuple[Decimal, Decimal]:
    """(min, max) của dải ±band_bps quanh giá đánh dấu, thu vào trong về bội của tick để mọi giá hợp lệ đều nằm trong dải."""
    t, k = D(tick_size), Decimal(band_bps) / 10000
    return ((mark * (1 - k) / t).to_integral_value(ROUND_CEILING) * t, (mark * (1 + k) / t).to_integral_value(ROUND_FLOOR) * t)


def _platform_accounts(engine, cur: str = 'USD') -> tuple[int, int]:
    """(platform_pnl, platform_fees). Chưa có thì tạo, tuần tự bằng GET_LOCK (UNIQUE của MySQL không chặn trùng khi owner NULL)."""
    sel = text("SELECT kind, id FROM ledger_accounts WHERE owner_user_id IS NULL AND currency=:c AND kind IN ('platform_pnl','platform_fees')")

    def read(c):
        return {k: i for k, i in c.execute(sel, {'c': cur})}

    with engine.connect() as c:
        m = read(c)
    if len(m) < 2:
        with engine.connect() as c:
            if not c.execute(text("SELECT GET_LOCK('trading_platform_ledger', 10)")).scalar():
                raise ApiError(503, 'dependency_unavailable')
            try:
                have = read(c)
                for k in ('platform_pnl', 'platform_fees'):
                    if k not in have:
                        c.execute(text('INSERT INTO ledger_accounts (owner_user_id, kind, currency) VALUES (NULL, :k, :c)'), {'k': k, 'c': cur})
                c.commit()
            finally:
                c.execute(text("SELECT RELEASE_LOCK('trading_platform_ledger')"))
        with engine.connect() as c:
            m = read(c)
    return m['platform_pnl'], m['platform_fees']


def _cash_account(db, user_id: int, cur: str, mode: str = 'live') -> int:
    k = 'client_cash' if mode == 'live' else 'client_cash_demo'  # ví tiền ảo tách khỏi ví Live
    db.execute(text("INSERT IGNORE INTO ledger_accounts (owner_user_id, kind, currency) VALUES (:u, :k, :c)"), {'u': user_id, 'k': k, 'c': cur})
    return db.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id=:u AND kind=:k AND currency=:c"), {'u': user_id, 'k': k, 'c': cur}).scalar_one()


def _balance(db, ledger_account_id: int, cur: str) -> Decimal:
    return D(db.execute(text('SELECT COALESCE(SUM(amount),0) FROM ledger_entries WHERE ledger_account_id=:a AND currency=:c'),
                        {'a': ledger_account_id, 'c': cur}).scalar_one())


def _post(db, tx, ref_type: str, ref_id: int, created_by=None) -> None:
    tid = db.execute(text('INSERT INTO ledger_transactions (idempotency_key, kind, ref_type, ref_id, created_by) VALUES (:k,:kind,:rt,:ri,:cb)'),
                     {'k': tx.idempotency_key, 'kind': tx.kind, 'rt': ref_type, 'ri': ref_id, 'cb': created_by}).lastrowid
    for e in tx.entries:
        db.execute(text('INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount, currency) VALUES (:t,:a,:m,:c)'),
                   {'t': tid, 'a': e.account_id, 'm': e.amount, 'c': e.currency})


def _lock_account(db, account_id: int):
    """Câu lệnh ĐẦU TIÊN của mọi giao dịch ghi."""
    a = db.execute(text('SELECT * FROM trading_accounts WHERE id=:i FOR UPDATE'), {'i': account_id}).mappings().first()
    if not a:
        db.rollback()
        raise ApiError(404, 'not_found', 'Không có tài khoản giao dịch.')
    return a


def authorize(role: str, uid: int, owner_id: int, risk_ok: bool = False) -> None:
    """Ghi lệnh: chính chủ (client) hoặc admin/manager. IB không giao dịch thay khách. risk_ok: cho vai trò risk (chỉ đường đóng cưỡng bức)."""
    if role in ('admin', 'manager') or (risk_ok and role == 'risk'):
        return
    if role == 'client' and uid == owner_id:
        return
    raise ApiError(403, 'forbidden_scope' if role == 'client' else 'forbidden_role')


def _open_positions(db, account_id: int) -> list[dict]:
    return [dict(r) for r in db.execute(text(
        f"SELECT p.*, i.symbol, i.contract_size, i.commission_per_lot, i.quote_currency {JOIN_POS} WHERE p.account_id=:a AND p.status='open' ORDER BY p.id FOR UPDATE OF p"),
        {'a': account_id}).mappings()]


def account_state(db, acct, cash_id: int, provider, now: int) -> dict:
    """balance (sổ cái), mark/upnl từng vị thế (giá phía đóng), equity, margin_used. complete=False nếu thiếu giá của vị thế nào đó."""
    bal = _balance(db, cash_id, acct['currency'])
    pos, complete = _open_positions(db, acct['id']), True
    for p in pos:
        q = fresh_quote(provider, p['symbol'], now)
        k = usd_factor(provider, p['quote_currency'], now) if q is not None else None
        if q is None or k is None:  # thiếu giá của vị thế hoặc giá quy đổi sang USD
            p['mark'], p['upnl'], complete = None, None, False
        else:
            p['mark'] = close_price(p['side'], q)
            p['upnl'] = fpnl.gross_pnl(p['side'], p['entry_price'], p['mark'], p['qty'], p['contract_size']) * k
    upnl = add(*(p['upnl'] for p in pos if p['upnl'] is not None))
    return {'balance': bal, 'positions': pos, 'complete': complete, 'upnl': upnl, 'equity': fmargin.equity(bal, upnl),
            'margin_used': add(*(p['margin_used'] for p in pos))}


def _validate_qty(ins, qty: Decimal) -> None:
    if qty < ins['min_qty'] or qty > ins['max_qty']:
        raise Reject('invalid_qty', f"qty phải trong [{hum(ins['min_qty'])}, {hum(ins['max_qty'])}]")
    if qty % ins['qty_step'] != 0:
        raise Reject('invalid_qty', f"qty phải là bội của qty_step {hum(ins['qty_step'])}")


def _check_risk_limits(db, acct, ins, qty: Decimal) -> None:
    """Giới hạn tổng lot đang mở của tài khoản theo phạm vi (risk_limits): global, nhóm hàng, từng mã. Chỉ kiểm lúc đặt lệnh, lệnh chờ khớp sau không kiểm lại."""
    rows = db.execute(text("SELECT scope_kind, scope_value, max_open_lots FROM risk_limits WHERE scope_kind = 'global' OR (scope_kind = 'group' AND scope_value = :g) "
                           "OR (scope_kind = 'instrument' AND scope_value = :s)"), {'g': ins['grp'], 's': ins['symbol']}).all()
    for kind, val, mx in rows:
        cond = {'global': '', 'group': ' AND i.grp = :v', 'instrument': ' AND i.symbol = :v'}[kind]
        cur = db.execute(text("SELECT COALESCE(SUM(p.qty), 0) FROM positions p JOIN instruments i ON i.id = p.instrument_id WHERE p.account_id = :a AND p.status = 'open'" + cond),
                         {'a': acct['id'], 'v': val}).scalar()
        if D(cur) + qty > D(mx):
            raise Reject('risk_limit_exceeded', f"vượt giới hạn {kind}{' ' + val if val else ''}: tối đa {hum(D(mx))} lot, đang mở {hum(D(cur))} lot")


def _validate_ticks(ins, **prices) -> None:
    tick = ins['tick_size']
    for name, v in prices.items():
        if v is not None and v % tick != 0:
            raise Reject('invalid_price_tick', f"{name} phải là bội của tick_size {hum(tick)} (ví dụ {hum((v / tick).to_integral_value(ROUND_FLOOR) * tick)} hoặc "
                                               f"{hum((v / tick).to_integral_value(ROUND_CEILING) * tick)})")


def _inactive_reason(ins, now: int) -> str | None:
    if ins['status'] != 'active':
        return f"hợp đồng {ins['status']}"
    exp = ins.get('expiry_date')
    if exp is not None and exp < datetime.fromtimestamp(now / 1000, timezone.utc).date():
        return f'hợp đồng đã quá ngày đáo hạn {exp.isoformat()}'
    return None


def _check_pending_price(ins, side: str, typ: str, price: Decimal, q: Quote | None, band_bps: int) -> None:
    """Lệnh chờ: phía giá đúng (buy limit < ask, sell limit > bid, buy stop > ask, sell stop < bid) và limit trong dải quanh giá đánh dấu.
    Không có giá mới thì không kiểm được, bỏ qua (lúc khớp vẫn kiểm lại bằng giá thật)."""
    if q is None:
        return
    ok = {('buy', 'limit'): price < q.ask, ('sell', 'limit'): price > q.bid, ('buy', 'stop'): price > q.ask, ('sell', 'stop'): price < q.bid}[(side, typ)]
    if not ok:
        ref = q.ask if side == 'buy' else q.bid
        raise Reject('invalid_price_side', f"{side} {typ} phải {'thấp hơn' if (side == 'buy') == (typ == 'limit') else 'cao hơn'} giá {'ask' if side == 'buy' else 'bid'} hiện tại {hum(ref)}")
    if typ == 'limit':
        mark = mark_price(ins['tick_size'], q)
        lo, hi = price_band(ins['tick_size'], mark, band_bps)
        if not lo <= price <= hi:
            raise Reject('invalid_price_band', f'giá limit phải trong [{hum(lo)}, {hum(hi)}] (±{hum(Decimal(band_bps) / 100)}% quanh giá đánh dấu {hum(mark)})')


def _validate_sl_tp(side, ref, sl, tp) -> None:
    try:
        fpnl.validate_sl_tp(side, ref, sl, tp)
    except ValueError as e:
        raise Reject('invalid_sl_tp', str(e))


def _fill(db, acct, ins, order: dict, q: Quote, provider, now: int) -> int:
    """Mở vị thế tại giá khớp (đã khoá tài khoản). Ném Reject nếu không đạt. Trả position_id."""
    if acct['status'] in HOLD:
        raise Reject('account_not_tradable', f"tài khoản {acct['status']}")
    why = _inactive_reason(ins, now)
    if why:
        raise Reject('instrument_not_active', why)
    side, qty = order['side'], D(order['qty'])
    _validate_qty(ins, qty)
    px = open_price(side, q)
    _validate_sl_tp(side, px, order['sl'], order['tp'])
    cash = _cash_account(db, acct['user_id'], acct['currency'], acct['mode'])
    st = account_state(db, acct, cash, provider, now)
    if not st['complete']:
        raise Reject('price_unavailable', 'thiếu giá hiện tại của vị thế đang mở nên không tính được ký quỹ')
    k = usd_factor(provider, ins['quote_currency'], now)
    if k is None:
        raise Reject('price_unavailable', f"thiếu giá quy đổi {ins['quote_currency']} sang USD")
    new_margin = round_money(fmargin.initial_margin(qty, ins['contract_size'], px, ins['margin_rate']) * k)
    fee = fpnl.fee(qty, ins['commission_per_lot'])
    if not fmargin.can_open(st['equity'], st['margin_used'], new_margin, fee):
        raise Reject('insufficient_margin', f"cần {fmt(add(new_margin, fee))}, ký quỹ khả dụng {fmt(fmargin.free_margin(st['equity'], st['margin_used']))}")
    pid = db.execute(text(
        'INSERT INTO positions (account_id, instrument_id, side, qty, entry_price, margin_used, sl, tp, opened_at, signal_id) '
        'VALUES (:a,:i,:s,:q,:p,:m,:sl,:tp,UTC_TIMESTAMP(3),:sig)'),
        {'a': acct['id'], 'i': ins['id'], 's': side, 'q': qty, 'p': px, 'm': new_margin, 'sl': order['sl'], 'tp': order['tp'],
         'sig': order['signal_id']}).lastrowid
    tid = db.execute(text("INSERT INTO trades (position_id, order_id, kind, qty, price, fee, created_at) VALUES (:p,:o,'open',:q,:px,:f,UTC_TIMESTAMP(3))"),
                     {'p': pid, 'o': order['id'], 'q': qty, 'px': px, 'f': fee}).lastrowid
    if fee > 0:
        _, fees_id = _platform_accounts(db.get_bind(), acct['currency'])
        _post(db, fled.fee(f'trade-fee:{tid}', cash, fees_id, fee, acct['currency']), 'trade', tid)
    db.execute(text("UPDATE orders SET status='filled', price=:p, filled_at=UTC_TIMESTAMP(3), reject_reason=NULL WHERE id=:i"), {'p': px, 'i': order['id']})
    return pid


def _reject_text(r: Reject) -> str:
    return (r.code + (': ' + r.detail if r.detail else ''))[:255]


def _problem_from_reason(reason: str) -> ApiError:
    code, _, detail = (reason or 'rejected').partition(': ')
    return ApiError(422, code, detail or None)


def order_out(o, symbol: str, position_id=None) -> dict:
    out = {'id': o['id'], 'account_id': o['account_id'], 'symbol': symbol, 'side': o['side'], 'type': o['type'], 'qty': fmt(o['qty']),
           'status': o['status'], 'reject_reason': o['reject_reason'], 'created_at': fmt_dt(o['created_at'])}
    if o['price'] is not None:
        out['price'] = fmt(o['price'])
    for k in ('sl', 'tp'):
        if o[k] is not None:
            out[k] = fmt(o[k])
    if position_id is not None:
        out['position_id'] = position_id
    return out


def place_order(engine, provider, role: str, uid: int, body: dict, idem_key: str, now: int | None = None, band_bps: int = DEFAULT_BAND_BPS) -> dict:
    """body: account_id, symbol, side, type, qty(str), price/sl/tp(str|None), signal_id. Trả dict Order; nghiệp vụ từ chối thì lưu orders(rejected) rồi ném ApiError 422."""
    now = _now_ms() if now is None else now
    cid = idem_key if len(idem_key) <= 64 else hashlib.sha256(idem_key.encode()).hexdigest()
    dec = lambda k: None if body.get(k) in (None, '') else D(body[k])  # noqa: E731
    qty, price, sl, tp = dec('qty'), dec('price'), dec('sl'), dec('tp')
    with session(engine) as db:
        acct = _lock_account(db, body['account_id'])
        authorize(role, uid, acct['user_id'])
        ins = db.execute(text('SELECT * FROM instruments WHERE symbol=:s'), {'s': body['symbol']}).mappings().first()
        if not ins or ins['status'] == 'delisted':  # đã ngừng niêm yết: coi như không có
            db.rollback()
            raise ApiError(422, 'instrument_not_found', 'Không có hợp đồng này.')
        old = db.execute(text('SELECT * FROM orders WHERE account_id=:a AND client_order_id=:c'), {'a': acct['id'], 'c': cid}).mappings().first()
        if old:  # cùng khoá đã xử lý (phản hồi Redis hết hạn hoặc chạy lại): trả kết quả cũ, không mở thêm
            if old['status'] == 'rejected':
                db.rollback()
                raise _problem_from_reason(old['reject_reason'])
            pid = db.execute(text("SELECT position_id FROM trades WHERE order_id=:o AND kind='open'"), {'o': old['id']}).scalar()
            db.rollback()
            return order_out(old, ins['symbol'], pid)
        if qty is None or qty <= 0:
            db.rollback()
            raise ApiError(422, 'invalid_qty', 'qty phải > 0')
        if body['type'] != 'market' and (price is None or price <= 0):
            db.rollback()
            raise ApiError(422, 'validation_error', 'lệnh limit/stop cần price > 0')
        if any(v is not None and v <= 0 for v in (sl, tp)):
            db.rollback()
            raise ApiError(422, 'invalid_sl_tp', 'sl/tp phải > 0')
        if body.get('signal_id') is not None and not db.execute(text('SELECT 1 FROM signals WHERE id=:s'), {'s': body['signal_id']}).first():
            db.rollback()
            raise ApiError(422, 'signal_not_found', 'Không có tín hiệu này.')
        oid = db.execute(text(
            'INSERT INTO orders (account_id, instrument_id, client_order_id, side, type, qty, price, sl, tp, signal_id, created_at) '
            'VALUES (:a,:i,:c,:s,:t,:q,:p,:sl,:tp,:sig,UTC_TIMESTAMP(3))'),
            {'a': acct['id'], 'i': ins['id'], 'c': cid, 's': body['side'], 't': body['type'], 'q': qty,
             'p': None if body['type'] == 'market' else price, 'sl': sl, 'tp': tp, 'sig': body.get('signal_id')}).lastrowid
        order = {'id': oid, 'side': body['side'], 'qty': qty, 'sl': sl, 'tp': tp, 'signal_id': body.get('signal_id')}
        pid = None
        try:
            if acct['status'] in HOLD:
                raise Reject('account_not_tradable', f"tài khoản {acct['status']}")
            why = _inactive_reason(ins, now)
            if why:
                raise Reject('instrument_not_active', why)
            _validate_qty(ins, qty)
            _check_risk_limits(db, acct, ins, qty)
            _validate_ticks(ins, price=None if body['type'] == 'market' else price, sl=sl, tp=tp)
            if body['type'] == 'market':
                q = fresh_quote(provider, ins['symbol'], now)
                if q is None:
                    raise Reject('price_unavailable', 'không có giá mới (tick cũ, stale hoặc thiếu)')
                pid = _fill(db, acct, ins, order, q, provider, now)
            else:
                _check_pending_price(ins, body['side'], body['type'], price, fresh_quote(provider, ins['symbol'], now), band_bps)
                _validate_sl_tp(body['side'], price, sl, tp)  # lệnh chờ: ký quỹ kiểm lúc khớp
        except Reject as r:
            # mọi ghi của _fill xảy ra SAU các kiểm tra nên khi Reject chưa có gì cần hoàn tác ngoài dòng orders
            db.execute(text("UPDATE orders SET status='rejected', reject_reason=:r WHERE id=:i"), {'r': _reject_text(r), 'i': oid})
            db.commit()
            raise ApiError(422, r.code, r.detail or None)
        row = db.execute(text('SELECT * FROM orders WHERE id=:i'), {'i': oid}).mappings().one()
        db.commit()
    write_audit(engine, 'trading.order', 'order', oid, actor_id=uid, detail={'symbol': body['symbol'], 'side': body['side'], 'qty': str(qty), 'status': row['status']})
    return order_out(row, ins['symbol'], pid)


def cancel_order(engine, role: str, uid: int, order_id: int, account_id: int) -> dict:
    """Hủy lệnh chờ của chính chủ. Lệnh chờ không giữ ký quỹ (ký quỹ chỉ kiểm và tính lúc khớp) nên hủy không có bút toán sổ cái.
    Đã khớp/đã hủy/bị từ chối: 409 order_not_cancellable. Khoá tài khoản trước nên không đua với scan_pending_orders."""
    with session(engine) as db:
        acct = _lock_account(db, account_id)
        authorize(role, uid, acct['user_id'])
        o = db.execute(text('SELECT o.*, i.symbol FROM orders o JOIN instruments i ON i.id=o.instrument_id WHERE o.id=:i FOR UPDATE OF o'),
                       {'i': order_id}).mappings().first()
        if not o or o['account_id'] != acct['id']:
            db.rollback()
            raise ApiError(404, 'order_not_found', 'Không có lệnh này.')
        if o['status'] != 'pending':
            db.rollback()
            raise ApiError(409, 'order_not_cancellable', f"Lệnh đang ở trạng thái {o['status']}, chỉ hủy được lệnh chờ.")
        db.execute(text("UPDATE orders SET status='cancelled' WHERE id=:i"), {'i': order_id})
        row = db.execute(text('SELECT o.*, i.symbol FROM orders o JOIN instruments i ON i.id=o.instrument_id WHERE o.id=:i'), {'i': order_id}).mappings().one()
        db.commit()
    write_audit(engine, 'trading.order_cancel', 'order', order_id, actor_id=uid, detail={'symbol': row['symbol']})
    return order_out(row, row['symbol'])


def _close_locked(db, acct, cash: int, pos: dict, px: Decimal, reason: str, k: Decimal = Decimal(1)) -> dict:
    """Đóng một vị thế mở (đã giữ khoá tài khoản + hàng vị thế) tại giá px.
    Sổ cái: pnl_settle(gross) + fee(phí chiều đóng); phí chiều mở đã thu lúc mở. realized_pnl = gross - phí mở - phí đóng."""
    gross = round_money(fpnl.gross_pnl(pos['side'], pos['entry_price'], px, pos['qty'], pos['contract_size']) * k)  # k: quy đổi sang USD
    cfee = fpnl.fee(pos['qty'], pos['commission_per_lot'])
    ofee = D(db.execute(text("SELECT COALESCE(SUM(fee),0) FROM trades WHERE position_id=:p AND kind='open'"), {'p': pos['id']}).scalar_one())
    realized = fpnl.net_pnl(gross, ofee, cfee)
    n = db.execute(text("UPDATE positions SET status='closed', closed_at=UTC_TIMESTAMP(3), close_price=:px, close_reason=:r, realized_pnl=:pl "
                        "WHERE id=:i AND status='open'"), {'px': px, 'r': reason, 'pl': realized, 'i': pos['id']}).rowcount
    if n != 1:
        raise ApiError(409, 'position_closed', 'Vị thế đã đóng.')
    tid = db.execute(text("INSERT INTO trades (position_id, kind, qty, price, fee, created_at) VALUES (:p,'close',:q,:px,:f,UTC_TIMESTAMP(3))"),
                     {'p': pos['id'], 'q': pos['qty'], 'px': px, 'f': cfee}).lastrowid
    pnl_id, fees_id = _platform_accounts(db.get_bind(), acct['currency'])
    if gross != 0:
        _post(db, fled.pnl_settle(f'pnl-settle:{pos["id"]}', cash, pnl_id, gross, acct['currency']), 'position', pos['id'])
    if cfee > 0:
        _post(db, fled.fee(f'trade-fee:{tid}', cash, fees_id, cfee, acct['currency']), 'trade', tid)
    emit(db, 'trade.closed', 'trade', tid, {'trade_id': tid, 'position_id': pos['id']})  # worker tính hoa hồng và đồng bộ CRM
    if os.environ.get('COMMISSION_MODE', 'inline') != 'worker':  # mặc định tính ngay trong giao dịch; 'worker' để consumer commission.accrue làm
        try:
            accrue_commissions(db, tid)
        except (fcom.TreeError, ValueError, LookupError) as e:  # cây IB hỏng không được chặn việc đóng vị thế
            log.error('bỏ qua hoa hồng trade %s: %s', tid, e)
    return {'id': pos['id'], 'realized_pnl': realized, 'reason': reason, 'price': px}


def position_out(p: dict, mark=None, upnl=None) -> dict:
    out = {'id': p['id'], 'account_id': p['account_id'], 'symbol': p['symbol'], 'side': p['side'], 'qty': fmt(p['qty']),
           'entry_price': fmt(p['entry_price']), 'margin_used': fmt(p['margin_used']), 'status': p['status'],
           'opened_at': fmt_dt(p['opened_at']), 'closed_at': fmt_dt(p['closed_at']), 'close_reason': p['close_reason']}
    for k in ('sl', 'tp'):
        if p[k] is not None:
            out[k] = fmt(p[k])
    if p['status'] == 'open':
        if mark is not None:
            out['mark_price'], out['unrealized_pnl'] = fmt(mark), fmt(upnl)
    else:
        out['realized_pnl'] = fmt(p['realized_pnl'])
        out['close_price'] = fmt(p['close_price'])
    return out


def close_position(engine, provider, role: str, uid: int, position_id: int, account_id: int, now: int | None = None) -> dict:
    """Đóng thủ công. account_id do route tra trước để khoá đúng tài khoản; sau khoá kiểm lại vị thế thuộc tài khoản đó."""
    now = _now_ms() if now is None else now
    with session(engine) as db:
        acct = _lock_account(db, account_id)
        authorize(role, uid, acct['user_id'], risk_ok=True)
        pos = db.execute(text(f'SELECT p.*, i.symbol, i.contract_size, i.commission_per_lot, i.quote_currency {JOIN_POS} WHERE p.id=:i FOR UPDATE OF p'),
                         {'i': position_id}).mappings().first()
        if not pos or pos['account_id'] != acct['id']:
            db.rollback()
            raise ApiError(404, 'not_found', 'Không có vị thế.')
        if pos['status'] != 'open':
            db.rollback()
            raise ApiError(409, 'position_closed', 'Vị thế đã đóng.')
        q = fresh_quote(provider, pos['symbol'], now)
        if q is None:
            db.rollback()
            raise ApiError(422, 'price_unavailable', 'không có giá mới để đóng')
        k = usd_factor(provider, pos['quote_currency'], now)
        if k is None:
            db.rollback()
            raise ApiError(422, 'price_unavailable', 'không có giá quy đổi sang USD để đóng')
        cash = _cash_account(db, acct['user_id'], acct['currency'], acct['mode'])
        _close_locked(db, acct, cash, dict(pos), close_price(pos['side'], q), 'manual', k)
        row = db.execute(text(f'SELECT p.*, i.symbol {JOIN_POS} WHERE p.id=:i'), {'i': position_id}).mappings().one()
        db.commit()
    write_audit(engine, 'trading.position_close', 'position', position_id, actor_id=uid, detail={'reason': 'manual'})
    return position_out(dict(row))


def pending_hit(side: str, typ: str, price: Decimal, q: Quote) -> bool:
    """buy limit: ask <= price; sell limit: bid >= price; buy stop: ask >= price; sell stop: bid <= price."""
    if typ == 'limit':
        return q.ask <= price if side == 'buy' else q.bid >= price
    return q.ask >= price if side == 'buy' else q.bid <= price


def scan_pending_orders(engine, provider, now: int | None = None) -> list[int]:
    """Quét lệnh limit/stop đang chờ, khớp khi giá chạm (tại giá thị trường phía mở). Trả id lệnh đã xử lý (khớp hoặc bị từ chối lúc khớp)."""
    now = _now_ms() if now is None else now
    with engine.connect() as c:
        todo = [(r[0], r[1]) for r in c.execute(text("SELECT id, account_id FROM orders WHERE status='pending' ORDER BY id"))]
    done = []
    for oid, acc in todo:
        with session(engine) as db:
            acct = _lock_account(db, acc)
            o = db.execute(text('SELECT o.*, i.symbol FROM orders o JOIN instruments i ON i.id=o.instrument_id WHERE o.id=:i'), {'i': oid}).mappings().first()
            if o['status'] != 'pending':
                db.rollback()
                continue
            q = fresh_quote(provider, o['symbol'], now)
            if q is None or not pending_hit(o['side'], o['type'], D(o['price']), q):
                db.rollback()
                continue
            ins = db.execute(text('SELECT * FROM instruments WHERE id=:i'), {'i': o['instrument_id']}).mappings().one()
            try:
                _fill(db, acct, ins, dict(o), q, provider, now)
            except Reject as r:
                db.execute(text("UPDATE orders SET status='rejected', reject_reason=:r WHERE id=:i"), {'r': _reject_text(r), 'i': oid})
            db.commit()
            done.append(oid)
    return done


def monitor_account(engine, account_id: int, provider, now: int | None = None) -> dict:
    """SL/TP rồi margin_call/stop_out cho một tài khoản, trong một giao dịch DB. Chạy lại không đóng hai lần (khoá hàng + status='open').
    Trả {'closed': [{'id','reason','price','realized_pnl'}], 'status': trạng thái tài khoản, 'margin_status': ok|margin_call|stop_out|None (None = thiếu giá)}."""
    now = _now_ms() if now is None else now
    closed: list[dict] = []
    with session(engine) as db:
        acct = _lock_account(db, account_id)
        cash = _cash_account(db, acct['user_id'], acct['currency'], acct['mode'])
        # 1) SL/TP theo giá phía đóng của từng vị thế
        for p in _open_positions(db, account_id):
            q = fresh_quote(provider, p['symbol'], now)
            if q is None:
                continue
            k = usd_factor(provider, p['quote_currency'], now)
            if k is None:
                continue
            px = close_price(p['side'], q)
            why = fpnl.triggered(p['side'], px, p['sl'], p['tp'])
            if why:
                closed.append(_close_locked(db, acct, cash, p, px, why, k))
        # 2) margin. Lặp vì phí đóng làm equity giảm nhẹ so với giả định (đóng ở giá hiện tại, equity bất biến) của stop_out_victims
        mstatus = None
        while True:
            st = account_state(db, acct, cash, provider, now)
            if not st['complete']:
                mstatus = None
                break
            mstatus = fmargin.margin_status(st['equity'], st['margin_used'], acct['margin_call_level'], acct['stop_out_level'])
            if mstatus != fmargin.STOP_OUT:
                break
            ops = [fmargin.OpenPosition(p['id'], p['margin_used'], p['upnl']) for p in st['positions']]
            by_id = {p['id']: p for p in st['positions']}
            for vid in fmargin.stop_out_victims(st['balance'], ops, acct['margin_call_level'], acct['stop_out_level']):
                closed.append(_close_locked(db, acct, cash, by_id[vid], by_id[vid]['mark'], 'stop_out', usd_factor(provider, by_id[vid]['quote_currency'], now)))
        status = acct['status']
        if mstatus is not None and status in ('active', 'margin_call'):
            status = 'margin_call' if mstatus == fmargin.MARGIN_CALL else 'active'
            db.execute(text('UPDATE trading_accounts SET status=:s WHERE id=:i'), {'s': status, 'i': account_id})
        db.commit()
    for c in closed:
        write_audit(engine, f"trading.auto_close.{c['reason']}", 'position', c['id'], detail={'price': str(c['price']), 'realized_pnl': str(c['realized_pnl'])})
    return {'closed': closed, 'status': status, 'margin_status': mstatus}
