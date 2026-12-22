"""Test dua tren thuoc tinh (hypothesis) + quet float trong ma."""
import ast
import pathlib
from decimal import Decimal as Dc

from hypothesis import given, settings, strategies as st

from libs.finance import commission as cm, funding as fd, ledger as lg, margin as mg, money as mn

N = settings(max_examples=2000, deadline=None)
money_pos = st.decimals(min_value=Dc("0.00000001"), max_value=Dc("1000000"), places=8)
money_any = st.decimals(min_value=Dc("-1000000"), max_value=Dc("1000000"), places=8).filter(lambda d: d != 0)
acct = st.integers(1, 20)


@N
@given(acct, acct, money_pos, money_any, st.lists(st.tuples(acct, money_pos), min_size=1, max_size=6))
def test_templates_sum_zero(a, b, amt, pnl, pays):
    txs = [lg.deposit("k", a, b, amt), lg.withdrawal("k", a, b, amt), lg.fee("k", a, b, amt),
           lg.pnl_settle("k", a, b, pnl), lg.commission_payout("k", 99, pays)]
    for t in txs:
        assert all(s == 0 for s in lg.sums_by_currency(t.entries).values())
        assert all(e.amount != 0 for e in t.entries)


@N
@given(st.lists(st.tuples(acct, money_any), max_size=10), acct, acct, money_pos, acct)
def test_balance_unchanged_by_balanced_pair_on_other_accounts(base, x, y, amt, watch):
    es = [lg.PostingEntry(a, m) for a, m in base]
    before = lg.balance(es, watch)
    pair = [lg.PostingEntry(x, amt), lg.PostingEntry(y, -amt)]
    expected = before + (amt if x == watch else 0) - (amt if y == watch else 0)
    assert lg.balance(es + pair, watch) == expected
    if watch not in (x, y):
        assert lg.balance(es + pair, watch) == before
    # tong tat ca so du khong doi
    assert lg.balance(es + pair, watch) - before == (amt if x == watch else 0) - (amt if y == watch else 0)


@st.composite
def trees(draw):
    n = draw(st.integers(1, 6))
    nodes, prev = {}, None
    rebate = draw(st.decimals(min_value=0, max_value=Dc("50"), places=8))
    for i in range(1, n + 1):
        nodes[i] = cm.IbNode(i, prev, rebate)
        prev = i
        rebate = draw(st.decimals(min_value=0, max_value=rebate, places=8))
    return nodes, n  # nut 1 la goc, nut n la la


@N
@given(trees(), st.decimals(min_value=Dc("0.00000001"), max_value=Dc("1000"), places=8))
def test_commission_total_never_exceeds_cap_and_nonneg(tree, lots):
    nodes, leaf = tree
    lines = cm.compute_commissions(nodes, leaf, lots)
    cap = cm.max_payout(nodes, leaf, lots)
    assert sum(x.amount for x in lines) == cap
    assert all(x.amount >= 0 and x.rate >= 0 for x in lines)
    assert lines == cm.compute_commissions(nodes, leaf, lots)


@N
@given(st.lists(st.sampled_from(fd.STATUSES), min_size=2, max_size=12), st.sampled_from(["admin", "manager", "ib", "client"]))
def test_transitions_stay_in_table(seq, role):
    cur = "pending"
    for tgt in seq:
        try:
            cur2 = fd.transition(cur, tgt, role, 1, 1 if role == "client" else 2)
        except fd.FundingError:
            continue
        assert tgt in fd.TRANSITIONS[cur]
        cur = cur2
    # trang thai cuoi khong chuyen tiep
    if cur in ("completed", "rejected", "cancelled"):
        assert fd.TRANSITIONS[cur] == frozenset()


@N
@given(money_any, money_pos, st.integers(50, 100), st.integers(1, 50))
def test_status_matches_ratio_definition(eq, mu, mc, so):
    lvl = Dc(eq) / Dc(mu) * 100
    st_ = mg.margin_status(eq, mu, max(mc, so), so)
    assert (st_ == "stop_out") == (lvl <= so)
    assert (st_ == "margin_call") == (so < lvl <= max(mc, so))


@N
@given(money_any, st.lists(st.tuples(money_pos, money_any), min_size=1, max_size=8))
def test_stop_out_victims_restore_level(balance, raw):
    ps = [mg.OpenPosition(i, m, p) for i, (m, p) in enumerate(raw)]
    v = mg.stop_out_victims(balance, ps, 100, 50)
    eq = mg.equity(balance, mn.add(*(p.unrealized_pnl for p in ps)))
    rest = [p for p in ps if p.id not in v]
    mu = mg.total_margin_used(rest)
    if v and rest:
        assert mg.margin_status(eq, mu, 100, 50) != "stop_out"
    if v:  # dong vi the cuoi cung truoc do van o stop_out (khong dong thua)
        last = [p for p in ps if p.id == v[-1]][0]
        assert mg.margin_status(eq, mn.add(mu, last.margin_used), 100, 50) == "stop_out"
    if not v:
        assert mg.margin_status(eq, mg.total_margin_used(ps), 100, 50) != "stop_out"


def test_no_float_in_finance_code():
    root = pathlib.Path(__file__).resolve().parents[1] / "libs" / "finance"
    bad = []
    for f in root.glob("*.py"):
        tree = ast.parse(f.read_text(encoding="utf-8"))
        for n in ast.walk(tree):
            if isinstance(n, ast.Constant) and isinstance(n.value, (float, complex)):
                bad.append((f.name, n.lineno, "literal so thuc"))
            if isinstance(n, ast.Name) and n.id in ("float", "round") and f.name != "money.py":
                bad.append((f.name, n.lineno, n.id))
            if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Div):
                bad.append((f.name, n.lineno, "phep / (dung money.div)"))
            if isinstance(n, (ast.Import, ast.ImportFrom)):
                names = [a.name for a in n.names] + [getattr(n, "module", None) or ""]
                if any(x.split(".")[0] in ("math", "statistics", "numpy", "random") for x in names):
                    bad.append((f.name, n.lineno, "import so thuc"))
    assert not bad, bad


def test_float_only_in_money_isinstance_guard():
    src = (pathlib.Path(__file__).resolve().parents[1] / "libs" / "finance" / "money.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    uses = [n for n in ast.walk(tree) if isinstance(n, ast.Name) and n.id == "float"]
    guards = [c for c in ast.walk(tree) if isinstance(c, ast.Call) and getattr(c.func, "id", "") == "isinstance"
              and any(isinstance(a, ast.Name) and a.id == "float" for a in ast.walk(c.args[1]))]
    assert len(uses) == len(guards) == 1
