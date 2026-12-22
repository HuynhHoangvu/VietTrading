"""Test db/migrate.py trên MySQL 8.4 thật (Docker)."""
import pytest

from db.migrate import MigrationError, migrate, split_sql
from services.collector.testsupport import docker_ok, fresh_db, mysql_server

pytestmark = pytest.mark.skipif(not docker_ok(), reason='cần Docker')


@pytest.fixture(scope='module')
def server():
    with mysql_server() as s:
        yield s


def test_split_sql_delimiter_and_comments():
    sql = "-- it's a comment; x\nCREATE TABLE a (c VARCHAR(5) DEFAULT ';'); /* ; */\nDELIMITER //\nCREATE TRIGGER t BEFORE UPDATE ON a FOR EACH ROW SET NEW.c = 'x;y'//\nDELIMITER ;\nSELECT 1;"
    st = split_sql(sql)
    assert len(st) == 3 and st[0].startswith('CREATE TABLE a') and "'x;y'" in st[1] and st[2] == 'SELECT 1'


def test_baseline_creates_tables_and_triggers_and_is_idempotent(server, tmp_path):
    c = fresh_db(server, migrate_baseline=False)
    assert migrate(c, tmp_path) == ['0000_baseline']  # thư mục migration rỗng: chỉ baseline
    with c.cursor() as cur:
        cur.execute('SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema=DATABASE()')
        assert cur.fetchone()[0] == 6
        cur.execute("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('candles','instruments','ingest_runs','data_issues','market_indicators')")
        assert cur.fetchone()[0] == 5
        cur.execute('SELECT COUNT(*) FROM schema_migrations')
        assert cur.fetchone()[0] == 1
    assert migrate(c, tmp_path) == []  # chạy lại: không áp dụng gì
    with c.cursor() as cur:
        cur.execute('SELECT COUNT(*) FROM schema_migrations')
        assert cur.fetchone()[0] == 1


def test_numbered_migrations_in_order_and_checksum_guard(server, tmp_path):
    c = fresh_db(server)
    (tmp_path / '0002_b.sql').write_text('INSERT INTO zz VALUES (2);')
    (tmp_path / '0001_a.sql').write_text('CREATE TABLE zz (n INT);\nINSERT INTO zz VALUES (1);')
    assert migrate(c, tmp_path) == ['0001_a', '0002_b']
    with c.cursor() as cur:
        cur.execute('SELECT n FROM zz ORDER BY n')
        assert [r[0] for r in cur.fetchall()] == [1, 2]
    assert migrate(c, tmp_path) == []
    (tmp_path / '0001_a.sql').write_text('CREATE TABLE zz (n INT); -- sửa sau khi đã chạy', encoding='utf-8')
    with pytest.raises(MigrationError, match='0001_a'):
        migrate(c, tmp_path)
    with c.cursor() as cur:  # lỗi checksum không làm gì thêm
        cur.execute('SELECT COUNT(*) FROM zz')
        assert cur.fetchone()[0] == 2


def test_trigger_still_blocks_ledger_update_after_migrate(server):
    c = fresh_db(server)
    with c.cursor() as cur:
        cur.execute("INSERT INTO ledger_transactions (idempotency_key, kind) VALUES ('k','deposit')")
        with pytest.raises(Exception, match='bat bien'):
            cur.execute("UPDATE ledger_transactions SET description='x'")
