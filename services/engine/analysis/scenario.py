"""Engine kịch bản có điều kiện. Hàm thuần, tất định: cùng nến + tham số + phiên bản cho cùng kết quả và cùng input_hash.
Chỉ dùng nến ĐÃ ĐÓNG. Quy tắc và cách kiểm: README.md. Công thức chỉ báo: INDICATORS.md."""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, Decimal
from typing import NamedTuple

from . import indicators as ind
from .validate import TF_SECONDS, Bar, iso, validate

ENGINE_VERSION = 'analysis-1.0.0'
D = Decimal


@dataclass(frozen=True)
class Params:
    ema_fast: int = 20
    ema_slow: int = 50
    atr_n: int = 14
    pivot_left: int = 10
    pivot_right: int = 3
    zone_atr: str = '0.6'        # bề rộng vùng = zone_atr * ATR tại nến xác nhận pivot
    pad_atr: str = '0.25'        # vô hiệu cách mép xa của vùng thêm pad_atr * ATR
    target_r: str = '2'          # mục tiêu theo R nếu không có mốc cấu trúc gần hơn
    max_pivots: int = 3          # số pivot gần nhất mỗi phía được theo dõi
    max_wait_bars: int = 12      # quá số nến này sau nến vượt mà chưa có nhịp kiểm tra lại giữ vùng: hết hạn
    max_hold_bars: int = 30      # quá số nến này sau khi kích hoạt mà chưa tới mục tiêu: hết hạn
    ended_hold_bars: int = 3     # kịch bản đã kết thúc (vô hiệu/hết hạn) vẫn được báo trong số nến này
    max_dist_atr: str = '10'     # vùng chờ xa giá hơn số ATR này thì bỏ qua
    min_rr: str = '1.0'          # R:R sau phí tối thiểu để có idea
    fee_rate: str = '0.0005'     # phí mỗi chiều theo giá trị danh nghĩa
    stale_bars: int = 2          # feed cũ nếu nến đóng gần nhất cách now quá số khung này
    session_breaks: tuple = ()   # các khoảng (bắt đầu, kết thúc) giây Unix không có nến; mặc định không có

    def __post_init__(self):
        if not 1 <= self.ema_fast < self.ema_slow or min(self.atr_n, self.pivot_left, self.pivot_right, self.max_pivots) < 1:
            raise ValueError('tham số không hợp lệ: cần 1 <= ema_fast < ema_slow và các chu kỳ >= 1')

    @property
    def min_bars(self) -> int:
        return self.ema_slow + self.pivot_left + self.pivot_right


class ReplayRow(NamedTuple):
    as_of: int
    status: str
    reason: str


def _quant(x: Decimal, tick: Decimal, mode) -> Decimal:
    return (x / tick).to_integral_value(rounding=mode) * tick


def _snap(x, tick, mode=ROUND_HALF_UP):
    return _quant(x, tick, mode)


def _fmt(x: Decimal, dec: int) -> str:
    return format(x.quantize(D(1).scaleb(-dec), rounding=ROUND_HALF_UP), 'f')


def _hash(version, symbol, timeframe, tick, dec, params, bars, stale) -> str:
    n = lambda d: format(d.normalize(), 'f')
    payload = {'v': version, 'symbol': symbol, 'tf': timeframe, 'tick': n(tick), 'dec': dec, 'params': asdict(params), 'stale': stale,
               'bars': [[b.time, n(b.open), n(b.high), n(b.low), n(b.close), n(b.volume)] for b in bars]}
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def _empty(symbol, timeframe, as_of, status, reason, h, context=None, evidence=None):
    return {'symbol': symbol, 'timeframe': timeframe, 'as_of': as_of, 'status': status, 'bias': 'range',
            'context': context or 'Chưa có kịch bản: ' + reason, 'reason': reason, 'evidence': evidence or [], 'levels': {}, 'path': [],
            'idea': None, 'engine_version': ENGINE_VERSION, 'input_hash': h}


RANK = {'triggered': 4, 'armed': 3, 'invalidated': 2, 'expired': 2, 'waiting': 1}


