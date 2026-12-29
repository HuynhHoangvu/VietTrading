"""Tạo 30 ngày hoạt động mô phỏng: khách live, nạp rút, lệnh, hoa hồng, kỳ chi trả, báo cáo ngày và tuần. Chạy SAU seed_demo.py và seed_demo_broker.py.

Mọi con số sinh ra bằng đúng service của hệ thống (đặt lệnh, đóng, SL/TP, stop-out, duyệt nạp rút, hoa hồng, chi trả) với giá nến 1 giờ có thật trong bảng candles,
nên sổ cái, phí và hoa hồng khớp nhau. Chỉ đồng hồ được lùi: mỗi kết nối MySQL đặt biến phiên `timestamp`, vì vậy mọi NOW() trả về giờ mô phỏng.

DỪNG service worker trước khi chạy: worker quét vị thế theo giá hiện tại, sẽ đóng nhầm vị thế đang mô phỏng ở quá khứ.
Chỉ chạy một lần: đã có live01 đặt lệnh thì dừng. Báo cáo tự động đã chụp trong 30 ngày này được chụp lại vì số liệu của kỳ đã đổi.
Env như API: DATABASE_URL; DEMO_DOMAIN (mặc định demo.test).
"""
import os
import random
import secrets
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_DOWN, Decimal
from pathlib import Path
from types import SimpleNamespace

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.api.core.errors import ApiError  # noqa: E402
from services.api.core.rbac import Principal  # noqa: E402
from services.api.core.security import hash_password  # noqa: E402
from services.api.crm import reports_job  # noqa: E402
from services.api.crm.ledger import create_funding, decide_funding  # noqa: E402
from services.api.payouts import router as payouts  # noqa: E402
from services.api.pipeline.service import record_assignment  # noqa: E402
from services.api.trading import service as svc  # noqa: E402
from services.api.trading.prices import Quote  # noqa: E402

DAYS, HOUR = 30, 3_600_000
# (tên, IB, nhân viên phụ trách, tiền nạp đầu, vào từ ngày thứ mấy)
CLIENTS = [('Nguyễn Minh Anh', 'ib', 'sales1', 25000, 0), ('Trần Quốc Bảo', 'ib', 'sales1', 8000, 1), ('Lê Thanh Hà', 'ib2', 'sales2', 60000, 1),
           ('Phạm Gia Huy', 'ib2', 'sales2', 5000, 3), ('Vũ Ngọc Mai', 'ib2', 'sales3', 15000, 5), ('Đặng Hoài Nam', 'ib3', 'sales3', 40000, 2),
           ('Bùi Khánh Linh', 'ib3', 'sales1', 9500, 8), ('Đỗ Tuấn Kiệt', None, 'sales2', 12000, 10), ('Hoàng Yến Nhi', 'ib', 'sales3', 3000, 14), ('Ngô Đức Thịnh', None, 'sales1', 7000, 18)]
RISK = {4: 'high', 9: 'high', 3: 'medium', 7: 'medium', 10: 'medium'}  # số thứ tự khách; còn lại là 'low'
SYMBOLS = ['XAU-USD', 'XAU-USD', 'XAU-USD', 'XAG-USD', 'BRENT-USD', 'WTI-USD', 'COPPER-USD', 'BTC-USDT-SWAP', 'ETH-USDT-SWAP', 'EURUSD', 'GBPUSD']  # vàng nhiều hơn


