"""Tien an toan: chi Decimal, 8 chu so thap phan (khop DECIMAL(20,8)), ROUND_HALF_EVEN.

Quy tac chung:
- Gia (DECIMAL(24,10)) va khoi luong (DECIMAL(20,8)) dung nguyen Decimal, KHONG lam tron giua chung.
- Chi lam tron MOT LAN o ket qua tien cuoi cung: round_money(x) = x.quantize(1e-8, HALF_EVEN).
- Phep nhan/chia dung ngu canh CTX (prec=80) de khong mat so truoc khi lam tron.
- float (va bool) bi tu choi: TypeError.
"""
from decimal import Context, Decimal, ROUND_HALF_EVEN, InvalidOperation

MONEY_EXP = Decimal("0.00000001")
MAX_MONEY = Decimal("999999999999.99999999")  # DECIMAL(20,8): 12 chu so nguyen
CTX = Context(prec=80, rounding=ROUND_HALF_EVEN)


def D(x) -> Decimal:
    """Chuyen int/str/Decimal sang Decimal. float, bool, None -> TypeError. Chuoi sai -> ValueError."""
    if isinstance(x, bool) or isinstance(x, float) or x is None:
        raise TypeError(f"khong chap nhan {type(x).__name__} cho tien/gia/khoi luong")
    if isinstance(x, Decimal):
        d = x
    elif isinstance(x, (int, str)):
        try:
            d = Decimal(x)
        except InvalidOperation:
            raise ValueError(f"so khong hop le: {x!r}") from None
    else:
        raise TypeError(f"khong chap nhan {type(x).__name__}")
    if not d.is_finite():
        raise ValueError("so phai huu han")
    return d


def round_money(x) -> Decimal:
    """round_money(x) = x lam tron 8 chu so thap phan, HALF_EVEN. Vuot DECIMAL(20,8) -> OverflowError."""
    r = D(x).quantize(MONEY_EXP, rounding=ROUND_HALF_EVEN, context=CTX)
    if abs(r) > MAX_MONEY:
        raise OverflowError("vuot DECIMAL(20,8)")
    return r


def mul(*xs) -> Decimal:
    """Tich chinh xac (khong lam tron) cac thua so Decimal."""
    r = Decimal(1)
    for x in xs:
        r = CTX.multiply(r, D(x))
    return r


def add(*xs) -> Decimal:
    """Tong chinh xac roi lam tron tien: round_money(sum(xs))."""
    r = Decimal(0)
    for x in xs:
        r = CTX.add(r, D(x))
    return round_money(r)


def money_mul(*xs) -> Decimal:
    """round_money(tich cac thua so)."""
    return round_money(mul(*xs))


def div(a, b) -> Decimal:
    """Thuong chinh xac (prec 80), khong lam tron; b = 0 -> ZeroDivisionError."""
    b = D(b)
    if b == 0:
        raise ZeroDivisionError("chia cho 0")
    return CTX.divide(D(a), b)
