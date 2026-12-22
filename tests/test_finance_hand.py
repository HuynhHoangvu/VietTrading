"""Vi du tinh tay (phep tinh ghi trong test) va truong hop bien. Xem libs/finance/WORKED_EXAMPLES.md."""
from decimal import Decimal as Dc

import pytest

from libs.finance import commission as cm, funding as fd, ledger as lg, margin as mg, money as mn, pnl as pl

CASH, CLR, PNL, FEES, W1, W2, W3 = 1, 2, 3, 4, 11, 12, 13


# ---- money ----
def test_money_rejects_float():
    for bad in (1.5, True, None):
        with pytest.raises(TypeError):
            mn.D(bad)
    with pytest.raises(ValueError):
        mn.D("abc")
    with pytest.raises(ValueError):
        mn.D("NaN")


def test_round_half_even():
    assert mn.round_money(Dc("0.000000005")) == Dc("0")          # 0.5e-8 -> chan 0
    assert mn.round_money(Dc("0.000000015")) == Dc("0.00000002")  # 1.5e-8 -> chan 2
    assert mn.round_money(Dc("0.000000025")) == Dc("0.00000002")  # 2.5e-8 -> chan 2
    assert str(mn.round_money(1)) == "1.00000000"
    with pytest.raises(OverflowError):
        mn.round_money(Dc("1e12"))


# ---- margin ----
def test_initial_margin_gold():
    # 0.5 lot * 100 oz * 2000 * 0.05 = 5000
    assert mg.initial_margin(Dc("0.5"), 100, Dc("2000"), Dc("0.05")) == Dc("5000")


def test_initial_margin_many_decimals():
    # 0.01*100*1234.5678901234*0.05 = 61.72839450617 -> 61.72839451
    assert mg.initial_margin(Dc("0.01"), 100, Dc("1234.5678901234"), Dc("0.05")) == Dc("61.72839451")


def test_initial_margin_min_qty_tiny_and_extremes():
    assert mg.initial_margin(Dc("0.01"), 1, 1, Dc("0.000001")) == Dc("0.00000001")  # 1e-2*1e-6
    # qty toi da 100, don bay 200x (rate 0.005): 100*100*2000*0.005 = 100000
    assert mg.initial_margin(100, 100, 2000, Dc("0.005")) == Dc("100000")
    # don bay 1x (rate 1): 1*100*2000 = 200000
    assert mg.initial_margin(1, 100, 2000, 1) == Dc("200000")
    with pytest.raises(ValueError):
        mg.initial_margin(0, 100, 2000, Dc("0.05"))
    with pytest.raises(ValueError):
        mg.initial_margin(1, 100, 2000, Dc("1.5"))


def test_levels_and_status_boundaries():
    mu, mc, so = Dc("5000"), Dc("100"), Dc("50")
    assert mg.margin_level(Dc("5000"), mu) == Dc("100")
    assert mg.margin_status(Dc("5000"), mu, mc, so) == "margin_call"            # level = 100 (bien) -> call
    assert mg.margin_status(Dc("5000.00000001"), mu, mc, so) == "ok"
    assert mg.margin_status(Dc("3000"), mu, mc, so) == "margin_call"            # 60%
    assert mg.margin_status(Dc("2500"), mu, mc, so) == "stop_out"               # 50% (bien) -> stop_out
    assert mg.margin_status(Dc("2500.00000001"), mu, mc, so) == "margin_call"


def test_margin_used_zero_and_negative_equity():
    assert mg.margin_level(10000, 0) is None
    assert mg.margin_status(-5, 0, 100, 50) == "ok"
    eq = mg.equity(1000, -1500)                   # -500
    assert eq == Dc("-500")
    assert mg.margin_level(eq, 2000) == Dc("-25")  # -500/2000*100
    assert mg.margin_status(eq, 2000, 100, 50) == "stop_out"


def test_free_margin_and_can_open():
    eq = mg.equity(10000, -2000)                  # 8000
    assert mg.free_margin(eq, 5000) == Dc("3000")
    assert mg.can_open(eq, 5000, Dc("2998.5"), Dc("1.5")) is True   # 2998.5+1.5 = 3000
    assert mg.can_open(eq, 5000, Dc("2998.5"), Dc("1.50000001")) is False
    assert mg.can_open(eq, 5000, Dc("3000.00000001")) is False


