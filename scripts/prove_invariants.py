"""Chứng minh hình thức (sympy) các bất biến số học của run(). python -X utf8 scripts/prove_invariants.py
Mỗi mệnh đề đưa về đồng nhất thức/bất đẳng thức mà sympy tự kiểm; phần có Min/Max được tách ca rồi giải bằng đại số tuyến tính."""
from sympy import symbols, Min, Max, Rational, simplify, solve, Eq, Piecewise, S, ask, Q
from sympy.solvers.inequalities import reduce_inequalities
e, a, s, f, tp, L, p, r, mr = symbols('e a s f tp L p r mr', real=True)
C = Rational(35, 10000)  # 0.0035
ok = lambda b: 'CHỨNG MINH ĐƯỢC' if b else 'KHÔNG CHỨNG MINH ĐƯỢC'
# P1: lệnh mua. m = max(a, C e); sl' = min(s, e - m); d = e - sl'. Tách 4 ca theo hai phép so sánh; mỗi ca có chứng chỉ Farkas:
# d - C e = tổ hợp không âm của các độ chùng (slack) lấy từ giả thiết của ca đó. sympy kiểm đồng nhất thức, nên bất đẳng thức đúng với mọi e, a, s.
def cases_buy():
    for ca in (True, False):
        m_ = a if ca else C * e; h1 = (a - C * e) if ca else S.Zero      # ca: a >= C e (h1 >= 0) hoặc a < C e (m = C e, h1 = 0)
        for cs in (True, False):
            sl = s if cs else e - m_; h2 = (e - m_ - s) if cs else S.Zero  # ca: s <= e - m (h2 >= 0) hoặc s > e - m (sl' = e - m)
            yield (e - sl) - C * e - (h1 + h2) == 0 or simplify((e - sl) - C * e - (h1 + h2)) == 0
def cases_sell():
    for ca in (True, False):
        m_ = a if ca else C * e; h1 = (a - C * e) if ca else S.Zero
        for cs in (True, False):
            sl = s if cs else e + m_; h2 = (s - e - m_) if cs else S.Zero  # ca: s >= e + m (sl' = s) hoặc s < e + m (sl' = e + m)
            yield (sl - e) - C * e - (h1 + h2) == 0 or simplify((sl - e) - C * e - (h1 + h2)) == 0
print(ok(all(cases_buy())), '| P1 mua: ở cả 4 ca, d - 0.0035e = h1 + h2 với h1, h2 >= 0 => d >= 0.0035e > 0 (e > 0)')
print(ok(all(cases_sell())), "| P1b bán: tương tự, khoảng cách SL của lệnh bán - 0.0035e = h1 + h2 >= 0")
# P2: lãi ròng tại TP = tp - 2f dương khi tp > 2f
print(ok(reduce_inequalities([tp > 2 * f, f > 0, tp - 2 * f <= 0], [tp]) == False), '| P2 tp - 2f > 0 khi tp > 2f; số: tp=5%, f=0.05% ->', Rational(5, 100) > 2 * Rational(5, 10000))
# P3: tỷ lệ thắng hoà vốn
Ep = p * (tp - 2 * f) - (1 - p) * (L + 2 * f)
pstar = solve(Eq(Ep, 0), p)[0]
print(ok(simplify(pstar - (L + 2 * f) / (tp + L)) == 0), '| P3 p* = (L+2f)/(tp+L); L=3%, tp=5%, f=0.05% ->', round(float(pstar.subs({L: 0.03, tp: 0.05, f: 0.0005})) * 100, 2), '%')
print(ok(simplify(Ep - (p - pstar) * (tp + L)) == 0), '| P3b E(p) = (p - p*)(tp + L): dương khi p > p*, vì tp + L > 0')
# P4: lỗ tối đa một lệnh SL (khớp đúng giá) = r + 2f <= mr + 2f
print(ok(reduce_inequalities([r <= mr, r + 2 * f > mr + 2 * f], [r]) == False), '| P4 r + 2f <= mr + 2f khi r <= mr')
