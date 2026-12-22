"""Kiểm lược đồ contracts/schema.sql trên MySQL 8.4 thật (Docker). Bỏ qua nếu không có Docker.
Mỗi test thử PHÁ một bất biến và yêu cầu cơ sở dữ liệu từ chối."""
import shutil
import subprocess
import time
import uuid
from pathlib import Path

import pytest

import os
SCHEMA = Path(os.environ['SCHEMA_FILE']) if os.environ.get('SCHEMA_FILE') else Path(__file__).parent.parent / 'contracts' / 'schema.sql'
PW = 'testpw'


def _docker_ok():
    if not shutil.which('docker'):
        return False
    return subprocess.run(['docker', 'info'], capture_output=True).returncode == 0


pytestmark = pytest.mark.skipif(not _docker_ok(), reason='cần Docker để chạy MySQL thật')


@pytest.fixture(scope='module')
def db():
    name = 'schema-test-' + uuid.uuid4().hex[:8]
    subprocess.run(['docker', 'run', '-d', '--rm', '--name', name, '-e', f'MYSQL_ROOT_PASSWORD={PW}', '-e', 'MYSQL_DATABASE=t', 'mysql:8.4'],
                   check=True, capture_output=True)

    def run(sql, db='t', check=False):
        r = subprocess.run(['docker', 'exec', '-i', name, 'mysql', '-uroot', f'-p{PW}', '-N', '-B', db], input=sql, capture_output=True, text=True, encoding='utf-8')
        if check and r.returncode:
            raise AssertionError(r.stderr)
        return r

    try:
        for _ in range(60):  # chờ máy chủ sẵn sàng (lần khởi động đầu có thể khởi động lại một lần)
            if subprocess.run(['docker', 'exec', name, 'mysqladmin', '-uroot', f'-p{PW}', 'ping'], capture_output=True).returncode == 0 and run('SELECT 1').returncode == 0:
                break
            time.sleep(2)
        else:
            pytest.fail('MySQL không khởi động được')
        time.sleep(3)
        run(SCHEMA.read_text(encoding='utf-8'), check=True)
        yield run
    finally:
        subprocess.run(['docker', 'rm', '-f', name], capture_output=True)


def rejected(r, text=None):
    assert r.returncode != 0, 'cơ sở dữ liệu lẽ ra phải từ chối'
    if text:
        assert text in r.stderr, r.stderr


def test_all_tables_created(db):
    out = db("SELECT table_name FROM information_schema.tables WHERE table_schema='t' AND table_type='BASE TABLE'", check=True).stdout.split()
    for t in ('users', 'audit_log', 'ib_nodes', 'ib_closure', 'instruments', 'ledger_entries', 'funding_requests', 'orders', 'positions', 'trades', 'commissions', 'candles', 'signals'):
        assert t in out, t


def _seed_users(db):
    db("INSERT IGNORE INTO users (id,email,password_hash,full_name,role) VALUES (1,'a@x','h','A','admin'),(2,'b@x','h','B','client'),(3,'c@x','h','C','ib')", check=True)


def test_ledger_is_append_only(db):
    _seed_users(db)
    db("INSERT INTO ledger_accounts (id,owner_user_id,kind) VALUES (10,2,'client_cash'),(11,NULL,'platform_clearing')", check=True)
    db("INSERT INTO ledger_transactions (id,idempotency_key,kind) VALUES (100,'dep-1','deposit')", check=True)
    db("INSERT INTO ledger_entries (transaction_id,ledger_account_id,amount) VALUES (100,10,500),(100,11,-500)", check=True)
    rejected(db("UPDATE ledger_entries SET amount=999 WHERE transaction_id=100"), 'khong duoc sua')
    rejected(db("DELETE FROM ledger_entries WHERE transaction_id=100"), 'khong duoc xoa')
    rejected(db("UPDATE ledger_transactions SET kind='fee' WHERE id=100"), 'khong duoc sua')
    rejected(db("DELETE FROM ledger_transactions WHERE id=100"), 'khong duoc xoa')


def test_unbalanced_transaction_is_detected_and_balances_are_derived(db):
    db("INSERT INTO ledger_transactions (id,idempotency_key,kind) VALUES (101,'bad-1','adjustment')", check=True)
    db("INSERT INTO ledger_entries (transaction_id,ledger_account_id,amount) VALUES (101,10,30)", check=True)  # thiếu bút toán đối ứng
    bad = db("SELECT transaction_id FROM v_unbalanced_transactions", check=True).stdout.split()
    assert bad == ['101']
    bal = dict(zip(*[iter(db("SELECT ledger_account_id, balance FROM v_ledger_balances WHERE ledger_account_id IN (10,11) ORDER BY 1", check=True).stdout.split())] * 2))
    assert float(bal['10']) == 530 and float(bal['11']) == -500


