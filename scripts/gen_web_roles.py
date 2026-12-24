"""Sinh web-v2/src/lib/permissions/roles.generated.ts từ db/migrations (role_permissions của 10 vai trò mới) để web và DB không lệch nhau.
Chạy: python scripts/gen_web_roles.py (ghi file) hoặc import render() để so sánh (tests/test_web_roles_in_sync.py)."""
import glob
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NEW_ROLES = ['super_admin', 'branch_manager', 'sales_manager', 'team_leader', 'sales', 'master_ib', 'finance', 'compliance', 'customer_support', 'auditor']
OUT = ROOT / 'web-v2/src/lib/permissions/roles.generated.ts'


def web_caps() -> list[str]:
    s = (ROOT / 'web-v2/src/lib/permissions/index.ts').read_text(encoding='utf8')
    body = re.search(r'export const MATRIX = \{(.*?)\} as const', s, re.S).group(1)
    return re.findall(r'^\s*"([a-z_.]+)":', body, re.M)


def render() -> str:
    caps = set(web_caps())
    rp: dict[str, dict[str, tuple[str, bool]]] = {}
    for f in sorted(glob.glob(str(ROOT / 'db/migrations/00*.sql'))):
        t = Path(f).read_text(encoding='utf8')
        for r, p, sc, b in re.findall(r"\('([a-z_]+)',\s*'([a-z_.]+)',\s*'([a-z_]+)',\s*([01])\)", t):
            rp.setdefault(r, {})[p] = (sc, b == '1')
    lines = ['// Sinh bởi scripts/gen_web_roles.py từ db/migrations (role_permissions). KHÔNG sửa tay, chạy lại script khi đổi quyền.',
             '// Giá trị: [phạm vi, chỉ duyệt dưới ngưỡng bốn mắt].', 'export const NEW_ROLE_CAPS = {']
    for r in NEW_ROLES:
        items = [f'"{p}": ["{sc}", {"true" if bt else "false"}]' for p, (sc, bt) in sorted(rp.get(r, {}).items()) if p in caps]
        lines.append(f'  {r}: {{ ' + ', '.join(items) + ' },')
    lines += ['} as const satisfies Record<string, Record<string, readonly [string, boolean]>>;', '']
    return '\n'.join(lines)


if __name__ == '__main__':
    OUT.write_text(render(), encoding='utf8', newline='\n')
    print('wrote', OUT)
