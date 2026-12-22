"""Tải tỷ giá tham chiếu hằng ngày của ECB (qua Frankfurter v2, providers=ecb) và ghi mốc neo cho nguồn giá MÔ PHỎNG 'fxsim'.

Chạy:  python scripts/fx_anchor.py [--out services/gateway/fx_anchor.json]
Một lần gọi mạng (thử lại 3 lần, timeout 15 giây). Lỗi thì KHÔNG ghi đè file cũ, thoát mã 1.

ECB chỉ công bố một lần mỗi ngày làm việc (khoảng 16:00 CET), đó là tỷ giá tham chiếu, KHÔNG phải giá liên ngân hàng thời gian thực.
Giá hiển thị cho khách là MÔ PHỎNG dao động quanh mốc neo này. Cặp chéo (EURJPY, GBPJPY, EURGBP) và cặp có USD đều tính từ bảng EUR-gốc:
giá BASEQUOTE = r[QUOTE] / r[BASE] (r[X] = số X đổi được từ 1 EUR, r[EUR] = 1).
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

URL = 'https://api.frankfurter.dev/v2/rates?providers=ecb&base=EUR&quotes='
SOURCE = 'ECB reference rates qua Frankfurter API v2 (providers=ecb); giá hiển thị là MÔ PHỎNG, không phải giá liên ngân hàng thời gian thực'
OUT = Path(__file__).resolve().parent.parent / 'services' / 'gateway' / 'fx_anchor.json'

# (symbol, base, quote, spread pip mô phỏng, hệ số biến động ‰ so với mức chuẩn 1000). Số lẻ giá: 5 chữ số, JPY 3 chữ số; 1 pip = 10 điểm (điểm = 1 tick).
# Hệ số biến động tối đa 1150 để giá mô phỏng không lệch quá ~0,64% so với neo (xem services/collector/fx_model.py).
# Spread lấy từ docs/finance/instrument_specs.json (mục fx.pairs.*.sim_spread_pips).
PAIRS = [
    ('EURUSD', 'EUR', 'USD', '1.0', 1000), ('GBPUSD', 'GBP', 'USD', '1.2', 1050), ('USDJPY', 'USD', 'JPY', '1.0', 1000),
    ('AUDUSD', 'AUD', 'USD', '1.2', 1100), ('USDCAD', 'USD', 'CAD', '1.5', 950), ('USDCHF', 'USD', 'CHF', '1.5', 900),
    ('NZDUSD', 'NZD', 'USD', '1.6', 1100), ('EURJPY', 'EUR', 'JPY', '1.8', 1100), ('GBPJPY', 'GBP', 'JPY', '2.5', 1150),
    ('EURGBP', 'EUR', 'GBP', '1.5', 600),
]
CURRENCIES = sorted({c for _, b, q, _, _ in PAIRS for c in (b, q)} - {'EUR'})


def decimals(quote: str) -> int:
    return 3 if quote == 'JPY' else 5


def http_get(url: str, timeout: float) -> str:
    req = urllib.request.Request(url, headers={'User-Agent': 'fx-anchor/1.0', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (URL cố định https)
        return r.read().decode('utf-8')


def fetch_ecb(get=http_get, sleep=time.sleep, retries: int = 3, timeout: float = 15.0) -> tuple[str, dict[str, Decimal]]:
    """Trả (ngày ECB, {tiền: số đổi từ 1 EUR}). Dữ liệu sai dạng, thiếu tiền hoặc lẫn nhiều ngày thì ném ValueError."""
    last: Exception | None = None
    for i in range(retries):
        try:
            return parse_ecb(get(URL + ','.join(CURRENCIES), timeout))
        except Exception as e:  # mạng lỗi hay dữ liệu hỏng đều thử lại
            last = e
            if i + 1 < retries:
                sleep(2 ** i)
    raise RuntimeError(f'không tải được tỷ giá ECB sau {retries} lần: {last!r}')


def parse_ecb(text: str) -> tuple[str, dict[str, Decimal]]:
    rows = json.loads(text)
    if not isinstance(rows, list) or not rows:
        raise ValueError('phản hồi không phải danh sách tỷ giá')
    dates, rates = set(), {'EUR': Decimal(1)}
    for r in rows:
        if r.get('base') != 'EUR':
            raise ValueError(f'base không phải EUR: {r!r}')
        v = Decimal(str(r['rate']))
        if not v.is_finite() or v <= 0:
            raise ValueError(f'tỷ giá không hợp lệ: {r!r}')
        dates.add(r['date'])
        rates[r['quote']] = v
    if len(dates) != 1:
        raise ValueError(f'dữ liệu lẫn nhiều ngày: {sorted(dates)}')
    missing = set(CURRENCIES) - set(rates)
    if missing:
        raise ValueError(f'thiếu tiền tệ: {sorted(missing)}')
    return dates.pop(), rates


def build(ecb_date: str, eur: dict[str, Decimal], fetched_at: str) -> dict:
    pairs = {}
    for sym, base, quote, spread, vol in PAIRS:
        dp = decimals(quote)
        rate = (eur[quote] / eur[base]).quantize(Decimal(1).scaleb(-dp), rounding=ROUND_HALF_UP)
        pairs[sym] = {'base': base, 'quote': quote, 'rate': format(rate, 'f'), 'decimals': dp, 'spread_pips': spread, 'vol_permille': vol}
    return {'source': SOURCE, 'ecb_date': ecb_date, 'fetched_at': fetched_at,
            'eur_rates': {k: format(v, 'f') for k, v in sorted(eur.items())}, 'pairs': pairs}


def write_atomic(path: Path, data: dict) -> None:
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    tmp.replace(path)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--out', type=Path, default=OUT)
    a = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding='utf-8')  # console Windows mặc định cp1252
    sys.stderr.reconfigure(encoding='utf-8')
    try:
        d, eur = fetch_ecb()
    except RuntimeError as e:
        print(e, file=sys.stderr)
        return 1
    data = build(d, eur, datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'))
    write_atomic(a.out, data)
    print(f'đã ghi {a.out}: ECB {d}, ' + ', '.join(f"{s}={p['rate']}" for s, p in data['pairs'].items()))
    return 0


if __name__ == '__main__':
    sys.exit(main())
