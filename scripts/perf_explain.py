"""Đo hiệu năng truy vấn nóng trên dữ liệu lớn có số liệu trước/sau khi thêm chỉ mục (db/migrations/0016_report_indexes.sql).
Chạy trên MySQL RIÊNG (không bao giờ trỏ vào DB thật): DB_HOST/DB_PORT/DB_USER/DB_PASSWORD, DB_NAME mặc định perf.
  python scripts/perf_explain.py --rows 1000000 --out docs/BAO_CAO_HIEU_NANG.md
Quy trình: migrate -> nạp dữ liệu giả -> bỏ các chỉ mục mới -> đo (trước) -> thêm chỉ mục -> đo (sau) -> ghi báo cáo. Mỗi truy vấn đo 5 lần, lấy trung vị."""
import argparse
import os
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pymysql  # noqa: E402

from db import migrate  # noqa: E402

NEW_INDEXES = [('trades', 'ix_tr_created', '(created_at)'), ('positions', 'ix_pos_status_closed', '(status, closed_at)'), ('commissions', 'ix_com_created', '(created_at)')]
RANGE = "t.created_at >= '2026-03-01' AND t.created_at < '2026-04-01'"
QUERIES = [
    ('Báo cáo: phí và khối lượng theo ngày, 1 tháng, tài khoản live',
     f"SELECT DATE(t.created_at) d, COUNT(*), SUM(t.qty), SUM(t.fee) FROM trades t JOIN positions p ON p.id = t.position_id JOIN trading_accounts a ON a.id = p.account_id WHERE a.mode = 'live' AND {RANGE} GROUP BY DATE(t.created_at)"),
    ('Báo cáo: vị thế đã đóng trong 1 tháng',
     "SELECT DATE(p.closed_at) d, p.realized_pnl FROM positions p JOIN trading_accounts a ON a.id = p.account_id WHERE a.mode = 'live' AND p.status = 'closed' AND p.closed_at >= '2026-03-01' AND p.closed_at < '2026-04-01'"),
    ('Báo cáo: hoa hồng theo ngày, 1 tháng',
     "SELECT DATE(c.created_at) d, SUM(c.amount) FROM commissions c WHERE c.created_at >= '2026-03-01' AND c.created_at < '2026-04-01' GROUP BY DATE(c.created_at)"),
    ('Sao kê: 50 bút toán mới nhất của một tài khoản', 'SELECT * FROM ledger_entries WHERE ledger_account_id = 1234 ORDER BY id DESC LIMIT 50'),
    ('Số dư: tổng bút toán của một tài khoản', 'SELECT SUM(amount) FROM ledger_entries WHERE ledger_account_id = 1234'),
    ('Danh sách vị thế đang mở của một tài khoản', "SELECT * FROM positions WHERE account_id = 1234 AND status = 'open'"),
    ('Hoa hồng IB chưa chi trả', "SELECT SUM(amount) FROM commissions WHERE ib_user_id = 5 AND status = 'accrued'"),
    ('Tin mới nhất', "SELECT id, title FROM news_items WHERE kind = 'headline' ORDER BY published_at DESC LIMIT 20"),
]


def q(cur, sql, *a):
    cur.execute(sql, a or None)
    return cur.fetchall()


def has_index(cur, table, name):
    return bool(q(cur, 'SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = %s AND index_name = %s', table, name))


