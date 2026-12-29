"""Bộ chạy migration SQL thuần cho MySQL. Chạy: python -m db.migrate (cấu hình qua biến môi trường DB_*).

Baseline = contracts/schema.sql (version 0000_baseline), sau đó db/migrations/NNNN_*.sql theo thứ tự tên.
Mỗi file đã áp dụng được ghi vào schema_migrations(version, checksum, applied_at); chạy lại không áp dụng lại,
checksum đổi thì báo lỗi. Lưu ý: DDL của MySQL tự commit, nên file lỗi giữa chừng có thể để lại nửa chừng (xử lý tay).
"""
from __future__ import annotations

import hashlib
import os
import sys
from pathlib import Path

import pymysql

ROOT = Path(__file__).resolve().parent.parent
BASELINE_FILE = ROOT / 'contracts' / 'schema.sql'
MIGRATIONS_DIR = Path(__file__).resolve().parent / 'migrations'
BASELINE_VERSION = '0000_baseline'


class MigrationError(RuntimeError):
    pass


def connect(**kw):
    """Kết nối MySQL, phiên UTC, autocommit. Tham số mặc định lấy từ DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME."""
    cfg = dict(host=os.environ.get('DB_HOST', '127.0.0.1'), port=int(os.environ.get('DB_PORT', '3306')),
               user=os.environ.get('DB_USER', 'root'), password=os.environ.get('DB_PASSWORD', ''),
               database=os.environ.get('DB_NAME') or None)
    cfg.update(kw)
    return pymysql.connect(charset='utf8mb4', autocommit=True, init_command="SET time_zone='+00:00'", **cfg)


def checksum(text: str) -> str:
    return hashlib.sha256(text.replace('\r\n', '\n').encode('utf-8')).hexdigest()


def split_sql(text: str) -> list[str]:
    """Tách câu lệnh, hiểu DELIMITER, chuỗi '..' "..", `..`, chú thích -- và /* */. Bỏ chú thích."""
    out: list[str] = []
    buf: list[str] = []
    delim = ';'
    i, n = 0, len(text)
    at_line_start = True

    def flush():
        s = ''.join(buf).strip()
        buf.clear()
        if s:
            out.append(s)

    while i < n:
        c = text[i]
        if at_line_start and text[i:i + 9].upper() == 'DELIMITER' and (i + 9 < n and text[i + 9] in ' \t'):
            j = text.find('\n', i)
            j = n if j < 0 else j
            flush()
            delim = text[i + 9:j].strip()
            i = j + 1
            at_line_start = True
            continue
        if c == '-' and text[i:i + 2] == '--' and (i + 2 >= n or text[i + 2] in ' \t\r\n'):
            j = text.find('\n', i)
            i = n if j < 0 else j  # giữ '\n'
            continue
        if c == '#':
            j = text.find('\n', i)
            i = n if j < 0 else j
            continue
        if c == '/' and text[i:i + 2] == '/*':
            j = text.find('*/', i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in '\'"`':
            j = i + 1
            while j < n:
                if text[j] == '\\' and c != '`':
                    j += 2
                    continue
                if text[j] == c:
                    if text[j + 1:j + 2] == c:  # nháy đôi
                        j += 2
                        continue
                    break
                j += 1
            buf.append(text[i:j + 1])
            i = j + 1
            at_line_start = False
            continue
        if text.startswith(delim, i):
            flush()
            i += len(delim)
            at_line_start = False
            continue
        buf.append(c)
        at_line_start = c == '\n' or (at_line_start and c in ' \t\r')
        i += 1
    flush()
    return out


def _files(migrations_dir: Path, baseline: Path) -> list[tuple[str, str]]:
    files = [(BASELINE_VERSION, baseline.read_text(encoding='utf-8'))]
    for p in sorted(Path(migrations_dir).glob('[0-9][0-9][0-9][0-9]_*.sql')):
        files.append((p.stem, p.read_text(encoding='utf-8')))
    return files


def migrate(conn, migrations_dir: Path = MIGRATIONS_DIR, baseline: Path = BASELINE_FILE) -> list[str]:
    """Áp dụng các file chưa chạy, trả về danh sách version vừa áp dụng."""
    with conn.cursor() as cur:
        cur.execute("CREATE TABLE IF NOT EXISTS schema_migrations ("
                    "version VARCHAR(128) NOT NULL PRIMARY KEY, checksum CHAR(64) NOT NULL, "
                    "applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4")
        cur.execute('SELECT version, checksum FROM schema_migrations')
        done = dict(cur.fetchall())
        applied = []
        files = _files(migrations_dir, baseline)
        for version, text in files:  # kiểm checksum cả file cũ trước khi chạy bất cứ gì mới
            if version in done and done[version] != checksum(text):
                raise MigrationError(f'{version}: checksum đã đổi (đã áp dụng {done[version][:12]}, hiện {checksum(text)[:12]})')
        for version, text in files:
            if version in done:
                continue
            for stmt in split_sql(text):
                cur.execute(stmt)
            cur.execute('INSERT INTO schema_migrations (version, checksum) VALUES (%s, %s)', (version, checksum(text)))
            applied.append(version)
    return applied


if __name__ == '__main__':
    c = connect()
    with c.cursor() as cur:  # nhiều bản API khởi động cùng lúc: mỗi lần một bản được migrate, khoá tự nhả khi kết nối đóng
        cur.execute("SELECT GET_LOCK('db_migrate', 300)")
        if cur.fetchone()[0] != 1:
            sys.exit('không lấy được khoá migrate sau 300 giây')
    print('applied:', migrate(c) or 'không có gì mới')
    sys.exit(0)
