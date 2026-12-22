"""GET /v1/news: lọc theo loại/nguồn/mức tác động, sự kiện sắp tới sắp tăng dần, cần đăng nhập. MySQL thật."""
from datetime import datetime, timedelta

from sqlalchemy import text

from test_api_crm_env import bearer, check, infra, make_client, world  # noqa: F401


def seed(eng):
    now = datetime.utcnow()
    rows = [('headline', 'fed', 'Fed statement', now - timedelta(hours=2), None, None), ('headline', 'ecb', 'ECB press', now - timedelta(hours=1), None, None),
            ('event', 'calendar', 'CPI', now + timedelta(hours=5), 'USD', 'High'), ('event', 'calendar', 'GDP', now + timedelta(hours=2), 'EUR', 'Low'),
            ('event', 'calendar', 'Old NFP', now - timedelta(days=1), 'USD', 'High')]
    with eng.begin() as c:
        c.execute(text('DELETE FROM news_items'))
        for i, (k, s, t, at, ctry, imp) in enumerate(rows):
            c.execute(text('INSERT INTO news_items (kind,source,title,published_at,country,impact,hash) VALUES (:k,:s,:t,:a,:c,:i,:h)'),
                      {'k': k, 's': s, 't': t, 'a': at, 'c': ctry, 'i': imp, 'h': f'{i:064d}'})


def test_news_filters_and_order(make_client, world):
    tc, eng = make_client(), world['engine']
    seed(eng)
    assert tc.get('/v1/news').status_code == 401
    h = bearer(tc, 'c1')
    r = tc.get('/v1/news', headers=h).json()
    assert r['total'] == 5 and r['items'][0]['title'] == 'CPI'  # mới nhất theo published_at
    heads = tc.get('/v1/news?kind=headline', headers=h).json()
    assert [i['source'] for i in heads['items']] == ['ecb', 'fed']
    up = tc.get('/v1/news?upcoming=true', headers=h).json()
    assert [i['title'] for i in up['items']] == ['GDP', 'CPI']  # chỉ tương lai, tăng dần
    hi = tc.get('/v1/news?impact=High&upcoming=true', headers=h).json()
    assert [i['title'] for i in hi['items']] == ['CPI'] and hi['items'][0]['country'] == 'USD'
    assert tc.get('/v1/news?kind=bad', headers=h).status_code == 422
    assert tc.get('/v1/news?impact=bad', headers=h).status_code == 422
