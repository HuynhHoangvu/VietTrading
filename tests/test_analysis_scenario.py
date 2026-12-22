"""Engine kịch bản: replay ba tình huống, không nhìn trước tương lai, kiểm tra đầu vào, input_hash, idea hợp lệ. Không cần Docker.
Bộ nến tổng hợp tests/fixtures/ohlcv/synthetic_scenarios_1h.csv (198 nến 1h, tick 0.01) do scripts/gen_scenario_fixture.py sinh tất định."""
import csv
import dataclasses
import json
from decimal import Decimal as D
from pathlib import Path

import pytest
import yaml
from jsonschema import Draft202012Validator

from services.engine.analysis import ENGINE_VERSION, Bar, Params, analyze, replay
from services.engine.analysis.validate import iso

FIX = Path(__file__).parent / 'fixtures' / 'ohlcv'
SPEC = yaml.safe_load((Path(__file__).parent.parent / 'contracts' / 'openapi.yaml').read_text(encoding='utf-8'))
EXP = json.loads((FIX / 'expected.json').read_text(encoding='utf-8'))['fixtures']
KW = dict(symbol='SYN', timeframe='1h', tick_size='0.01', price_decimals=2)


def _nullable(x):
    if isinstance(x, dict):
        x = {k: _nullable(v) for k, v in x.items()}
        if x.get('nullable') and 'type' in x:
            x['type'] = [x['type'], 'null']
        elif x.get('nullable'):  # allOf + nullable (ScenarioIdea): OpenAPI 3.0 cho phép null
            x = {'anyOf': [{k: v for k, v in x.items() if k != 'nullable'}, {'type': 'null'}]}
        return x
    return [_nullable(v) for v in x] if isinstance(x, list) else x


COMP = _nullable(SPEC['components'])


def check(data):
    Draft202012Validator({'$ref': '#/components/schemas/Scenario', 'components': COMP}).validate(data)


def load(name='synthetic_scenarios_1h', **kw):
    return [Bar.of(r['time'], r['open'], r['high'], r['low'], r['close'], r['volume'], **kw) for r in csv.DictReader(open(FIX / f'{name}.csv', newline=''))]


BARS = load()
ROWS = replay(BARS, **KW)
TF = 3600


def at(k, bars=BARS, **kw):
    return analyze(bars[:k + 1], **{**KW, **kw})


def test_replay_length_and_as_of():
    assert len(ROWS) == len(BARS) == 198 and [r.as_of for r in ROWS] == [b.time for b in BARS]


# ---------------- (c) chưa đủ điều kiện ----------------
def test_c_insufficient_then_waiting():
    # Nến 0..61: thiếu lịch sử (min_bars = EMA50 + 10 + 3 = 63 nến) -> insufficient_data, không đoán.
    assert all(r.status == 'insufficient_data' and 'nến liên tục' in r.reason for r in ROWS[:62])
    assert ROWS[61].reason.startswith('Chỉ có 62 nến liên tục, cần tối thiểu 63')
    # Nến 62: đủ 63 nến, giá 111.41 còn dưới vùng kháng cự 116.89-117.31 (đỉnh pivot nến 56): chưa có nến nào đóng trên 117.31 -> waiting.
    assert ROWS[62].status == 'waiting' and 'Chờ nến đóng trên 117.31' in ROWS[62].reason
    assert all(ROWS[k].status == 'waiting' for k in range(62, 74))
    assert all(b.close <= D('117.31') for b in BARS[57:74])  # đúng là chưa nến nào đóng vượt


