"""Mức quy định chỉnh được trong DB (platform_settings), mặc định an toàn khi thiếu hàng."""
from decimal import Decimal

from sqlalchemy import text

from libs.finance.money import D

DEFAULTS = {'ib_max_rebate_per_lot': '6', 'four_eyes_usd': '10000'}


def get_decimal(db, key: str) -> Decimal:
    v = db.execute(text('SELECT value FROM platform_settings WHERE `key` = :k'), {'k': key}).scalar()
    return D(v if v is not None else DEFAULTS[key])