class Prices:
    """Giá tại giờ mô phỏng = giá đóng của nến 1 giờ vừa xong. Không có nến (cuối tuần) thì không có giá, lệnh không khớp."""

    def __init__(self, engine, start: int):
        self.now, self.px, self.ins = 0, {}, {}
        with engine.connect() as c:
            for r in c.execute(text("SELECT * FROM instruments WHERE symbol IN :s").bindparams(s=tuple({*SYMBOLS, 'SOL-USDT-SWAP'}))).mappings():
                self.ins[r['symbol']] = r
                for t, close in c.execute(text("SELECT open_time, close FROM candles WHERE instrument_id = :i AND timeframe = '1h' AND open_time >= :f"),
                                          {'i': r['id'], 'f': datetime.fromtimestamp(start / 1000 - 7200, timezone.utc).replace(tzinfo=None)}):
                    self.px[r['symbol'], int(t.replace(tzinfo=timezone.utc).timestamp()) * 1000 + HOUR] = Decimal(close)

    def get_quote(self, symbol):
        p = self.px.get((symbol, self.now))
        if p is None:
            return None
        tick = Decimal(self.ins[symbol]['tick_size'])
        p = (p / tick).to_integral_value() * tick
        return Quote(p, p + tick, self.now, max_age_ms=10 ** 12)  # một số hàm so với giờ thật nên phải cho tuổi rất lớn