# ---------------- (a) kích hoạt ----------------
def test_a_armed_triggered_expired_with_reasons():
    ref = BARS[56].high
    assert ref == D('117.31')
    # nến đầu tiên đóng trên mép vùng (117.31) tìm từ dữ liệu, engine phải chuyển sang armed đúng nến đó
    first_break = next(k for k in range(57, 198) if BARS[k].close > ref)
    assert first_break == 74 and ROWS[73].status == 'waiting' and ROWS[74].status == 'armed'
    assert f'Nến {iso(BARS[74].time)} đã đóng trên vùng A' in ROWS[74].reason
    # Nến 74..82: đã vượt, chưa có nến nào chạm lại vùng (low <= 117.31) rồi đóng trên 117.31 -> vẫn armed.
    assert all(ROWS[k].status == 'armed' for k in range(74, 83))
    assert all(not (BARS[k].low <= ref and BARS[k].close > ref) for k in range(75, 83))
    # Nến 83: low 117.25 <= 117.31 và close > 117.31: nhịp kiểm tra lại GIỮ vùng -> triggered.
    b = BARS[83]
    assert b.low <= ref < b.close and ROWS[83].status == 'triggered' and f'Nến {iso(b.time)} kiểm tra lại vùng A' in ROWS[83].reason
    # Nến 84: high chạm mục tiêu đầu (118.49) -> expired (đã hoàn thành). Không idea nữa.
    s84 = at(84)
    assert BARS[84].high >= D(s84['levels']['targets'][0]) and s84['status'] == 'expired' and 'Đã chạm mục tiêu đầu' in s84['reason'] and s84['idea'] is None
    s83 = at(83)
    assert s83['bias'] == 'up' and s83['levels']['trigger'] == '117.31' and s83['levels']['targets'][0] == '118.49'
    assert s83['idea']['side'] == 'buy' and s83['idea']['stop'] == s83['levels']['invalidation'] == '116.72'


# ---------------- (b) vô hiệu ----------------
def test_b_invalidated():
    ref = BARS[101].high
    assert ref == D('129.26')
    assert next(k for k in range(102, 198) if BARS[k].close > ref) == 117 and ROWS[117].status == 'armed'
    assert ROWS[123].status == 'triggered' and BARS[123].low <= ref < BARS[123].close  # retest giữ vùng
    s123 = at(123)
    stop = D(s123['levels']['invalidation'])
    assert stop == D('128.47') and all(BARS[k].close >= stop for k in range(117, 124))
    # Nến 124 chưa đóng dưới 128.47 (còn triggered); nến 125 là nến đầu tiên đóng dưới mốc vô hiệu C -> invalidated, không còn idea.
    assert BARS[124].close >= stop and ROWS[124].status == 'triggered'
    assert BARS[125].close < stop and ROWS[125].status == 'invalidated'
    s125 = at(125)
    assert s125['idea'] is None and f'Nến {iso(BARS[125].time)} đóng dưới mốc vô hiệu 128.47' in s125['reason']
    assert [r.status for r in ROWS[125:128]] == ['invalidated'] * 3 and ROWS[128].status != 'invalidated'  # báo 3 nến rồi chuyển sang kịch bản kế


def test_armed_without_retest_expires_and_ema_filter_note():
    assert ROWS[140].status == 'armed' and ROWS[153].status == 'expired' and 'Quá hạn chờ nhịp kiểm tra lại' in ROWS[153].reason
    # nến 195: giá đóng trên đỉnh pivot 115.26 nhưng EMA20 < EMA50 (xu hướng giảm) -> KHÔNG kích hoạt, reason nói rõ vì sao
    s = at(195)
    assert BARS[195].close > D('115.26') and s['status'] == 'waiting' and 'EMA không cùng chiều' in s['reason'] and s['idea'] is None
    ef = next(e for e in s['evidence'] if e['name'] == 'EMA20')['value']
    es = next(e for e in s['evidence'] if e['name'] == 'EMA50')['value']
    assert D(ef) < D(es)


def test_expected_sequence_of_state_changes():
    changes, prev = [], None
    for k, r in enumerate(ROWS):
        if r.status != prev:
            changes.append((k, r.status))
        prev = r.status
    assert changes[:9] == [(0, 'insufficient_data'), (62, 'waiting'), (74, 'armed'), (83, 'triggered'), (84, 'expired'), (87, 'armed'), (88, 'triggered'),
                           (90, 'expired'), (93, 'waiting')]


# ---------------- lệch một nến ----------------
def test_shift_one_candle_changes_replay():
    """Dịch OHLC một nến (nến k nhận giá nến k-1, giữ giờ) thì chuỗi trạng thái đổi: test (a)(b)(c) ở trên sẽ FAIL."""
    shifted = [dataclasses.replace(BARS[max(k - 1, 0)], time=BARS[k].time) for k in range(len(BARS))]
    rs = replay(shifted, **KW)
    assert [r.status for r in rs] != [r.status for r in ROWS]
    assert rs[74].status != ROWS[74].status or rs[83].status != ROWS[83].status or rs[125].status != ROWS[125].status


