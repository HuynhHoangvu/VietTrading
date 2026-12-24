"""Hỗ trợ test: chạy MySQL 8.4 thật trong Docker (tên container duy nhất, luôn dọn) và cấp database mới cho mỗi test."""
from __future__ import annotations

import contextlib
import itertools
import shutil
import subprocess
import time
import uuid

import pymysql

PW = 'testpw'
_n = itertools.count()


def docker_ok() -> bool:
    return bool(shutil.which('docker')) and subprocess.run(['docker', 'info'], capture_output=True).returncode == 0


@contextlib.contextmanager
def mysql_server():
    name = 'collector-test-' + uuid.uuid4().hex[:8]
    subprocess.run(['docker', 'run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::3306', '-e', f'MYSQL_ROOT_PASSWORD={PW}',
                    '--tmpfs', '/var/lib/mysql', 'mysql:8.4', '--skip-log-bin', '--innodb-flush-log-at-trx-commit=0',
                    '--innodb-doublewrite=OFF', '--performance-schema=OFF'], check=True, capture_output=True)
    try:
        port = int(subprocess.run(['docker', 'port', name, '3306/tcp'], capture_output=True, text=True, check=True)
                   .stdout.split()[0].rsplit(':', 1)[1])

        def ping() -> bool:
            try:
                pymysql.connect(host='127.0.0.1', port=port, user='root', password=PW, connect_timeout=3).close()
                return True
            except Exception:
                return False
        for _ in range(90):  # lần khởi động đầu MySQL tự khởi động lại một lần
            if ping():
                time.sleep(4)
                if ping():
                    break
            time.sleep(2)
        else:
            raise RuntimeError('MySQL không khởi động được')
        yield {'host': '127.0.0.1', 'port': port, 'user': 'root', 'password': PW}
    finally:
        subprocess.run(['docker', 'rm', '-f', name], capture_output=True)


def fresh_db(server: dict, migrate_baseline: bool = True):
    """Tạo database trống và trả về kết nối (đã migrate baseline nếu muốn)."""
    from db.migrate import connect, migrate
    name = f't{next(_n)}_{uuid.uuid4().hex[:6]}'
    root = connect(**server)
    with root.cursor() as cur:
        cur.execute(f'CREATE DATABASE {name} CHARACTER SET utf8mb4')
    root.close()
    conn = connect(database=name, **server)
    if migrate_baseline:
        migrate(conn)
    return conn
