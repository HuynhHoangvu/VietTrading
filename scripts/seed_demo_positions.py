"""Đặt vài lệnh cho khách demo để màn giao dịch có vị thế đang mở; lệnh của client3 (tài khoản live) để màn Rủi ro có dữ liệu. Chạy SAU scripts/seed_demo.py, khi có giá.

Đi qua đúng service đặt lệnh (giá thật lúc chạy, ký quỹ, sổ cái, audit), không ghi thẳng vào bảng. Khoá lệnh cố định nên chạy lại không mở thêm.
client3 chưa nạp tiền thử nghiệm thì bỏ qua, chạy lại sau khi nạp.
Env như API: DATABASE_URL, REDIS_URL; DEMO_DOMAIN (mặc định demo.test).
"""
import os
import sys
from pathlib import Path
from types import SimpleNamespace

from redis import Redis
from sqlalchemy import create_engine, text

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.api.core.config import Settings  # noqa: E402
from services.api.core.errors import ApiError  # noqa: E402
from services.api.trading import okx_feed, service as svc  # noqa: E402

# Khối lượng nhỏ so với số dư đầu (1.000 và 25.000 USD) để biến động thường ngày không chạm mức đóng cưỡng bức.
ORDERS = [('client1', 'BTC-USDT-SWAP', 'buy', '2'), ('client1', 'ETH-USDT-SWAP', 'buy', '2'), ('client1', 'SOL-USDT-SWAP', 'sell', '3'),
          ('client2', 'BTC-USDT-SWAP', 'buy', '15'), ('client2', 'ETH-USDT-SWAP', 'sell', '20'),
          ('client3', 'BTC-USDT-SWAP', 'buy', '1'), ('client3', 'ETH-USDT-SWAP', 'sell', '1')]


def main() -> None:
    engine = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)
    provider = okx_feed.build_provider(SimpleNamespace(redis=Redis.from_url(os.environ['REDIS_URL'], decode_responses=True), cfg=Settings.from_env()), engine)
    domain, failed = os.environ.get('DEMO_DOMAIN', 'demo.test'), 0
    for name, symbol, side, qty in ORDERS:
        with engine.connect() as c:
            row = c.execute(text("SELECT a.id, a.user_id FROM trading_accounts a JOIN users u ON u.id = a.user_id WHERE u.email = :e AND a.mode = :m ORDER BY a.id LIMIT 1"),
                            {'e': f'{name}@{domain}', 'm': 'live' if name == 'client3' else 'demo'}).first()
            cash = c.execute(text("SELECT COALESCE(SUM(e.amount), 0) FROM ledger_entries e JOIN ledger_accounts l ON l.id = e.ledger_account_id WHERE l.owner_user_id = :u AND l.kind IN ('client_cash', 'client_cash_demo')"),
                             {'u': row.user_id}).scalar_one() if row else 0
        if row is None:
            raise SystemExit(f'Thiếu tài khoản của {name}, chạy scripts/seed_demo.py trước.')
        if cash <= 0:  # lệnh bị từ chối sẽ giữ khoá, nên không gửi khi chưa có tiền
            print(f'{name} {symbol}: bỏ qua, chưa có số dư')
            continue
        try:
            o = svc.place_order(engine, provider, 'client', row.user_id, {'account_id': row.id, 'symbol': symbol, 'side': side, 'type': 'market', 'qty': qty}, f'seed:position:{name}:{symbol}')
            print(f"{name} {side} {qty} {symbol}: {o['status']}")
        except ApiError as e:
            failed += 1
            print(f'{name} {side} {qty} {symbol}: bị từ chối, {e.code}')
    if failed:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