# ---------------- không nhìn trước tương lai ----------------
@pytest.mark.parametrize('t', [62, 70, 74, 77, 78, 79, 80, 81, 83, 84, 100, 117, 123, 125, 150, 195])
def test_future_candles_do_not_change_result(t):
    base = at(t)
    # đổi mọi nến sau t thành giá cực đoan (kể cả 3 nến ngay sau t, những nến sẽ xác nhận/huỷ pivot): kết quả tại t phải y hệt
    mut = BARS[:t + 1] + [Bar.of(b.time, 9999, 99999, 1, 5000, 1) for b in BARS[t + 1:]]
    assert analyze(mut, as_of=BARS[t].time, **KW) == base
    # đổi nến ngay sau t làm hash KHÔNG đổi khi as_of=t; nhưng đổi nến t thì đổi
    changed = BARS[:t] + [dataclasses.replace(BARS[t], close=BARS[t].close + D('0.01'), high=BARS[t].high + D('0.01'))]
    assert analyze(changed, **KW)['input_hash'] != base['input_hash']


def test_pivot_enters_only_after_right_candles_scenario_level():
    # Đỉnh pivot nến 77 (120.26) được xác nhận khi nến 80 đóng. Tại 79 không được xuất hiện trong bằng chứng/mức; tại 80 mới được phép.
    assert BARS[77].high == D('120.26')
    for t in (78, 79):
        assert '120.26' not in json.dumps(at(t))
    assert '120.26' in json.dumps(at(87))  # đã dùng được làm vùng khi nến 87 đóng vượt; chứng minh tương lai không ảnh hưởng: test_future_candles_do_not_change_result


# ---------------- đầu vào ----------------
def test_rejects_unclosed_candle():
    r = analyze([*BARS[:100], dataclasses.replace(BARS[100], closed=False)], **KW)
    assert r['status'] == 'insufficient_data' and 'unclosed' in r['reason'] and r['idea'] is None
    # theo giờ: now ở giữa nến 100 -> nến đó chưa đóng
    r = analyze(BARS[:101], now=BARS[100].time + 1800, **KW)
    assert r['status'] == 'insufficient_data' and 'chưa đóng' in r['reason']
    ok = analyze(BARS[:101], now=BARS[100].time + TF + 5, **KW)
    assert ok['status'] != 'insufficient_data'


def test_rejects_mixed_symbol_and_timeframe_and_misaligned():
    a = [dataclasses.replace(b, symbol='SYN') for b in BARS[:100]]
    assert analyze(a, **KW)['status'] != 'insufficient_data'
    a[50] = dataclasses.replace(a[50], symbol='OTHER')
    r = analyze(a, **KW)
    assert r['status'] == 'insufficient_data' and 'mixed_symbol' in r['reason'] and 'OTHER' in r['reason']
    a = [dataclasses.replace(b, timeframe='1h') for b in BARS[:100]]
    a[10] = dataclasses.replace(a[10], timeframe='4h')
    assert 'mixed_timeframe' in analyze(a, **KW)['reason']
    # nến 4h lẫn trong chuỗi 1h không gắn nhãn: giờ mở lệch lưới / khoảng cách sai
    b = list(BARS[:100])
    b[60] = dataclasses.replace(b[60], time=b[60].time + 1800)
    assert 'misaligned' in analyze(b, **KW)['reason']


def test_rejects_duplicate_and_out_of_order_and_bad_ohlc():
    b = list(BARS[:100]) + [BARS[99]]
    r = analyze(b, **KW)
    assert r['status'] == 'insufficient_data' and 'duplicate' in r['reason']
    b = list(BARS[:100])
    b[40], b[41] = b[41], b[40]
    assert 'out_of_order' in analyze(b, **KW)['reason']
    b = list(BARS[:100])
    b[30] = dataclasses.replace(b[30], high=b[30].low - 1)
    assert 'bad_ohlc' in analyze(b, **KW)['reason']
    assert analyze(b, **KW)['evidence'] == [] and analyze(b, **KW)['idea'] is None


