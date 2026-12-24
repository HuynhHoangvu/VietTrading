"""Hạ tầng test cho services/api/core: MySQL 8.4 và Redis thật trong Docker, dọn container kể cả khi lỗi.
Các file test_api_core_* nhập fixture từ đây."""
import os
import shutil
import subprocess
import time
import uuid
from pathlib import Path

import pymysql
import pytest
import redis as redis_lib
from argon2 import PasswordHasher
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from db.migrate import migrate
from services.api.core import create_app
from services.api.core.config import Settings

SCHEMA = Path(__file__).parent.parent / 'contracts' / 'schema.sql'
PW = 'testpw'
SECRET = 'test-secret-' + 'x' * 32  # giá trị giả
FAST_MYSQL = ['--skip-log-bin', '--innodb-flush-log-at-trx-commit=0', '--innodb-doublewrite=OFF', '--performance-schema=OFF']  # chỉ cho test: bỏ ghi đĩa
USER_PW = 'Passw0rd!xyz'
# Băm rẻ chỉ để test: verify đọc tham số từ chính chuỗi băm nên đăng nhập trong test nhanh gấp chục lần, còn mã thật không đổi.
_HASH = PasswordHasher(time_cost=1, memory_cost=8, parallelism=1).hash(USER_PW)


def _docker_ok():
    return bool(shutil.which('docker')) and subprocess.run(['docker', 'info'], capture_output=True).returncode == 0


def _port(name, inner):
    out = subprocess.run(['docker', 'port', name, str(inner)], capture_output=True, text=True).stdout
    return int(out.split()[0].rsplit(':', 1)[1])


# Máy dev giữ MySQL/Redis sống giữa các lượt pytest (bỏ khoảng 35 giây khởi động mỗi lượt, không để lại container rác vì tên cố định).
# CI (biến CI) dựng mới mỗi lượt. Dùng chung nghĩa là KHÔNG chạy hai lượt pytest cùng lúc. Lỗi checksum migration cũ: docker rm -f apicore-mysql-shared apicore-redis-shared.
SHARED = not os.environ.get('CI')


def _running(name):
    return subprocess.run(['docker', 'inspect', '-f', '{{.State.Running}}', name], capture_output=True, text=True).stdout.strip() == 'true'


@pytest.fixture(scope='session')
def infra():
    if not _docker_ok():
        pytest.skip('cần Docker')
    sfx = 'shared' if SHARED else uuid.uuid4().hex[:8]
    my, rd = f'apicore-mysql-{sfx}', f'apicore-redis-{sfx}'
    try:
        reused = SHARED and _running(my) and _running(rd)
        if not reused:
            subprocess.run(['docker', 'rm', '-f', my, rd], capture_output=True)  # dọn bản dở dang
            subprocess.run(['docker', 'run', '-d', '--rm', '--name', my, '-p', '127.0.0.1::3306', '-e', f'MYSQL_ROOT_PASSWORD={PW}',
                            '-e', 'MYSQL_DATABASE=t', '--tmpfs', '/var/lib/mysql', 'mysql:8.4', *FAST_MYSQL], check=True, capture_output=True)
            subprocess.run(['docker', 'run', '-d', '--rm', '--name', rd, '-p', '127.0.0.1::6379', 'redis:7-alpine'],
                           check=True, capture_output=True)
        mp, rp = _port(my, 3306), _port(rd, 6379)
        for _ in range(90):
            try:
                pymysql.connect(host='127.0.0.1', port=mp, user='root', password=PW, database='t').close()
                redis_lib.Redis(port=rp).ping()
                break
            except Exception:
                time.sleep(1)
        else:
            pytest.fail('MySQL/Redis không khởi động được')
        c = pymysql.connect(host='127.0.0.1', port=mp, user='root', password=PW, database='t', autocommit=True)
        try:
            if reused:  # dữ liệu còn sót của lượt trước (test tự chèn dòng, bảng không nằm trong TABLES) không được rò sang lượt này
                with c.cursor() as cur:
                    cur.execute('DROP DATABASE t')
                    cur.execute('CREATE DATABASE t')
                c.select_db('t')
            migrate(c)  # baseline contracts/schema.sql + db/migrations/*.sql, đúng cách dựng DB thật (chỉ áp file chưa chạy)
        finally:
            c.close()
        yield {'db': f'mysql+pymysql://root:{PW}@127.0.0.1:{mp}/t', 'redis': f'redis://127.0.0.1:{rp}/0'}
    finally:
        if not SHARED:
            subprocess.run(['docker', 'rm', '-f', my, rd], capture_output=True)


