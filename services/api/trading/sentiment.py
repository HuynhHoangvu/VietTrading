"""GET /v1/market/sentiment: chỉ số Sợ hãi và Tham lam của thị trường CRYPTO (alternative.me, API công khai, không khoá).
Một giá trị 0-100 cho cả thị trường, không phải của từng hợp đồng và không phải của hàng hoá. Chỉ số cập nhật một lần mỗi ngày.
Cache Redis theo time_until_update (tối đa 6 giờ); lỗi thì trả bản cũ kèm stale=true (tối đa 7 ngày), không có thì 503. Không bịa số."""
from __future__ import annotations

import json
import logging
import urllib.request
from datetime import datetime, timezone

from services.api.core.errors import ApiError

log = logging.getLogger('sentiment')
URL = 'https://api.alternative.me/fng/?limit=30'
KEY = 'mkt:fng'
MAX_FRESH_S, MAX_STALE_S = 6 * 3600, 7 * 86400
VI = {'Extreme Fear': 'Cực kỳ sợ hãi', 'Fear': 'Sợ hãi', 'Neutral': 'Trung lập', 'Greed': 'Tham lam', 'Extreme Greed': 'Cực kỳ tham lam'}
SOURCE = 'alternative.me (Crypto Fear & Greed Index): chỉ số của thị trường crypto, một giá trị cho cả thị trường'


def http_get(url: str = URL, timeout: float = 4.0) -> dict:
    if url != URL:
        raise ValueError('URL ngoài whitelist')
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'finalbottrade-demo/0.1'}, method='GET'), timeout=timeout) as r:  # noqa: S310
        return json.loads(r.read())


def _iso(ts: int) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def parse(payload: dict) -> dict:
    rows = payload['data']
    if not rows:
        raise ValueError('rỗng')
    hist = []
    for r in rows:
        v = int(r['value'])
        if not 0 <= v <= 100 or r['value_classification'] not in VI:
            raise ValueError('giá trị lạ')
        hist.append({'time': _iso(int(r['timestamp'])), 'value': v, 'classification': r['value_classification'],
                     'classification_vi': VI[r['value_classification']]})
    hist.sort(key=lambda h: h['time'], reverse=True)  # mới nhất trước
    return {'history': hist, 'until_update': int(rows[0].get('time_until_update') or 3600)}


def get(state, now: int, http=None) -> dict:
    r = state.redis
    raw = r.get(KEY)
    hit = json.loads(raw) if raw else None
    if hit and now < hit['fresh_until']:
        stale = False
    else:
        try:
            data = parse((http or getattr(state, 'fng_http', None) or http_get)())
            hit = {'at': now, 'fresh_until': now + min(max(data['until_update'], 60), MAX_FRESH_S) * 1000, 'data': data}
            r.set(KEY, json.dumps(hit), ex=MAX_STALE_S)
            stale = False
        except Exception as e:
            log.warning('FNG lỗi: %s', type(e).__name__)
            if not hit:
                raise ApiError(503, 'dependency_unavailable', 'Không lấy được chỉ số Sợ hãi và Tham lam.')
            stale = True
    h = hit['data']['history']
    cur = h[0]
    return {'value': cur['value'], 'classification': cur['classification'], 'classification_vi': cur['classification_vi'], 'as_of': cur['time'],
            'history': h, 'source': SOURCE, 'scope': 'crypto', 'stale': stale, 'fetched_at': hit['at']}