def test_gap_is_never_filled():
    # thiếu 1 nến ở chỉ số 30: engine KHÔNG lấp. Đoạn liên tục mới nhất (nến 31..) dài 70 >= 63 nên vẫn phân tích, ghi chú rõ đã bỏ nến cũ.
    b = BARS[:31 - 1] + BARS[31:101]
    r = analyze(b, **KW)
    assert len(b) == 100 and r['status'] != 'insufficient_data'
    note = next(e for e in r['evidence'] if e['name'] == 'Nến dùng')
    assert note['value'] == '70' and 'thiếu nến từ' in note['note'] and iso(BARS[30].time) in note['note']
    # khoảng trống ở gần cuối: đoạn liên tục còn quá ngắn -> insufficient_data với lý do cụ thể
    b = BARS[:90] + BARS[91:101]
    r = analyze(b, **KW)
    assert r['status'] == 'insufficient_data' and 'Chỉ có 10 nến liên tục' in r['reason'] and 'thiếu nến từ' in r['reason']
    # khai báo phiên nghỉ chứa đúng nến thiếu thì KHÔNG phải khoảng trống
    p = Params(session_breaks=((BARS[90].time, BARS[91].time),))
    assert analyze(b, params=p, **KW)['status'] != 'insufficient_data'
    assert analyze(b, **KW)['input_hash'] != analyze(b, params=p, **KW)['input_hash']


def test_stale_feed_has_no_idea():
    now = BARS[83].time + TF + 5
    live = analyze(BARS[:84], now=now, **KW)
    assert live['status'] == 'triggered' and live['idea']
    stale = analyze(BARS[:84], now=BARS[83].time + TF + 3 * TF, **KW)
    assert stale['status'] == 'stale_feed' and stale['idea'] is None and stale['levels'] == {} and stale['path'] == []
    # replay trong quá khứ (as_of) không bị coi là cũ
    assert analyze(BARS, as_of=BARS[83].time, now=BARS[-1].time + 10 * TF, **KW)['status'] == 'triggered'


def test_param_and_tick_validation():
    with pytest.raises(ValueError):
        analyze(BARS, symbol='SYN', timeframe='1w', tick_size='0.01', price_decimals=2)
    with pytest.raises(ValueError):
        analyze(BARS, symbol='SYN', timeframe='1h', tick_size='0.001', price_decimals=2)
    with pytest.raises(ValueError):
        analyze(BARS, symbol='SYN', timeframe='1h', tick_size='0', price_decimals=2)
    with pytest.raises(ValueError):
        Params(ema_fast=50, ema_slow=20)


# ---------------- input_hash ----------------
def test_input_hash_stable_and_sensitive():
    a, b = at(100), at(100)
    assert a == b and a['input_hash'] == b['input_hash'] and a['engine_version'] == ENGINE_VERSION
    changed = list(BARS[:101])
    changed[30] = dataclasses.replace(changed[30], volume=changed[30].volume + 1)  # đổi MỘT nến (cả khối lượng không dùng trong quy tắc)
    assert analyze(changed, **KW)['input_hash'] != a['input_hash']
    assert analyze(BARS[:101], params=Params(zone_atr='0.7'), **KW)['input_hash'] != a['input_hash']
    assert analyze(BARS[:101], **{**KW, 'symbol': 'XYZ'})['input_hash'] != a['input_hash']
    # biểu diễn số khác nhau nhưng cùng giá trị thì cùng băm
    same = [dataclasses.replace(x, close=D(str(x.close) + '0')) for x in BARS[:101]]
    assert analyze(same, **KW)['input_hash'] == a['input_hash']
    assert analyze(BARS, as_of=BARS[100].time, **KW)['input_hash'] == a['input_hash']


# ---------------- idea hợp lệ, hợp đồng ----------------
def all_prices(s):
    lv, out = s['levels'], []
    for k in ('zone_low', 'zone_high', 'trigger', 'invalidation'):
        if k in lv:
            out.append(lv[k])
    out += lv.get('targets', []) + [p['price'] for p in s['path'][1:]]  # path[0] là giá đóng cửa gần nhất (dữ liệu), không phải mức đề xuất
    if s['idea']:
        i = s['idea']
        out += [i['entry_low'], i['entry_high'], i['stop']] + i['targets']
    return out


