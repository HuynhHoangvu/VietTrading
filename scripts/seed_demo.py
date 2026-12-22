"""Seed dữ liệu demo cho nền tảng (chạy lại không nhân đôi). Cần schema đã migrate (python -m db.migrate).

Env: DATABASE_URL (sqlalchemy, như API). SEED_PASSWORD: mật khẩu chung của các tài khoản demo; không đặt thì sinh ngẫu nhiên
và IN RA MỘT LẦN (chỉ khi tạo mới người dùng). DEMO_DOMAIN (mặc định demo.test) cho email.
Tạo: admin, manager (rủi ro), ib, ba khách (client1, client2 demo; client3 live số dư 0), instruments của collector, và số dư đầu bằng bút toán sổ cái
(deposit từ platform_clearing, khoá idempotency cố định). Lịch sử nến (6 khung) của XAU-USD và hai kỳ hạn XAU-USD-26Z, XAU-USD-27M được sinh tất định, kết thúc đúng giá mở đầu của kịch bản gold-term
(27M luôn cao hơn 26Z đúng basis của kịch bản). Thêm danh mục OKX thật từ snapshot services/collector/okx_catalog.json (100 crypto vĩnh cửu, hàng hoá, kỳ hạn BTC-USD/ETH-USD); giá và nến của chúng lấy từ OKX công khai qua API.
"""
import json
import os
import secrets
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from libs.finance import ledger as fled  # noqa: E402
from services.api.core.security import hash_password  # noqa: E402
from services.api.crm.ib import add_ib_node  # noqa: E402
from services.collector.seed import retire_instruments, seed_instruments, seed_okx_catalog, seed_term_contracts, seed_yahoo  # noqa: E402
from services.collector.seed_fx import seed_fx_candles, seed_fx_instruments  # noqa: E402

OPENING = {'client1': Decimal('1000'), 'client2': Decimal('25000')}
USERS = [('admin', 'admin', 'Quản trị viên'), ('manager', 'manager', 'Quản lý rủi ro'), ('ib', 'ib', 'IB Demo'),
         ('client1', 'client', 'Khách hàng một'), ('client2', 'client', 'Khách hàng hai'), ('client3', 'client', 'Khách hàng live (thanh toán thử nghiệm)')]
# client3 có tài khoản mode='live', số dư đầu 0: tiền chỉ vào qua nạp VNPay sandbox. client1/client2 là tài khoản demo (tiền ảo, ví client_cash_demo).
# Một khách thật có thể có cả hai (xem POST /v1/demo/open-account); seed giữ mỗi người một loại cho dễ thử.
LIVE = ('client3',)
DEMO_SIM: tuple[str, ...] = ()  # production không còn mã giá giả lập: mọi mã hàng hoá/ngoại hối dùng nguồn yahoo (seed_yahoo)
SCENARIO = 'gold-term.json'


def scenario_open_price(symbol: str = 'XAU-USD') -> Decimal:
    """Giá (bid+ask)/2 mở đầu của symbol trong kịch bản; kỳ hạn = giá bước đầu + basis của leg (đúng như gateway/scenario.go)."""
    f = ROOT / 'services' / 'gateway' / 'scenarios' / SCENARIO
    for st in json.loads(f.read_text(encoding='utf-8'))['steps']:
        base = (Decimal(st['bid']) + Decimal(st['ask'])) / 2 if st.get('symbol') else None
        if st.get('symbol') == symbol:
            return base
        for leg in st.get('also', []):
            if leg['symbol'] == symbol:
                return base + Decimal(leg['basis'])
    raise SystemExit(f'kịch bản {SCENARIO} không có giá {symbol}')


