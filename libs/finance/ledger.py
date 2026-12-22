"""So cai but toan kep (khop ledger_accounts / ledger_transactions / ledger_entries).

Quy uoc dau: amount > 0 = ghi co tai khoan, amount < 0 = ghi no.
Bat bien: voi moi giao dich, SUM(amount) theo tung tien te = 0; khong but toan bang 0.
So du(tai khoan, tien te) = SUM(amount) cac but toan cua tai khoan do (khong luu cot so du).
Mau giao dich (account_id la so nguyen cua ledger_accounts):
  deposit:   client_cash +A,  platform_clearing -A
  withdrawal: client_cash -A, platform_clearing +A
  pnl_settle (P co dau): client_cash +P, platform_pnl -P  (P=0 -> loi, khong co gi de ghi)
  fee:       client_cash -F,  platform_fees +F
  commission_payout: platform_fees -sum(ci), ib_wallet_i +ci (bo qua ci = 0)
"""
from dataclasses import dataclass
from decimal import Decimal
from typing import Iterable, Sequence

from .money import D, round_money

KINDS = ("deposit", "withdrawal", "pnl_settle", "fee", "commission_payout", "adjustment")


class LedgerError(ValueError):
    pass


@dataclass(frozen=True)
class PostingEntry:
    account_id: int
    amount: Decimal
    currency: str = "USD"

    def __post_init__(self):
        if isinstance(self.account_id, bool) or not isinstance(self.account_id, int):
            raise TypeError("account_id phai la int")
        amt = D(self.amount)
        if amt != round_money(amt):
            raise LedgerError("amount vuot 8 chu so thap phan")
        if amt == 0:
            raise LedgerError("but toan bang 0 bi tu choi")
        object.__setattr__(self, "amount", amt)


@dataclass(frozen=True)
class LedgerTransaction:
    kind: str
    idempotency_key: str
    entries: tuple


def sums_by_currency(entries: Iterable[PostingEntry]) -> dict:
    """SUM(amount) theo tien te."""
    out: dict = {}
    for e in entries:
        out[e.currency] = out.get(e.currency, Decimal(0)) + e.amount
    return out


def make_transaction(kind: str, idempotency_key: str, entries: Sequence[PostingEntry]) -> LedgerTransaction:
    """Dung giao dich; yeu cau >= 2 but toan, kind hop le, key khong rong, SUM(amount)=0 moi tien te."""
    if kind not in KINDS:
        raise LedgerError(f"kind khong hop le: {kind}")
    if not idempotency_key or len(idempotency_key) > 100:
        raise LedgerError("idempotency_key rong hoac qua 100 ky tu")
    entries = tuple(entries)
    if len(entries) < 2:
        raise LedgerError("can it nhat 2 but toan")
    for e in entries:
        if not isinstance(e, PostingEntry):
            raise TypeError("entries phai la PostingEntry")
    bad = {c: s for c, s in sums_by_currency(entries).items() if s != 0}
    if bad:
        raise LedgerError(f"giao dich lech: {bad}")
    return LedgerTransaction(kind, idempotency_key, entries)


def balance(entries: Iterable[PostingEntry], account_id: int, currency: str = "USD") -> Decimal:
    """balance = SUM(amount) cua account_id trong currency."""
    return sum((e.amount for e in entries if e.account_id == account_id and e.currency == currency), Decimal(0))


def _pos(amount, what="so tien") -> Decimal:
    a = D(amount)
    if a <= 0:
        raise LedgerError(f"{what} phai > 0")
    return a


def deposit(key: str, client_cash: int, clearing: int, amount, currency="USD") -> LedgerTransaction:
    """client_cash +A, platform_clearing -A (A > 0)."""
    a = _pos(amount)
    return make_transaction("deposit", key, [PostingEntry(client_cash, a, currency), PostingEntry(clearing, -a, currency)])


def withdrawal(key: str, client_cash: int, clearing: int, amount, currency="USD") -> LedgerTransaction:
    """client_cash -A, platform_clearing +A (A > 0)."""
    a = _pos(amount)
    return make_transaction("withdrawal", key, [PostingEntry(client_cash, -a, currency), PostingEntry(clearing, a, currency)])


def pnl_settle(key: str, client_cash: int, platform_pnl: int, pnl, currency="USD") -> LedgerTransaction:
    """Ket toan lai lo P (co dau): client_cash +P, platform_pnl -P. P = 0 -> LedgerError."""
    p = D(pnl)
    return make_transaction("pnl_settle", key, [PostingEntry(client_cash, p, currency), PostingEntry(platform_pnl, -p, currency)])


def fee(key: str, client_cash: int, platform_fees: int, amount, currency="USD") -> LedgerTransaction:
    """Thu phi F > 0: client_cash -F, platform_fees +F."""
    a = _pos(amount)
    return make_transaction("fee", key, [PostingEntry(client_cash, -a, currency), PostingEntry(platform_fees, a, currency)])


def commission_payout(key: str, platform_fees: int, payouts: Sequence[tuple], currency="USD") -> LedgerTransaction:
    """Tra hoa hong: payouts = [(ib_wallet_id, ci)]; platform_fees -sum(ci), moi vi +ci. ci = 0 bi bo qua; ci < 0 loi."""
    items = []
    for w, c in payouts:
        c = D(c)
        if c < 0:
            raise LedgerError("hoa hong am")
        if c > 0:
            items.append((w, c))
    if not items:
        raise LedgerError("khong co hoa hong > 0 de tra")
    total = sum((c for _, c in items), Decimal(0))
    es = [PostingEntry(platform_fees, -total, currency)] + [PostingEntry(w, c, currency) for w, c in items]
    return make_transaction("commission_payout", key, es)


def would_overdraw(existing: Iterable[PostingEntry], tx: LedgerTransaction, guarded_accounts: Iterable[int]) -> list:
    """Tra ve danh sach (account_id, currency) trong guarded_accounts se co so du < 0 sau khi them tx.
    Dung cho client_cash / ib_wallet ('khong cho so du am'); tai khoan nen tang duoc phep am nen khong dua vao guarded."""
    existing = list(existing)
    guarded = set(guarded_accounts)
    out = []
    for e in tx.entries:
        if e.account_id in guarded and (e.account_id, e.currency) not in out:
            if balance(existing, e.account_id, e.currency) + balance(tx.entries, e.account_id, e.currency) < 0:
                out.append((e.account_id, e.currency))
    return out