@pytest.mark.parametrize('tick,dec', [('0.01', 2), ('0.05', 2), ('0.25', 2), ('0.5', 1)])
def test_all_prices_are_tick_multiples_idea_only_when_valid_and_schema(tick, dec):
    kw = dict(symbol='SYN', timeframe='1h', tick_size=tick, price_decimals=dec)
    n_idea = 0
    for k in range(62, len(BARS)):
        s = analyze(BARS[:k + 1], **kw)
        check(s)
        for px in all_prices(s):
            assert D(px) % D(tick) == 0, (k, px, tick)
        if s['idea']:
            n_idea += 1
            i = s['idea']
            assert s['status'] in ('armed', 'triggered') and D(i['rr']) >= D('1.0') and i['targets'] and 'Phí' in i['fee_assumption']
            long = i['side'] == 'buy'
            assert (D(i['stop']) <= D(i['entry_low']) < D(i['entry_high']) < D(i['targets'][0])) if long else \
                (D(i['stop']) >= D(i['entry_high']) > D(i['entry_low']) > D(i['targets'][0]))
            assert 'xác suất' not in json.dumps(s, ensure_ascii=False).lower()
        else:
            assert s['status'] not in ('armed', 'triggered') or 'Không đưa idea' in s['reason']
        if s['status'] in ('insufficient_data', 'stale_feed', 'waiting', 'invalidated', 'expired'):
            assert s['idea'] is None
    assert n_idea > 0


def test_rr_includes_fees():
    s = at(83)
    i = s['idea']
    ref, stop, t1 = D(s['levels']['trigger']), D(i['stop']), D(i['targets'][0])
    fee = D('0.0005')
    expect = ((t1 - ref) - fee * (ref + t1)) / ((ref - stop) + fee * (ref + stop))
    assert D(i['rr']) == expect.quantize(D('0.01'))
    free = analyze(BARS[:84], params=Params(fee_rate='0'), **KW)['idea']
    assert D(free['rr']) > D(i['rr'])  # có phí thì R:R thấp hơn
    # nâng ngưỡng R:R tối thiểu: không đủ điều kiện -> không idea, reason nói rõ
    hi = analyze(BARS[:84], params=Params(min_rr='5'), **KW)
    assert hi['idea'] is None and 'Không đưa idea' in hi['reason']


def test_evidence_traces_to_inputs():
    s = at(83)
    ev = {e['name']: e for e in s['evidence']}
    q = lambda x: str(D(x).quantize(D('0.01')))
    e = EXP['synthetic_scenarios_1h']['indicators']
    assert ev['EMA20']['value'] == q(e['ema20'][83]) and ev['EMA50']['value'] == q(e['ema50'][83]) and ev['ATR14']['value'] == q(e['atr14'][83])
    assert ev['Giá đóng cửa']['value'] == str(BARS[83].close) and iso(BARS[83].time) in ev['Giá đóng cửa']['note']
    assert ev['Pivot neo']['value'] == str(BARS[56].high) and iso(BARS[56].time) in ev['Pivot neo']['note'] and iso(BARS[59].time) in ev['Pivot neo']['note']
    assert iso(BARS[74].time) in ev['Nến đóng vượt vùng']['note'] and iso(BARS[83].time) in ev['Nến kiểm tra lại giữ vùng']['note']
    # mốc 117.31 = high nến 56, vùng rộng 0.6*ATR(nến 59), vô hiệu thêm 0.25*ATR
    a59 = D(EXP['synthetic_scenarios_1h']['indicators']['atr14'][59])
    assert s['levels']['zone_low'] == str((BARS[56].high - D('0.6') * a59).quantize(D('0.01'), rounding='ROUND_FLOOR'))
    # đường đi: mọi mốc (trừ neo giá đóng) là đúng các mức trong levels
    lv = s['levels']
    assert {p['price'] for p in s['path'][1:]} <= {lv['trigger'], *lv['targets']}
    assert s['path'][0]['time'] == s['as_of'] and all(p['time'] > s['as_of'] for p in s['path'][1:])


@pytest.mark.parametrize('name,tf,tick,dec', [('real_btc_1h', '1h', '0.1', 1), ('real_doge_4h', '4h', '0.00001', 5)])
def test_real_candles_contract_and_determinism(name, tf, tick, dec):
    bars = load(name)
    kw = dict(symbol='X', timeframe=tf, tick_size=tick, price_decimals=dec)
    rows = replay(bars, **kw)
    assert rows == replay(bars, **kw)
    seen = {r.status for r in rows}
    for k in (100, 199, len(bars) - 1):
        s = analyze(bars[:k + 1], **kw)
        check(s)
        assert s == analyze(bars[:k + 1], **kw)
    assert 'insufficient_data' in seen and len(seen) >= 2  # in ra bảng trạng thái ở báo cáo, không khẳng định độ chính xác dự báo