def test_stop_out_victims_worst_loss_first():
    # balance 10000; A m5000 p-6000, B m3000 p-2000, C m2000 p+500
    # equity = 10000-6000-2000+500 = 2500 ; mu=10000 ; level 25% -> stop_out
    # dong A: mu 5000 -> 50% -> van stop_out ; dong B: mu 2000 -> 125% -> ok
    ps = [mg.OpenPosition(3, Dc("2000"), Dc("500")), mg.OpenPosition(2, Dc("3000"), Dc("-2000")),
          mg.OpenPosition(1, Dc("5000"), Dc("-6000"))]
    assert mg.stop_out_victims(Dc("10000"), ps, 100, 50) == [1, 2]


def test_stop_out_victims_none_and_tiebreak():
    assert mg.stop_out_victims(Dc("10000"), [mg.OpenPosition(1, Dc("5000"), Dc("0"))], 100, 50) == []
    # hoa lo: margin lon hon truoc, roi id nho truoc
    ps = [mg.OpenPosition(7, Dc("100"), Dc("-50")), mg.OpenPosition(5, Dc("100"), Dc("-50")), mg.OpenPosition(9, Dc("300"), Dc("-50"))]
    # balance 0: equity -150, mu 500 -> am; dong 9 (m300) -> mu200 -> -75% van so; dong 5 -> mu100 -> van; dong 7 -> mu0 -> ok
    assert mg.stop_out_victims(Dc("0"), ps, 100, 50) == [9, 5, 7]


# ---- pnl ----
def test_pnl_buy_sell():
    # buy 0.5 @2000 -> 2010: +10*0.5*100 = +500 ; -> 1990: -500
    assert pl.gross_pnl("buy", 2000, 2010, Dc("0.5"), 100) == Dc("500")
    assert pl.gross_pnl("buy", 2000, 1990, Dc("0.5"), 100) == Dc("-500")
    # sell 0.5 @2000 -> 1990: +500 ; -> 2010: -500
    assert pl.gross_pnl("sell", 2000, 1990, Dc("0.5"), 100) == Dc("500")
    assert pl.gross_pnl("sell", 2000, 2010, Dc("0.5"), 100) == Dc("-500")


def test_pnl_fee_net_precision():
    assert pl.fee(Dc("0.5"), 3) == Dc("1.5")
    assert pl.fee(Dc("0.5"), 3, 2) == Dc("3")
    assert pl.net_pnl(Dc("500"), pl.fee(Dc("0.5"), 3), pl.fee(Dc("0.5"), 3)) == Dc("497")
    # 0.01 lot, entry 1234.5678901234 exit 1234.5679901234: 0.0001*0.01*100 = 0.0001
    assert pl.gross_pnl("buy", Dc("1234.5678901234"), Dc("1234.5679901234"), Dc("0.01"), 100) == Dc("0.0001")


def test_sl_tp():
    pl.validate_sl_tp("buy", 2000, sl=1990, tp=2020)
    pl.validate_sl_tp("sell", 2000, sl=2010, tp=1980)
    for side, sl, tp in (("buy", 2000, None), ("buy", 2010, None), ("buy", None, 2000), ("sell", 1990, None), ("sell", None, 2000)):
        with pytest.raises(ValueError):
            pl.validate_sl_tp(side, 2000, sl, tp)
    assert pl.triggered("buy", 1990, 1990, 2020) == "sl"
    assert pl.triggered("buy", 2020, 1990, 2020) == "tp"
    assert pl.triggered("buy", 2000, 1990, 2020) is None
    assert pl.triggered("sell", 2010, 2010, 1980) == "sl"
    assert pl.triggered("sell", 1980, 2010, 1980) == "tp"
    assert pl.triggered("sell", 2000, 2010, 1980) is None