def main() -> None:
    eng = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)
    domain = os.environ.get('DEMO_DOMAIN', 'demo.test')
    pw = os.environ.get('SEED_PASSWORD') or ''
    generated = not pw
    pw = pw or secrets.token_urlsafe(12)
    ph, ids, created = None, {}, []
    raw = eng.raw_connection()
    try:
        print(f'instruments mới: {seed_instruments(raw)}')
        print(f'kỳ hạn mới: {seed_term_contracts(raw)}')
        print(f'danh mục OKX mới: {seed_okx_catalog(raw)}')
        seed_fx_instruments(raw)  # tạo dòng instruments cho cặp ngoại hối; giá và nến lấy từ Yahoo bên dưới, KHÔNG sinh nến mô hình
        print(f'hàng hoá/ngoại hối chuyển sang nguồn yahoo: {seed_yahoo(raw)}')
        print(f'ngừng niêm yết (không có nguồn giá): {retire_instruments(raw)}')
        raw.commit()
    finally:
        raw.close()
    with Session(eng) as s, s.begin():
        for sym in DEMO_SIM:
            s.execute(text("UPDATE instruments SET price_source = 'sim' WHERE symbol = :s"), {'s': sym})
        for name, role, full in USERS:
            email = f'{name}@{domain}'
            uid = s.execute(text('SELECT id FROM users WHERE email=:e'), {'e': email}).scalar()
            if uid is None:
                ph = ph or hash_password(pw)
                uid = s.execute(text('INSERT INTO users (email, password_hash, full_name, role) VALUES (:e,:h,:n,:r)'),
                                {'e': email, 'h': ph, 'n': full, 'r': role}).lastrowid
                created.append(email)
            ids[name] = uid
        if not s.execute(text('SELECT 1 FROM ib_nodes WHERE user_id=:u'), {'u': ids['ib']}).first():
            add_ib_node(s, ids['ib'], None, '5')
        for cl in ('client1', 'client2', *LIVE):
            s.execute(text('INSERT INTO client_profiles (user_id, ib_user_id) VALUES (:u,:i) ON DUPLICATE KEY UPDATE user_id=user_id'), {'u': ids[cl], 'i': ids['ib']})
            if not s.execute(text('SELECT 1 FROM trading_accounts WHERE user_id=:u'), {'u': ids[cl]}).first():
                s.execute(text("INSERT INTO trading_accounts (user_id, currency, leverage, mode) VALUES (:u,'USD',20,:m)"),
                          {'u': ids[cl], 'm': 'live' if cl in LIVE else 'demo'})
        # tài khoản sổ cái nền tảng: owner NULL không được UNIQUE chặn trùng nên kiểm tay (seed chạy tuần tự)
        for k in ('platform_clearing', 'platform_fees', 'platform_pnl'):
            if not s.execute(text("SELECT 1 FROM ledger_accounts WHERE owner_user_id IS NULL AND kind=:k AND currency='USD'"), {'k': k}).first():
                s.execute(text("INSERT INTO ledger_accounts (owner_user_id, kind, currency) VALUES (NULL,:k,'USD')"), {'k': k})
        clearing = s.execute(text("SELECT MIN(id) FROM ledger_accounts WHERE owner_user_id IS NULL AND kind='platform_clearing'")).scalar()
        for cl, amount in OPENING.items():
            kind = 'client_cash' if cl in LIVE else 'client_cash_demo'
            s.execute(text("INSERT IGNORE INTO ledger_accounts (owner_user_id, kind, currency) VALUES (:u,:k,'USD')"), {'u': ids[cl], 'k': kind})
            cash = s.execute(text("SELECT id FROM ledger_accounts WHERE owner_user_id=:u AND kind=:k AND currency='USD'"), {'u': ids[cl], 'k': kind}).scalar_one()
            tx = fled.deposit(f'seed:opening:{cl}', cash, clearing, amount)
            if s.execute(text('SELECT 1 FROM ledger_transactions WHERE idempotency_key=:k'), {'k': tx.idempotency_key}).first():
                continue
            tid = s.execute(text("INSERT INTO ledger_transactions (idempotency_key, kind, ref_type, description, created_by) VALUES (:k,'deposit','seed','Số dư đầu kỳ (seed)',:b)"),
                            {'k': tx.idempotency_key, 'b': ids['admin']}).lastrowid
            for e in tx.entries:
                s.execute(text('INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount, currency) VALUES (:t,:a,:m,:c)'),
                          {'t': tid, 'a': e.account_id, 'm': e.amount, 'c': e.currency})
    print('tài khoản:', ', '.join(f'{n}@{domain}' for n, _, _ in USERS))
    if created and generated:
        print(f'MẬT KHẨU (sinh ngẫu nhiên, chỉ in một lần): {pw}')
    elif created:
        print('mật khẩu lấy từ SEED_PASSWORD')
    else:
        print('người dùng đã có, không đổi mật khẩu')


if __name__ == '__main__':
    main()
