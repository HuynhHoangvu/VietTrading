"""Đối soát nạp tiền: python scripts/reconcile_payments.py [--expire]. Cần DATABASE_URL. Thoát mã 1 nếu có lệch.
--expire: chuyển đơn 'created' quá hạn sang 'expired' trước khi đối soát (không đụng sổ cái)."""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import create_engine  # noqa: E402

from services.api.payments.reconcile import reconcile, render  # noqa: E402


def main() -> int:
    findings = reconcile(create_engine(os.environ['DATABASE_URL']), expire_stale='--expire' in sys.argv)
    print(render(findings))
    return 1 if findings else 0


if __name__ == '__main__':
    raise SystemExit(main())