def _setup(s, i, bars, ph, pl, t, tick, p, atr, ema_f, ema_s):
    """Theo dõi một vùng neo ở pivot i (s=+1: kháng cự phía trên chờ vượt để MUA; s=-1: hỗ trợ phía dưới chờ thủng để BÁN).
    Chỉ dùng nến đến t; mọi mốc cố định từ lúc pivot được xác nhận (nến c = i + right), nên replay lùi lại cho cùng mốc."""
    c = i + p.pivot_right
    a = atr[c]
    hi = [b.high for b in bars]
    lo = [b.low for b in bars]
    cl = [b.close for b in bars]
    ref = _snap(hi[i] if s > 0 else lo[i], tick, ROUND_CEILING if s > 0 else ROUND_FLOOR)  # mép gần của vùng, cùng bước giá
    far = ref - s * D(p.zone_atr) * a
    stop = _snap(far - s * D(p.pad_atr) * a, tick, ROUND_FLOOR if s > 0 else ROUND_CEILING)
    risk = abs(ref - stop)
    # mục tiêu: mốc cấu trúc gần nhất (pivot cùng phía đã biết tại c, chưa bị đóng cửa phá, cách >= 1R) và mốc theo R
    struct = [q for k, q in (ph if s > 0 else pl) if k + p.pivot_right <= c and s * (q - ref) >= risk and all(s * (cl[m] - q) <= 0 for m in range(k + 1, c + 1))]
    cand = [ref + s * D(p.target_r) * risk]
    if struct:
        cand.append(min(struct) if s > 0 else max(struct))
    tg = sorted({_snap(x, tick, ROUND_FLOOR if s > 0 else ROUND_CEILING) for x in cand}, reverse=s < 0)
    tg = [x for x in tg if s * (x - ref) > 0]
    st = dict(s=s, i=i, c=c, ref=ref, far=far, stop=stop, targets=tg, status='waiting', b=None, r=None, end=None, note='', why='')
    for j in range(c + 1, t + 1):
        s_ = st['status']
        if s_ == 'waiting':
            if s * (cl[j] - ref) > 0:
                if ema_f[j] is not None and ema_s[j] is not None and s * (ema_f[j] - ema_s[j]) > 0:
                    st.update(status='armed', b=j, note='')
                elif j == t:
                    st['note'] = 'Nến cuối đóng vượt mép vùng nhưng EMA không cùng chiều nên chưa tính là vượt.'
        elif s * (cl[j] - stop) < 0:
            st.update(status='invalidated', end=j)
            break
        elif s_ == 'armed':
            if (lo[j] if s > 0 else hi[j]) * s <= ref * s and s * (cl[j] - ref) > 0:
                st.update(status='triggered', r=j)
            elif j - st['b'] > p.max_wait_bars:
                st.update(status='expired', end=j, why='Quá hạn chờ nhịp kiểm tra lại.')
                break
        elif s_ == 'triggered':
            if tg and s * ((hi[j] if s > 0 else lo[j]) - tg[0]) >= 0:
                st.update(status='expired', end=j, why='Đã chạm mục tiêu đầu.')
                break
            if j - st['r'] > p.max_hold_bars:
                st.update(status='expired', end=j, why='Quá hạn theo dõi sau khi kích hoạt.')
                break
    return st


