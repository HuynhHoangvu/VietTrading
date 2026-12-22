"""scripts/fx_anchor.py: không gọi mạng (tiêm hàm get giả)."""
import json
from decimal import Decimal as Dc

import pytest

from scripts import fx_anchor as fa

ROWS = [{'date': '2026-12-21', 'base': 'EUR', 'quote': q, 'rate': r} for q, r in
        {'USD': 1.1, 'GBP': 0.8, 'JPY': 160, 'AUD': 1.6, 'CAD': 1.5, 'CHF': 0.95, 'NZD': 1.8}.items()]


def body(rows=ROWS):
    return json.dumps(rows)


def test_parse_ok_and_url_asks_ecb_only():
    d, r = fa.parse_ecb(body())
    assert d == '2026-12-21' and r['EUR'] == 1 and r['JPY'] == Dc('160')
    assert 'providers=ecb' in fa.URL and 'base=EUR' in fa.URL


@pytest.mark.parametrize('bad', [
    '[]', '{}', 'xx',
    json.dumps([dict(ROWS[0], base='USD')] + ROWS[1:]),                 # base sai
    json.dumps([dict(ROWS[0], date='2026-12-20')] + ROWS[1:]),          # lẫn hai ngày
    json.dumps(ROWS[:-1]),                                               # thiếu NZD
    json.dumps([dict(ROWS[0], rate=0)] + ROWS[1:]),                      # tỷ giá không dương
])
def test_parse_rejects_bad(bad):
    with pytest.raises(Exception):
        fa.parse_ecb(bad)


def test_pairs_by_hand():
    # r: USD 1.1, GBP 0.8, JPY 160 (đổi từ 1 EUR). EURUSD 1.1; GBPUSD 1.1/0.8 = 1.375; USDJPY 160/1.1 = 145.4545.. -> 145.455;
    # EURJPY 160; GBPJPY 160/0.8 = 200; EURGBP 0.8; USDCAD 1.5/1.1 = 1.363636.. -> 1.36364
    d, r = fa.parse_ecb(body())
    p = fa.build(d, r, '2026-12-22T00:00:00Z')['pairs']
    assert {k: v['rate'] for k, v in p.items()} == {
        'EURUSD': '1.10000', 'GBPUSD': '1.37500', 'USDJPY': '145.455', 'AUDUSD': '0.68750', 'USDCAD': '1.36364', 'USDCHF': '0.86364',
        'NZDUSD': '0.61111', 'EURJPY': '160.000', 'GBPJPY': '200.000', 'EURGBP': '0.80000'}
    assert p['USDJPY']['decimals'] == 3 and p['EURUSD']['decimals'] == 5 and p['EURUSD']['spread_pips'] == '1.0'


def test_retry_then_ok_and_gives_up():
    calls, sleeps = [], []

    def flaky(url, timeout):
        calls.append(timeout)
        if len(calls) < 3:
            raise OSError('mạng lỗi')
        return body()
    assert fa.fetch_ecb(flaky, sleeps.append)[0] == '2026-12-21' and len(calls) == 3 and sleeps == [1, 2]
    with pytest.raises(RuntimeError, match='sau 3 lần'):
        fa.fetch_ecb(lambda u, t: (_ for _ in ()).throw(OSError('x')), lambda s: None)


def test_main_writes_file_and_keeps_old_on_failure(tmp_path, monkeypatch):
    out = tmp_path / 'a.json'
    monkeypatch.setattr(fa, 'fetch_ecb', lambda: fa.parse_ecb(body()))
    assert fa.main(['--out', str(out)]) == 0
    data = json.loads(out.read_text(encoding='utf-8'))
    assert data['ecb_date'] == '2026-12-21' and len(data['pairs']) == 10 and 'MÔ PHỎNG' in data['source']
    old = out.read_text(encoding='utf-8')
    monkeypatch.setattr(fa, 'fetch_ecb', lambda: (_ for _ in ()).throw(RuntimeError('hết mạng')))
    assert fa.main(['--out', str(out)]) == 1 and out.read_text(encoding='utf-8') == old
