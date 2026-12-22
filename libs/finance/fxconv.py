"""Quy đổi sang USD cho cặp ngoại hối (và mọi hợp đồng có tiền định giá không phải USD).

Engine hiện tại (libs/finance/pnl.py, margin.py) coi lãi lỗ và ký quỹ đã là USD: đúng với EURUSD, GBPUSD, AUDUSD, NZDUSD (tiền định giá là USD),
SAI với USDJPY, USDCAD, USDCHF (lãi lỗ ra JPY, CAD, CHF) và cặp chéo EURJPY, GBPJPY, EURGBP. Hai hàm dưới đây là phép quy đổi đúng, CHƯA nối vào service
(xem docs/reports/fx.md mục 4 cho 5 chỗ cần nối). Quy ước: rate_of('EURUSD') trả giá giữa (bid+ask)/2 của cặp hoặc None nếu không có giá mới.

  usd_per(ccy)        = số USD đổi được từ 1 ccy:  USD = 1;  XXXUSD có giá -> giá đó;  USDXXX có giá -> 1 / giá
  pnl_usd             = gross_pnl (tính bằng tiền định giá, theo công thức hiện có) * usd_per(quote)       [giá tại lúc tính lãi lỗ]
  initial_margin_usd  = qty * contract_size * margin_rate * usd_per(base)                                  [giá tại lúc mở lệnh]
"""
from decimal import Decimal
from typing import Callable, Optional

from .money import CTX, D, round_money, mul

RateOf = Callable[[str], Optional[Decimal]]


def usd_per(ccy: str, rate_of: RateOf) -> Decimal:
    if ccy == "USD":
        return Decimal(1)
    direct = rate_of(f"{ccy}USD")
    if direct is not None:
        return D(direct)
    inverse = rate_of(f"USD{ccy}")
    if inverse is not None and D(inverse) > 0:
        return CTX.divide(Decimal(1), D(inverse))
    raise LookupError(f"không có giá {ccy}USD hoặc USD{ccy} để quy đổi sang USD")


def pnl_usd(gross_in_quote, quote_ccy: str, rate_of: RateOf) -> Decimal:
    return round_money(mul(gross_in_quote, usd_per(quote_ccy, rate_of)))


def initial_margin_usd(qty, contract_size, margin_rate, base_ccy: str, rate_of: RateOf) -> Decimal:
    for n, v in (("qty", qty), ("contract_size", contract_size)):
        if D(v) <= 0:
            raise ValueError(f"{n} phai > 0")
    r = D(margin_rate)
    if not (0 < r <= 1):
        raise ValueError("margin_rate phai trong (0, 1]")
    return round_money(mul(qty, contract_size, r, usd_per(base_ccy, rate_of)))