def seed(cur, n):
    cur.execute('SET FOREIGN_KEY_CHECKS = 0, UNIQUE_CHECKS = 0')
    for t in ('users', 'instruments', 'trading_accounts', 'positions', 'trades', 'commissions', 'ledger_accounts', 'ledger_transactions', 'ledger_entries', 'news_items'):
        cur.execute(f'TRUNCATE TABLE {t}')  # DB đo là DB tạm: bỏ dữ liệu mồi của migration để id không đụng nhau
    cur.execute('CREATE TABLE nums (n INT PRIMARY KEY)')
    cur.execute('CREATE TABLE dg (d INT)')
    cur.execute('INSERT INTO dg VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9)')
    cur.execute('INSERT INTO nums SELECT 1 + a.d + 10*b.d + 100*c.d + 1000*d.d + 10000*e.d + 100000*f.d + 1000000*g.d FROM dg a, dg b, dg c, dg d, dg e, dg f, dg g '
                'HAVING 1 + a.d + 10*b.d + 100*c.d + 1000*d.d + 10000*e.d + 100000*f.d + 1000000*g.d <= %s' if False else
                'INSERT INTO nums SELECT x FROM (SELECT 1 + a.d + 10*b.d + 100*c.d + 1000*d.d + 10000*e.d + 100000*f.d + 1000000*g.d AS x FROM dg a, dg b, dg c, dg d, dg e, dg f, dg g) s WHERE x <= %s', (n,))
    cur.execute("INSERT INTO users (id, email, password_hash, full_name, role) SELECT n, CONCAT('u', n, '@perf.test'), 'x', CONCAT('U', n), IF(n <= 2000, 'client', 'ib') FROM nums WHERE n <= 2050")
    cur.execute("INSERT INTO instruments (id, symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, commission_per_lot, price_source, source_symbol) VALUES (1, 'XAU-USD', 'XAU', 'metal', 100, 0.01, 2, 0.05, 0.025, 3, 'sim', 'X')")
    cur.execute("INSERT INTO trading_accounts (id, user_id, currency, mode) SELECT n, n, 'USD', IF(n % 2 = 0, 'live', 'demo') FROM nums WHERE n <= 2000")
    cur.execute("INSERT INTO positions (id, account_id, instrument_id, side, qty, entry_price, margin_used, status, opened_at, closed_at, close_price, close_reason, realized_pnl) "
                "SELECT n, 1 + n % 2000, 1, IF(n % 2, 'buy', 'sell'), 1, 2000, 100, IF(n % 100 = 0, 'open', 'closed'), TIMESTAMP('2026-01-01') + INTERVAL (n % 330) DAY, "
                "IF(n % 100 = 0, NULL, TIMESTAMP('2026-01-01') + INTERVAL (n % 330) DAY + INTERVAL (n % 86400) SECOND), IF(n % 100 = 0, NULL, 2010), IF(n % 100 = 0, NULL, 'manual'), IF(n % 100 = 0, NULL, (n % 2001) - 1000) FROM nums")
    cur.execute("INSERT INTO trades (id, position_id, kind, qty, price, fee, created_at) SELECT n, n, 'close', 1, 2010, 3, TIMESTAMP('2026-01-01') + INTERVAL (n % 330) DAY + INTERVAL (n % 86400) SECOND FROM nums WHERE n % 100 <> 0")
    cur.execute("INSERT INTO commissions (trade_id, ib_user_id, lots, rate, amount, status, created_at) SELECT n, 2001 + n % 50, 1, 2, 2, IF(n % 3 = 0, 'paid', 'accrued'), TIMESTAMP('2026-01-01') + INTERVAL (n % 330) DAY + INTERVAL (n % 86400) SECOND FROM nums WHERE n % 2 = 0 AND n % 100 <> 0")
    cur.execute("INSERT INTO ledger_accounts (id, owner_user_id, kind, currency) SELECT n, n, 'client_cash', 'USD' FROM nums WHERE n <= 2000")
    cur.execute("INSERT INTO ledger_accounts (id, owner_user_id, kind, currency) VALUES (2001, NULL, 'platform_fees', 'USD')")
    half = n // 2
    cur.execute("INSERT INTO ledger_transactions (id, idempotency_key, kind) SELECT n, CONCAT('perf-', n), 'fee' FROM nums WHERE n <= %s", (half,))
    cur.execute("INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount) SELECT n, 1 + MOD(n, 2000), -3 FROM nums WHERE n <= %s", (half,))
    cur.execute("INSERT INTO ledger_entries (transaction_id, ledger_account_id, amount) SELECT n, 2001, 3 FROM nums WHERE n <= %s", (half,))
    cur.execute("INSERT INTO news_items (kind, source, title, published_at, hash) SELECT 'headline', 'fed', CONCAT('t', n), TIMESTAMP('2026-01-01') + INTERVAL n MINUTE, SHA2(n, 256) FROM nums WHERE n <= 200000")
    cur.execute('SET FOREIGN_KEY_CHECKS = 1, UNIQUE_CHECKS = 1')
    for t in ('users', 'trading_accounts', 'positions', 'trades', 'commissions', 'ledger_entries', 'news_items'):
        cur.execute(f'ANALYZE TABLE {t}')
        cur.fetchall()