TABLES = ['ledger_entries', 'ledger_transactions', 'ledger_accounts', 'ticket_messages', 'tickets', 'kb_articles', 'compliance_case_notes', 'compliance_cases', 'verification_documents', 'kyc_requests', 'outbox_consumer_log', 'outbox_events', 'ledger_adjustments', 'risk_limits', 'commission_plan_assignments', 'commission_rules', 'commission_plans', 'ib_relationship_history', 'ib_tree_change_requests', 'ib_status_history', 'ib_profiles', 'trader_referrals', 'trader_referral_codes', 'crm_tasks', 'crm_activities', 'crm_leads', 'client_assignments', 'staff_reporting_lines', 'staff_assignment_history', 'staff_profiles', 'user_roles', 'audit_log', 'ib_closure', 'client_profiles', 'ib_nodes', 'trading_accounts', 'users']


def reset_tables(c, tables):
    """Xoá sạch `tables` như TRUNCATE nhưng chỉ chạm bảng đã bị dùng (còn dòng, hoặc bộ đếm id đã tăng). TRUNCATE là DDL, khoảng 0,3 giây mỗi bảng:
    60 bảng mỗi test là điểm nghẽn chính của cả bộ test, trong khi mỗi test chỉ đụng vài bảng."""
    c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
    c.execute(text('SET SESSION information_schema_stats_expiry=0'))  # không cho MySQL trả bộ đếm id cũ từ cache
    used = {r[0].lower() for r in c.execute(text('SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND auto_increment > 1'))}
    names = [t for t in tables if t not in used]
    if names:
        used |= {r[0] for r in c.execute(text(' UNION ALL '.join(f"SELECT '{t}' FROM DUAL WHERE EXISTS (SELECT 1 FROM {t})" for t in names)))}
    for t in tables:
        if t in used:
            c.execute(text(f'TRUNCATE TABLE {t}'))
    c.execute(text('SET FOREIGN_KEY_CHECKS=1'))


@pytest.fixture
def world(infra):
    """Dữ liệu: admin, manager; ib1 > ib2 (con), ib3 (cây khác); c1 của ib2, c2 của ib3, c3 không IB, c4 của ib1."""
    eng = create_engine(infra['db'])
    with eng.begin() as c:
        reset_tables(c, TABLES)
        ids = {}
        for i, (name, role) in enumerate([('admin', 'admin'), ('manager', 'manager'), ('ib1', 'ib'), ('ib2', 'ib'), ('ib3', 'ib'),
                                          ('c1', 'client'), ('c2', 'client'), ('c3', 'client'), ('c4', 'client')], 1):
            c.execute(text('INSERT INTO users (id, email, password_hash, full_name, role) VALUES (:i, :e, :h, :n, :r)'),
                      {'i': i, 'e': f'{name}@example.com', 'h': _HASH, 'n': name.upper(), 'r': role})
            ids[name] = i
        for n, parent in [('ib1', None), ('ib2', 'ib1'), ('ib3', None)]:
            c.execute(text('INSERT INTO ib_nodes (user_id, parent_user_id, rebate_per_lot) VALUES (:u, :p, 1)'),
                      {'u': ids[n], 'p': ids[parent] if parent else None})
        for a, d, dep in [('ib1', 'ib1', 0), ('ib2', 'ib2', 0), ('ib3', 'ib3', 0), ('ib1', 'ib2', 1)]:
            c.execute(text('INSERT INTO ib_closure VALUES (:a, :d, :p)'), {'a': ids[a], 'd': ids[d], 'p': dep})
        for cl, ib in [('c1', 'ib2'), ('c2', 'ib3'), ('c3', None), ('c4', 'ib1')]:
            c.execute(text('INSERT INTO client_profiles (user_id, ib_user_id) VALUES (:u, :i)'), {'u': ids[cl], 'i': ids[ib] if ib else None})
        c.execute(text("INSERT INTO trading_accounts (user_id, currency, leverage) VALUES (:u, 'USD', 20)"), {'u': ids['c1']})
    redis_lib.Redis.from_url(infra['redis']).flushdb()
    yield {'ids': ids, 'engine': eng, 'infra': infra}
    eng.dispose()


@pytest.fixture
def make_client(world):
    made = []

    def make(**over):
        cfg = Settings(database_url=world['infra']['db'], redis_url=world['infra']['redis'], jwt_secret=SECRET, **over)
        tc = TestClient(create_app(cfg), raise_server_exceptions=False)
        made.append(tc)
        return tc
    yield make
    for t in made:
        t.app.state.engine.dispose()


def login(tc, name, pw=USER_PW):
    return tc.post('/v1/auth/login', json={'email': f'{name}@example.com', 'password': pw})


def bearer(tc, name):
    r = login(tc, name)
    assert r.status_code == 200, r.text
    return {'Authorization': 'Bearer ' + r.json()['access_token']}