# ---- ledger ----
def test_ledger_templates_balanced_and_values():
    d = lg.deposit("k1", CASH, CLR, Dc("10000"))
    assert [(e.account_id, e.amount) for e in d.entries] == [(CASH, Dc("10000")), (CLR, Dc("-10000"))]
    w = lg.withdrawal("k2", CASH, CLR, Dc("2500.5"))
    s1 = lg.pnl_settle("k3", CASH, PNL, Dc("497"))
    s2 = lg.pnl_settle("k4", CASH, PNL, Dc("-100"))
    f = lg.fee("k5", CASH, FEES, Dc("3"))
    p = lg.commission_payout("k6", FEES, [(W1, Dc("7.5")), (W2, Dc("5")), (W3, 0)])
    allent = [e for t in (d, w, s1, s2, f, p) for e in t.entries]
    assert lg.balance(allent, CASH) == Dc("10000") - Dc("2500.5") + 497 - 100 - 3  # 7893.5
    assert lg.balance(allent, CASH) == Dc("7893.5")
    assert lg.balance(allent, FEES) == Dc("3") - Dc("12.5")
    assert len(p.entries) == 3                                                       # W3 = 0 bo qua
    assert sum(lg.sums_by_currency(allent).values()) == 0


def test_ledger_rejections():
    with pytest.raises(lg.LedgerError):
        lg.PostingEntry(1, Dc("0"))
    with pytest.raises(lg.LedgerError):
        lg.PostingEntry(1, Dc("0.000000001"))
    with pytest.raises(TypeError):
        lg.PostingEntry(1, 1.5)
    with pytest.raises(lg.LedgerError):
        lg.make_transaction("deposit", "k", [lg.PostingEntry(1, Dc("5")), lg.PostingEntry(2, Dc("-4.99999999"))])
    with pytest.raises(lg.LedgerError):  # can bang tung tien te rieng
        lg.make_transaction("deposit", "k", [lg.PostingEntry(1, Dc("5"), "USD"), lg.PostingEntry(2, Dc("-5"), "EUR")])
    with pytest.raises(lg.LedgerError):
        lg.make_transaction("deposit", "k", [lg.PostingEntry(1, Dc("5"))])
    with pytest.raises(lg.LedgerError):
        lg.make_transaction("bogus", "k", [lg.PostingEntry(1, Dc("5")), lg.PostingEntry(2, Dc("-5"))])
    with pytest.raises(lg.LedgerError):
        lg.pnl_settle("k", 1, 2, 0)
    with pytest.raises(lg.LedgerError):
        lg.deposit("k", 1, 2, Dc("-1"))
    with pytest.raises(lg.LedgerError):
        lg.make_transaction("deposit", "", [lg.PostingEntry(1, Dc("5")), lg.PostingEntry(2, Dc("-5"))])


def test_would_overdraw():
    base = list(lg.deposit("a", CASH, CLR, Dc("100")).entries)
    ok = lg.withdrawal("b", CASH, CLR, Dc("100"))
    bad = lg.withdrawal("c", CASH, CLR, Dc("100.00000001"))
    assert lg.would_overdraw(base, ok, [CASH]) == []
    assert lg.would_overdraw(base, bad, [CASH]) == [(CASH, "USD")]
    assert lg.would_overdraw(base, bad, []) == []   # clearing am la binh thuong


# ---- commission ----
def tree3():
    return {1: cm.IbNode(1, None, Dc("8")), 2: cm.IbNode(2, 1, Dc("5")), 3: cm.IbNode(3, 2, Dc("3"))}


def test_commission_3_tiers():
    # lots 2.5: la 3*2.5=7.5 ; giua (5-3)*2.5=5 ; goc (8-5)*2.5=7.5 ; tong 20 = 8*2.5
    r = cm.compute_commissions(tree3(), 3, Dc("2.5"))
    assert [(x.ib_user_id, x.rate, x.amount) for x in r] == [(3, Dc("3"), Dc("7.5")), (2, Dc("2"), Dc("5")), (1, Dc("3"), Dc("7.5"))]
    assert sum(x.amount for x in r) == cm.max_payout(tree3(), 3, Dc("2.5")) == Dc("20")
    # giao dich cua khach thuoc IB giua: giua 5*2.5=12.5, goc 3*2.5=7.5
    r2 = cm.compute_commissions(tree3(), 2, Dc("2.5"))
    assert [(x.ib_user_id, x.amount) for x in r2] == [(2, Dc("12.5")), (1, Dc("7.5"))]
    # IB goc truc tiep: 8*2.5 = 20
    assert [(x.ib_user_id, x.amount) for x in cm.compute_commissions(tree3(), 1, Dc("2.5"))] == [(1, Dc("20"))]