def measure(cur):
    out = []
    for title, sql in QUERIES:
        ex = q(cur, 'EXPLAIN ' + sql)
        e = ex[0] if len(ex) == 1 else max(ex, key=lambda r: r[9] or 0)  # cột 9 = rows ước lượng; nối bảng thì lấy bảng quét nhiều nhất
        ts = []
        for _ in range(5):
            t0 = time.perf_counter()
            q(cur, sql)
            ts.append((time.perf_counter() - t0) * 1000)
        out.append({'title': title, 'ms': statistics.median(ts), 'key': e[6] or '(không dùng chỉ mục)', 'rows': e[9], 'type': e[4]})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--rows', type=int, default=1_000_000)
    ap.add_argument('--out', default=str(ROOT / 'docs' / 'BAO_CAO_HIEU_NANG.md'))
    a = ap.parse_args()
    name = os.environ.get('DB_NAME', 'perf')
    root = migrate.connect(database=None)
    with root.cursor() as c:
        c.execute(f'DROP DATABASE IF EXISTS `{name}`')
        c.execute(f'CREATE DATABASE `{name}` CHARACTER SET utf8mb4')
    os.environ['DB_NAME'] = name
    conn = migrate.connect()
    migrate.migrate(conn)
    cur = conn.cursor()
    t0 = time.time()
    seed(cur, a.rows)
    seed_s = time.time() - t0
    for t, i, _ in NEW_INDEXES:
        if has_index(cur, t, i):
            cur.execute(f'ALTER TABLE {t} DROP INDEX {i}')
    before = measure(cur)
    for t, i, cols in NEW_INDEXES:
        cur.execute(f'ALTER TABLE {t} ADD INDEX {i} {cols}')
    after = measure(cur)
    counts = {t: q(cur, f'SELECT COUNT(*) FROM {t}')[0][0] for t in ('positions', 'trades', 'commissions', 'ledger_entries', 'news_items')}
    ver = q(cur, 'SELECT VERSION()')[0][0]
    L = ['# Báo cáo hiệu năng MySQL', '',
         f'Đo bằng `scripts/perf_explain.py` trên MySQL {ver} riêng (container Docker, không phải DB thật), dữ liệu giả sinh bằng SQL, nạp mất {seed_s:.0f} giây.',
         'Số dòng: ' + ', '.join(f'{k} {v:,}' for k, v in counts.items()) + '.',
         'Mỗi truy vấn chạy 5 lần, lấy trung vị (ms). "Dòng quét ước lượng" lấy từ EXPLAIN của bảng quét nhiều nhất. Máy dev, một lần đo: dùng để so sánh trước/sau, không phải số cam kết trên production.', '',
         '| Truy vấn | Trước (ms) | Sau (ms) | Cải thiện | Chỉ mục sau | Dòng quét ước lượng trước → sau |', '|---|---|---|---|---|---|']
    for b, f in zip(before, after):
        L.append(f"| {b['title']} | {b['ms']:.1f} | {f['ms']:.1f} | {b['ms'] / f['ms']:.1f}x | {f['key']} | {b['rows']:,} → {f['rows']:,} |")
    L += ['', 'Chỉ mục thêm ở migration `0016_report_indexes.sql`: ' + ', '.join(f'`{t}.{i} {c}`' for t, i, c in NEW_INDEXES) + '.',
          'Các truy vấn sao kê, số dư, vị thế đang mở, hoa hồng IB, tin mới đã dùng chỉ mục có sẵn từ trước nên không đổi.']
    Path(a.out).write_text('\n'.join(L) + '\n', encoding='utf-8')
    print('\n'.join(L))


if __name__ == '__main__':
    main()
