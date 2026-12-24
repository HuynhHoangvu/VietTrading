"""Quyền của 10 vai trò mới trong web (roles.generated.ts) phải khớp migration. Lệch thì chạy: python scripts/gen_web_roles.py."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))
import gen_web_roles  # noqa: E402


def test_generated_web_roles_match_migrations():
    assert gen_web_roles.OUT.read_text(encoding='utf8').replace('\r\n', '\n') == gen_web_roles.render()