def test_commission_rounding_total_exact():
    t = {1: cm.IbNode(1, None, Dc("0.5")), 2: cm.IbNode(2, 1, Dc("0.33333333"))}
    # lots 0.03: cum la = 0.0099999999 -> 0.01 ; cum goc 0.015 ; goc nhan 0.005 ; tong 0.015
    r = cm.compute_commissions(t, 2, Dc("0.03"))
    assert [x.amount for x in r] == [Dc("0.01"), Dc("0.005")]
    assert sum(x.amount for x in r) == cm.max_payout(t, 2, Dc("0.03"))


def test_commission_equal_rebate_gives_zero_and_deterministic():
    t = {1: cm.IbNode(1, None, Dc("4")), 2: cm.IbNode(2, 1, Dc("4"))}
    r = cm.compute_commissions(t, 2, 1)
    assert [x.amount for x in r] == [Dc("4"), Dc("0")]
    assert r == cm.compute_commissions(t, 2, 1)


def test_tree_invariants():
    with pytest.raises(cm.TreeError):  # con > cha
        cm.validate_tree({1: cm.IbNode(1, None, Dc("3")), 2: cm.IbNode(2, 1, Dc("4"))})
    with pytest.raises(cm.TreeError):  # chu trinh 1<-2<-1
        cm.validate_tree({1: cm.IbNode(1, 2, Dc("3")), 2: cm.IbNode(2, 1, Dc("3"))})
    with pytest.raises(cm.TreeError):  # tu cha
        cm.validate_tree({1: cm.IbNode(1, 1, Dc("3"))})
    with pytest.raises(cm.TreeError):  # cha khong ton tai
        cm.validate_tree({2: cm.IbNode(2, 9, Dc("3"))})
    with pytest.raises(cm.TreeError):
        cm.validate_tree({1: cm.IbNode(1, None, Dc("-1"))})
    with pytest.raises(cm.TreeError):
        cm.compute_commissions(tree3(), 99, 1)
    with pytest.raises(ValueError):
        cm.compute_commissions(tree3(), 3, 0)


# ---- funding ----
def test_funding_table_and_roles():
    assert fd.transition("pending", "approved", "manager", 9, 5) == "approved"
    assert fd.transition("approved", "completed", "admin", 9, 5) == "completed"
    assert fd.transition("pending", "cancelled", "client", 5, 5) == "cancelled"
    assert fd.transition("pending", "rejected", "admin", 9, 5) == "rejected"
    for cur, tgt in (("pending", "completed"), ("approved", "rejected"), ("approved", "pending"),
                     ("completed", "cancelled"), ("rejected", "approved"), ("cancelled", "pending"), ("pending", "pending")):
        with pytest.raises(fd.FundingError):
            fd.transition(cur, tgt, "admin", 9, 5)
    with pytest.raises(fd.FundingError):   # client khong duyet
        fd.transition("pending", "approved", "client", 5, 5)
    with pytest.raises(fd.FundingError):   # ib khong duyet
        fd.transition("pending", "approved", "ib", 7, 5)
    with pytest.raises(fd.FundingError):   # tu duyet
        fd.transition("pending", "approved", "admin", 5, 5)
    with pytest.raises(fd.FundingError):   # nguoi la huy ho
        fd.transition("pending", "cancelled", "client", 6, 5)
    with pytest.raises(fd.FundingError):   # client khong huy khi da approved
        fd.transition("approved", "cancelled", "client", 5, 5)


def test_withdrawal_check():
    fd.check_withdrawal(Dc("2000"), Dc("5000"), [Dc("3000")])                 # 2000+3000 = 5000 <= 5000
    with pytest.raises(fd.FundingError):
        fd.check_withdrawal(Dc("2000.00000001"), Dc("5000"), [Dc("3000")])
    with pytest.raises(fd.FundingError):
        fd.check_withdrawal(0, Dc("5000"))
    with pytest.raises(fd.FundingError):
        fd.check_withdrawal(1, Dc("-10"))                                       # equity am: khong rut duoc
    with pytest.raises(fd.FundingError):
        fd.check_deposit(0)
