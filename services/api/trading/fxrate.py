"""Hệ số quy đổi tiền định giá sang USD cho P&L và ký quỹ (cặp JPY, CAD, CHF, GBP...). None nếu thiếu giá quy đổi mới."""
from decimal import Decimal
from typing import Optional

from libs.finance.fxconv import usd_per
from libs.finance.money import D

from .prices import DEFAULT_MAX_AGE_MS, is_fresh

USD_LIKE = frozenset({'USD', 'USDT', 'USDC'})


def usd_factor(provider, ccy: str, now: int) -> Optional[Decimal]:
    if ccy in USD_LIKE:
        return Decimal(1)

    def rate_of(sym: str):
        q = provider.get_quote(sym) if provider is not None else None
        return (D(q.bid) + D(q.ask)) / 2 if is_fresh(q, now, DEFAULT_MAX_AGE_MS) else None
    try:
        return usd_per(ccy, rate_of)
    except LookupError:
        return None