def test_idempotency_keys_are_unique(db):
    rejected(db("INSERT INTO ledger_transactions (idempotency_key,kind) VALUES ('dep-1','deposit')"), 'Duplicate')
    db("INSERT INTO instruments (id,symbol,name,grp,contract_size,tick_size,price_decimals,margin_rate,maintenance_rate,price_source,source_symbol) "
       "VALUES (1,'XAU-USD','Gold','metal',100,0.01,2,0.05,0.025,'mexc','GOLD_USDT')", check=True)
    db("INSERT INTO trading_accounts (id,user_id) VALUES (1,2)", check=True)
    db("INSERT INTO orders (account_id,instrument_id,client_order_id,side,type,qty) VALUES (1,1,'c1','buy','market',1)", check=True)
    rejected(db("INSERT INTO orders (account_id,instrument_id,client_order_id,side,type,qty) VALUES (1,1,'c1','buy','market',1)"), 'Duplicate')


def test_check_constraints_reject_invalid_rows(db):
    # nến sai: high thấp hơn close
    rejected(db("INSERT INTO candles VALUES (1,'1h','2026-01-01 00:00:00',10,11,9,12,1,'2026-01-01 01:00:00')"), 'ck_candle_ohlc')
    db("INSERT INTO candles VALUES (1,'1h','2026-01-01 00:00:00',10,12,9,11,1,'2026-01-01 01:00:00')", check=True)
    rejected(db("INSERT INTO candles VALUES (1,'1h','2026-01-01 00:00:00',10,12,9,11,1,'2026-01-01 01:00:00')"), 'Duplicate')  # trùng khoá
    # hợp đồng: ký quỹ duy trì lớn hơn ký quỹ ban đầu
    rejected(db("INSERT INTO instruments (symbol,name,grp,contract_size,tick_size,price_decimals,margin_rate,maintenance_rate,price_source,source_symbol) "
                "VALUES ('X','X','metal',1,0.01,2,0.05,0.10,'sim','X')"), 'ck_instr_margin')
    # nạp/rút: số tiền không dương, và trạng thái đã duyệt phải có người duyệt
    rejected(db("INSERT INTO funding_requests (user_id,kind,amount,idempotency_key) VALUES (2,'deposit',0,'f0')"), 'ck_fr_amount')
    rejected(db("INSERT INTO funding_requests (user_id,kind,amount,status,idempotency_key) VALUES (2,'deposit',10,'approved','f1')"), 'ck_fr_decided')
    # vị thế đã đóng phải có giá đóng, lý do và lãi lỗ
    rejected(db("INSERT INTO positions (account_id,instrument_id,side,qty,entry_price,margin_used,status) VALUES (1,1,'buy',1,100,5,'closed')"), 'ck_pos_closed')
    # bút toán bằng 0
    rejected(db("INSERT INTO ledger_entries (transaction_id,ledger_account_id,amount) VALUES (100,10,0)"), 'ck_le_nonzero')


def test_audit_log_is_append_only(db):
    db("INSERT INTO audit_log (actor_user_id,action,entity_type,entity_id) VALUES (1,'funding.approve','funding_request','1')", check=True)
    rejected(db("UPDATE audit_log SET action='x'"), 'khong duoc sua')
    rejected(db("DELETE FROM audit_log"), 'khong duoc xoa')


def test_ib_closure_returns_whole_downline_in_one_query(db):
    db("INSERT INTO users (id,email,password_hash,full_name,role) VALUES (4,'d@x','h','D','ib'),(5,'e@x','h','E','ib')", check=True)
    db("INSERT INTO ib_nodes (user_id,parent_user_id,rebate_per_lot) VALUES (3,NULL,10),(4,3,7),(5,4,4)", check=True)
    db("INSERT INTO ib_closure VALUES (3,3,0),(4,4,0),(5,5,0),(3,4,1),(4,5,1),(3,5,2)", check=True)
    down = db("SELECT descendant_id FROM ib_closure WHERE ancestor_id=3 AND depth>0 ORDER BY descendant_id", check=True).stdout.split()
    assert down == ['4', '5']
    rejected(db("INSERT INTO ib_nodes (user_id,parent_user_id,rebate_per_lot) VALUES (2,2,1)"), 'ck_ibn_self')


def test_candle_range_query_prunes_partitions(db):
    plan = db("EXPLAIN SELECT * FROM candles WHERE instrument_id=1 AND timeframe='1h' AND open_time >= '2026-03-01' AND open_time < '2026-04-01'", check=True).stdout
    assert 'p2026' in plan and 'p2025' not in plan and 'p2024' not in plan, plan  # chỉ quét phân vùng của năm 2026