def analyze(bars: list, *, symbol: str, timeframe: str, tick_size, price_decimals: int, params: Params | None = None,
            now: int | None = None, as_of: int | None = None, check_stale: bool | None = None) -> dict:
    """bars: list[Bar] của MỘT mã và khung. as_of: giờ mở (giây Unix) của nến đóng cuối cùng được phép dùng (replay); nến sau đó bị
    bỏ qua hoàn toàn. now: giây Unix hiện tại, dùng để từ chối nến chưa đóng và kiểm feed cũ (chỉ khi as_of None, trừ khi check_stale=True)."""
    p = params or Params()
    if timeframe not in TF_SECONDS:
        raise ValueError(f'khung không hợp lệ: {timeframe}')
    tick = D(str(tick_size))
    if tick <= 0 or tick != tick.quantize(D(1).scaleb(-price_decimals)):
        raise ValueError('tick_size phải dương và không có nhiều chữ số thập phân hơn price_decimals')
    tf = TF_SECONDS[timeframe]
    used = [b for b in bars if as_of is None or b.time <= as_of]
    last_t = used[-1].time if used else (as_of or 0)
    stale = bool(now is not None and (check_stale if check_stale is not None else as_of is None) and used
                 and now - (used[-1].time + tf) > p.stale_bars * tf)
    h = _hash(ENGINE_VERSION, symbol, timeframe, tick, price_decimals, p, used, stale)
    v = validate(used, symbol, timeframe, now=now, breaks=p.session_breaks)
    if v.issues:
        return _empty(symbol, timeframe, last_t, 'insufficient_data', 'Dữ liệu đầu vào không hợp lệ: ' + '; '.join(v.issues), h)
    bars = v.bars
    n = len(bars)
    if n < p.min_bars:
        r = f'Chỉ có {n} nến liên tục, cần tối thiểu {p.min_bars} để có EMA{p.ema_slow} và pivot ({p.pivot_left} trái, {p.pivot_right} phải).'
        return _empty(symbol, timeframe, last_t, 'insufficient_data', r + (' ' + v.notes[0] + '.' if v.notes else ''), h)
    if stale:
        return _empty(symbol, timeframe, last_t, 'stale_feed',
                      f'Nến đóng gần nhất {iso(last_t)} đã cũ hơn {p.stale_bars} khung so với hiện tại; không đưa kịch bản.', h)

    t = n - 1
    fd = lambda x: _fmt(x, price_decimals)
    hi, lo, cl = ([getattr(b, k) for b in bars] for k in ('high', 'low', 'close'))
    ema_f, ema_s, atr = ind.ema(cl, p.ema_fast), ind.ema(cl, p.ema_slow), ind.atr(hi, lo, cl, p.atr_n)
    ph, pl = ind.pivots(hi, lo, p.pivot_left, p.pivot_right)
    a_t, ef, es = atr[t], ema_f[t], ema_s[t]

    cands = []
    for s, pv in ((1, ph), (-1, pl)):
        for i, _ in [x for x in pv if atr[x[0] + p.pivot_right] is not None][-p.max_pivots:]:
            cands.append(_setup(s, i, bars, ph, pl, t, tick, p, atr, ema_f, ema_s))
    live = [x for x in cands if RANK[x['status']] >= 3 or (x['end'] is not None and t - x['end'] < p.ended_hold_bars)]
    trend = 0 if ef is None or es is None or ef == es else (1 if ef > es else -1)
    if not live:  # chỉ chờ: theo chiều EMA, hoặc vùng vừa bị đóng vượt nhưng EMA ngược chiều (để giải thích vì sao chưa kích hoạt)
        live = [x for x in cands if x['status'] == 'waiting' and (x['s'] == trend or x['note']) and
                x['s'] * (x['ref'] - cl[t]) / a_t <= D(p.max_dist_atr)]
    evid = [{'name': 'Nến dùng', 'value': str(n), 'note': f'từ {iso(bars[0].time)} đến {iso(bars[-1].time)} (đã đóng)' + (f'; {v.notes[0]}' if v.notes else '')},
            {'name': 'Giá đóng cửa', 'value': fd(cl[t]), 'note': f'nến mở {iso(bars[t].time)}'},
            {'name': f'EMA{p.ema_fast}', 'value': fd(ef), 'note': 'SMA seed, close'},
            {'name': f'EMA{p.ema_slow}', 'value': fd(es), 'note': 'SMA seed, close'},
            {'name': f'ATR{p.atr_n}', 'value': fd(a_t), 'note': 'Wilder, TR[0]=H-L'}]
    nm = lambda s: 'đỉnh' if s > 0 else 'đáy'
    if not live:
        trend_txt = {1: 'EMA ngắn trên EMA dài', -1: 'EMA ngắn dưới EMA dài', 0: 'EMA ngắn bằng EMA dài'}[trend]
        r = f'{trend_txt}, không có vùng pivot nào đang theo dõi trong bán kính {p.max_dist_atr} ATR; chờ xác nhận.'
        lv = {}
        if not trend and ph and pl:
            lv = {'zone_low': fd(pl[-1][1]), 'zone_high': fd(ph[-1][1])}
            r = f'EMA{p.ema_fast} bằng EMA{p.ema_slow}: đi ngang giữa đáy {fd(pl[-1][1])} và đỉnh {fd(ph[-1][1])}; chờ nến đóng vượt biên.'
            evid += [{'name': 'Đáy pivot gần nhất', 'value': fd(pl[-1][1]), 'note': f'nến {iso(bars[pl[-1][0]].time)}'},
                     {'name': 'Đỉnh pivot gần nhất', 'value': fd(ph[-1][1]), 'note': f'nến {iso(bars[ph[-1][0]].time)}'}]
        out = _empty(symbol, timeframe, last_t, 'waiting', r, h, context=r, evidence=evid)
        out.update(bias='up' if trend > 0 else 'down' if trend < 0 else 'range', levels=lv)
        return out
    x = max(live, key=lambda y: (RANK[y['status']], bool(y['note']), y['c'], y['s']))
    s, ref, stop, tg = x['s'], x['ref'], x['stop'], x['targets']
    z = sorted([ref, x['far']])
    zl, zh = _snap(z[0], tick, ROUND_FLOOR), _snap(z[1], tick, ROUND_CEILING)
    bias = 'up' if s > 0 else 'down'
    trig = _snap(ref, tick)
    kind = 'kháng cự (chờ đóng vượt để MUA)' if s > 0 else 'hỗ trợ (chờ đóng thủng để BÁN)'
    anchor = f'{nm(s)} pivot {fd(ref)} tại nến {iso(bars[x["i"]].time)}, xác nhận lúc nến {iso(bars[x["c"]].time)} đóng ({p.pivot_right} nến sau)'
    evid.append({'name': 'Pivot neo', 'value': fd(ref), 'note': anchor})
    if x['b'] is not None:
        evid.append({'name': 'Nến đóng vượt vùng', 'value': fd(cl[x['b']]), 'note': f'nến mở {iso(bars[x["b"]].time)}, EMA cùng chiều'})
    if x['r'] is not None:
        evid.append({'name': 'Nến kiểm tra lại giữ vùng', 'value': fd(cl[x['r']]), 'note': f'nến mở {iso(bars[x["r"]].time)}'})
    status = x['status']
    zone = f'{fd(zl)}-{fd(zh)}'
    reason = {
        'waiting': lambda: f'Chờ nến đóng {"trên" if s > 0 else "dưới"} {fd(trig)} cùng chiều EMA{p.ema_fast}/EMA{p.ema_slow} để kích hoạt theo dõi vùng A {zone}.' + (' ' + x['note'] if x['note'] else ''),
        'armed': lambda: f'Nến {iso(bars[x["b"]].time)} đã đóng {"trên" if s > 0 else "dưới"} vùng A {zone}; chờ nhịp kiểm tra lại giữ vùng '
                 f'(đóng cửa {"trên" if s > 0 else "dưới"} {fd(trig)} sau khi chạm lại). Vô hiệu nếu đóng {"dưới" if s > 0 else "trên"} {fd(stop)}.',
        'triggered': lambda: f'Nến {iso(bars[x["r"]].time)} kiểm tra lại vùng A {zone} và giữ được; theo dõi mục tiêu {fd(tg[0]) if tg else "(chưa có)"}. '
                     f'Vô hiệu nếu đóng {"dưới" if s > 0 else "trên"} {fd(stop)}.',
        'invalidated': lambda: f'Nến {iso(bars[x["end"]].time)} đóng {"dưới" if s > 0 else "trên"} mốc vô hiệu {fd(stop)}.',
        'expired': lambda: f'Nến {iso(bars[x["end"]].time)}: ' + x['why'],
    }[status]()
    context = f'Vùng {kind} {zone}; ' + anchor + f'. Xu hướng EMA{p.ema_fast} {"trên" if ef > es else "dưới" if ef < es else "bằng"} EMA{p.ema_slow}.'
    levels = {'zone_low': fd(zl), 'zone_high': fd(zh), 'trigger': fd(trig), 'invalidation': fd(stop), 'targets': [fd(q) for q in tg]}
    path = [{'time': last_t, 'price': fd(cl[t]), 'label': 'Giá đóng gần nhất'}]
    k = 0
    for lab, px, show in (('Đóng vượt vùng A', trig, status == 'waiting'), ('Kiểm tra lại vùng A', trig, status in ('waiting', 'armed'))):
        if show:
            k += 1
            path.append({'time': last_t + k * tf, 'price': fd(px), 'label': lab + ' (thời gian ước lượng)'})
    if status in ('waiting', 'armed', 'triggered'):
        for q_i, q in enumerate(tg):
            k += 1
            path.append({'time': last_t + k * tf, 'price': fd(q), 'label': f'Mục tiêu B{q_i + 1} (thời gian ước lượng)'})
    idea = None
    if status in ('armed', 'triggered') and tg:
        fee = D(p.fee_rate)
        t1 = tg[0]
        reward = s * (t1 - ref) - fee * (ref + t1)
        risk = s * (ref - stop) + fee * (ref + stop)
        rr = reward / risk if risk > 0 else D(0)
        if rr >= D(p.min_rr):
            idea = {'side': 'buy' if s > 0 else 'sell', 'entry_low': fd(zl), 'entry_high': fd(zh), 'stop': fd(stop),
                    'targets': [fd(q) for q in tg], 'rr': _fmt(rr, 2),
                    'fee_assumption': f'Phí {format((fee * 100).normalize(), "f")}% mỗi chiều theo giá trị danh nghĩa; vào tại biên vùng {fd(ref)} (bất lợi nhất), thoát tại mục tiêu đầu {fd(t1)} '
                                      f'hoặc stop {fd(stop)}; chưa tính trượt giá và funding'}
        else:
            reason += f' Không đưa idea: R:R sau phí {_fmt(rr, 2)} thấp hơn {p.min_rr}.'
    return {'symbol': symbol, 'timeframe': timeframe, 'as_of': last_t, 'status': status, 'bias': bias, 'context': context, 'reason': reason,
            'evidence': evid, 'levels': levels, 'path': path, 'idea': idea, 'engine_version': ENGINE_VERSION, 'input_hash': h}


def replay(bars: list, params: Params | None = None, *, symbol: str, timeframe: str, tick_size, price_decimals: int) -> list[ReplayRow]:
    """Chạy analyze tại TỪNG nến đóng (chỉ dùng nến 0..k). Trả (as_of, status, reason) cho mỗi k."""
    out = []
    for k in range(len(bars)):
        r = analyze(bars[:k + 1], symbol=symbol, timeframe=timeframe, tick_size=tick_size, price_decimals=price_decimals, params=params)
        out.append(ReplayRow(r['as_of'], r['status'], r['reason']))
    return out