def main() -> None:
    engine = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)
    domain = os.environ.get('DEMO_DOMAIN', 'demo.test')
    end = int(datetime.now(timezone.utc).timestamp()) // 3600 * HOUR
    start = (end // (24 * HOUR) - DAYS) * 24 * HOUR
    px, rnd = Prices(engine, start), random.Random(2026)

    @event.listens_for(engine, 'checkout')
    def _clock(dbapi_conn, *_):
        with dbapi_conn.cursor() as c:
            c.execute('SET timestamp = %s', (px.now / 1000,))

    px.now = start
    with Session(engine) as s:
        ids = dict(s.execute(text('SELECT SUBSTRING_INDEX(email, "@", 1), id FROM users WHERE email LIKE :d'), {'d': f'%@{domain}'}).all())
        if missing := {'admin', 'manager', 'finance', 'ib', 'ib2', 'ib3', 'sales1', 'client1', 'client3'} - ids.keys():
            raise SystemExit(f'Thiếu người dùng {sorted(missing)}, chạy seed_demo.py và seed_demo_broker.py trước.')
        if 'live01' in ids and s.execute(text('SELECT 1 FROM orders o JOIN trading_accounts a ON a.id = o.account_id WHERE a.user_id = :u LIMIT 1'), {'u': ids['live01']}).first():
            print('đã có lịch sử, không làm gì')
            return
    who = lambda n, role: Principal(id=ids[n], role=role, email=f'{n}@{domain}', jti='seed', sid='seed', exp=0)  # noqa: E731
    admin, manager, finance = who('admin', 'admin'), who('manager', 'manager'), who('finance', 'finance')
    todo, traders, stats = defaultdict(list), {}, defaultdict(int)  # todo: giờ -> việc; traders: account_id -> {uid, open: {position_id: giờ đóng}}
    at = lambda day, hour: start + (day * 24 + hour) * HOUR  # noqa: E731

    def fund(uid, acc, kind, amount, key, decision='approve', by=None, reason=None):
        def ask():
            try:
                fr, _ = create_funding(engine, Principal(id=uid, role='client', email='', jti='seed', sid='seed', exp=0), acc, kind, str(amount), f'seed:hist:{key}', None, px)
            except ApiError as e:
                stats[f'{kind} bị chặn: {e.code}'] += 1
                return
            stats[kind] += 1
            if decision:
                boss = by or (manager if amount > 10000 else finance)
                todo[px.now + rnd.randint(1, 3) * HOUR].append(lambda: decide(fr['id'], boss))

        def decide(fid, boss):
            try:
                decide_funding(engine, boss, fid, decision, reason, None, px)
            except ApiError as e:
                stats[f'duyệt bị chặn: {e.code}'] += 1
        return ask

    def join(n, name, ib, sale, amount):
        def go():
            with Session(engine) as s, s.begin():
                uid = s.execute(text("INSERT INTO users (email, password_hash, full_name, role) VALUES (:e, :h, :n, 'client')"),
                                {'e': f'live{n:02d}@{domain}', 'h': hash_password(secrets.token_urlsafe(32)), 'n': name}).lastrowid  # không ai biết mật khẩu
                s.execute(text("INSERT INTO client_profiles (user_id, ib_user_id, kyc_status, risk_level) VALUES (:u, :i, 'verified', :r)"), {'r': RISK.get(n, 'low'), 'u': uid, 'i': ids[ib] if ib else None})
                acc = s.execute(text("INSERT INTO trading_accounts (user_id, currency, leverage, mode) VALUES (:u, 'USD', 20, 'live')"), {'u': uid}).lastrowid
                record_assignment(s, uid, ids[sale], admin.id, 'seed mô phỏng')
            traders[acc] = {'uid': uid, 'open': {}, 'n': n}
            todo[px.now + HOUR].append(fund(uid, acc, 'deposit', amount, f'{n}:first'))
            day = (px.now - start) // (24 * HOUR)
            for k, d in enumerate(range(day + 5, DAYS - 1, 6)):  # thỉnh thoảng nạp thêm hoặc rút bớt
                kind = 'withdrawal' if rnd.random() < 0.45 else 'deposit'
                refuse = rnd.random() < 0.15
                todo[at(d, rnd.randint(2, 9))].append(fund(uid, acc, kind, rnd.randint(2, 10) * max(100, amount // 5000 * 100), f'{n}:{k}',
                                                           'reject' if refuse else 'approve', reason='Tên chủ tài khoản ngân hàng không khớp' if refuse else None))
        return go

    for n, (name, ib, sale, amount, day) in enumerate(CLIENTS, 1):
        todo[at(day, rnd.randint(1, 6))].append(join(n, name, ib, sale, amount))
    with Session(engine) as s:  # khách demo có sẵn: chỉ có hoạt động từ ngày tạo tài khoản
        for name in ('client1', 'client2', 'client3'):
            acc, made = s.execute(text('SELECT a.id, u.created_at FROM trading_accounts a JOIN users u ON u.id = a.user_id WHERE u.id = :u ORDER BY a.id LIMIT 1'), {'u': ids[name]}).one()
            first = max(start, (int(made.replace(tzinfo=timezone.utc).timestamp()) // 3600 + 2) * HOUR)
            if name == 'client3':
                todo[min(first, end - 30 * HOUR)].append(fund(ids[name], acc, 'deposit', 5000, 'client3:first'))
            todo[min(first, end - 30 * HOUR) + 4 * HOUR].append(lambda acc=acc, name=name: traders.setdefault(acc, {'uid': ids[name], 'open': {}, 'n': 0}))

    req = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(engine=engine)), client=None)

    def close_week(monday: date, pay: bool):
        def go():
            try:
                p = payouts.create_period(payouts.PeriodIn(**{'from': monday, 'to': monday + timedelta(days=6)}), req, manager)
            except ApiError as e:
                stats[f'chốt kỳ bị chặn: {e.code}'] += 1
                return
            stats['kỳ chi trả'] += 1
            if pay:
                todo[px.now + 5 * HOUR].append(lambda: payouts.approve_period(req, p['id'], admin))
        return go

    first_day = datetime.fromtimestamp(start / 1000, timezone.utc).date()
    mondays = [first_day + timedelta(days=d) for d in range(DAYS + 1) if (first_day + timedelta(days=d)).weekday() == 0]
    for m in mondays:
        todo[at((m - first_day).days, 9)].append(close_week(m - timedelta(days=7), pay=m != mondays[-1]))  # kỳ mới nhất để chờ duyệt

    def trade(acc, t, share, sym=None, stops=True):
        """share: phần vốn dùng làm ký quỹ."""
        sym = sym or rnd.choice(SYMBOLS)
        q, ins = px.get_quote(sym), px.ins[sym]
        if q is None:
            return
        with svc.session(engine) as s:
            a = s.execute(text('SELECT * FROM trading_accounts WHERE id = :i'), {'i': acc}).mappings().one()
            eq = svc.account_state(s, a, svc._cash_account(s, a['user_id'], 'USD', a['mode']), px, px.now)['equity']
            s.commit()
        qty = (eq * Decimal(str(share)) / (q.ask * ins['contract_size'] * ins['margin_rate'])).quantize(Decimal('0.01'), ROUND_DOWN)
        if qty < ins['min_qty']:
            return
        side, sl, tp = rnd.choice(['buy', 'sell']), None, None
        if stops and rnd.random() < 0.6:
            tick, sign = Decimal(ins['tick_size']), 1 if side == 'buy' else -1
            lvl = lambda pct: str((q.bid * (1 + sign * Decimal(str(pct))) / tick).to_integral_value() * tick)  # noqa: E731
            sl, tp = lvl(-rnd.uniform(0.006, 0.015)), lvl(rnd.uniform(0.007, 0.02))
        try:
            o = svc.place_order(engine, px, 'client', t['uid'], {'account_id': acc, 'symbol': sym, 'side': side, 'type': 'market', 'qty': str(qty), 'sl': sl, 'tp': tp},
                                f'seed:hist:{acc}:{px.now}:{sym}', now=px.now)
            t['open'][o['position_id']] = px.now + rnd.choice([3, 6, 12, 20, 30, 48]) * HOUR
            stats['lệnh khớp'] += 1
        except ApiError as e:
            stats[f'lệnh bị từ chối: {e.code}'] += 1

    for px.now in range(start, end + 1, HOUR):
        for job in todo.pop(px.now, []):
            job()
        hour = px.now // HOUR % 24
        for acc, t in traders.items():
            if t['open']:
                for c in svc.monitor_account(engine, acc, px, now=px.now)['closed']:
                    t['open'].pop(c['id'], None)
                    stats[f"đóng do {c['reason']}"] += 1
            for pid, due in list(t['open'].items()):
                if px.now >= due and px.now < end - 6 * HOUR:
                    try:
                        svc.close_position(engine, px, 'client', t['uid'], pid, acc, now=px.now)
                        del t['open'][pid]
                        stats['đóng tay'] += 1
                    except ApiError as e:
                        if e.code != 'price_unavailable':  # cuối tuần: đợi có giá
                            raise
            if 1 <= hour <= 20 and px.now < end - 2 * HOUR and len(t['open']) < 4 and rnd.random() < 0.07:
                trade(acc, t, rnd.uniform(0.03, 0.15))
        if hour == 0 and px.now == end - end % (24 * HOUR):
            print('đã tới hôm nay:', dict(stats))

    px.now = end
    by_n = {t['n']: (acc, t) for acc, t in traders.items()}
    for n, share in ((9, 0.90), (10, 0.45), (4, 0.30)):  # để màn Rủi ro có đủ mức: sát ngưỡng, cần để ý, an toàn
        trade(*by_n[n], share, 'EURUSD', stops=False)
    for n, kind, amount in ((3, 'withdrawal', 12000), (7, 'deposit', 2500), (8, 'withdrawal', 800), (1, 'deposit', 15000)):  # hàng đợi hôm nay
        acc, t = by_n[n]
        fund(t['uid'], acc, kind, amount, f'today:{n}', decision=None)()

    days = [first_day + timedelta(days=d) for d in range(1, DAYS + 1)]
    with engine.begin() as c:
        c.execute(text('DELETE FROM report_runs WHERE period_from >= :f'), {'f': first_day})
    for d in days:
        px.now = int(datetime(d.year, d.month, d.day, 0, 10, tzinfo=timezone.utc).timestamp()) * 1000
        stats['báo cáo'] += reports_job.run_once(engine, d)
    px.now = end
    with engine.connect() as c:
        bad = c.execute(text('SELECT COUNT(*) FROM v_unbalanced_transactions')).scalar()
    for k in sorted(stats):
        print(f'{k}: {stats[k]}')
    print('giao dịch sổ cái lệch:', bad)
    if bad:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
