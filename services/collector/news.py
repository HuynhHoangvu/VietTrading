"""Tin tức vĩ mô: RSS công khai (Fed, ECB, BEA) và lịch kinh tế công khai (Forex Factory XML, không chính thức).
Chỉ lưu tiêu đề, tóm tắt ngắn, nguồn, link gốc. Chống trùng bằng hash. Một nguồn lỗi không làm sập các nguồn khác.
BLS chặn client tự động (403), KHÔNG vượt chặn: không dùng."""
from __future__ import annotations

import hashlib
import html
import json
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

import requests

UA = 'Mozilla/5.0 (compatible; viettrading-news/1.0)'
RSS = {  # nguồn -> URL
    'fed': 'https://www.federalreserve.gov/feeds/press_all.xml',
    'ecb': 'https://www.ecb.europa.eu/rss/press.html',
    'bea': 'https://www.bea.gov/rss/rss.xml',
}
CALENDAR = 'https://nfs.faireconomy.media/ff_calendar_thisweek.xml'
_TAG = re.compile(r'<[^>]+>')


def clean(s: str | None, n: int) -> str | None:
    if not s:
        return None
    s = re.sub(r'\s+', ' ', html.unescape(_TAG.sub(' ', s))).strip()
    return s[:n] or None


def _hash(*parts: str) -> str:
    return hashlib.sha256('|'.join(parts).encode()).hexdigest()


def _naive_utc(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc).replace(tzinfo=None) if dt.tzinfo else dt


def parse_rss(source: str, xml: bytes) -> list[dict]:
    root = ET.fromstring(xml.lstrip(b'\xef\xbb\xbf'))
    out = []
    for it in root.iter('item'):
        title, link = clean(it.findtext('title'), 300), (it.findtext('link') or '').strip()[:500] or None
        pub = it.findtext('pubDate')
        if not title or not pub:
            continue
        try:
            at = _naive_utc(parsedate_to_datetime(pub.strip()))
        except (TypeError, ValueError):
            continue
        out.append(dict(kind='headline', source=source, title=title, summary=clean(it.findtext('description'), 500), url=link,
                        published_at=at, country=None, impact=None, forecast=None, previous=None,
                        hash=_hash(source, link or title, title)))
    return out


def parse_calendar(xml: bytes) -> list[dict]:
    """Mỗi sự kiện: ngày giờ UTC (nguồn đã trả theo giờ UTC), mức tác động (High/Medium/Low), dự báo và kỳ trước."""
    root = ET.fromstring(xml)
    out = []
    for ev in root.iter('event'):
        title, country = clean(ev.findtext('title'), 300), clean(ev.findtext('country'), 8)
        d, t = (ev.findtext('date') or '').strip(), (ev.findtext('time') or '').strip()
        if not title or not d:
            continue
        try:
            at = datetime.strptime(f'{d} {t}', '%m-%d-%Y %I:%M%p') if t and t[0].isdigit() else datetime.strptime(d, '%m-%d-%Y')
        except ValueError:
            continue
        out.append(dict(kind='event', source='calendar', title=title, summary=None, url=clean(ev.findtext('url'), 500), published_at=at,
                        country=country, impact=clean(ev.findtext('impact'), 8), forecast=clean(ev.findtext('forecast'), 32),
                        previous=clean(ev.findtext('previous'), 32), hash=_hash('calendar', country or '', title, at.isoformat())))
    return out


def fetch(url: str, timeout: int = 20) -> bytes:
    r = requests.get(url, headers={'User-Agent': UA}, timeout=timeout)
    r.raise_for_status()
    return r.content


def collect(getter=fetch) -> tuple[list[dict], dict]:
    """Trả (các mục, lỗi theo nguồn). Nguồn lỗi chỉ ghi vào errors."""
    items, errors = [], {}
    for src, url in RSS.items():
        try:
            items += parse_rss(src, getter(url))
        except Exception as e:  # noqa: BLE001 - một nguồn hỏng không dừng nguồn khác
            errors[src] = type(e).__name__
    try:
        items += parse_calendar(getter(CALENDAR))
    except Exception as e:  # noqa: BLE001
        errors['calendar'] = type(e).__name__
    return items, errors


_INS = ('INSERT IGNORE INTO news_items (kind,source,title,summary,url,published_at,country,impact,forecast,previous,hash) '
        'VALUES (%(kind)s,%(source)s,%(title)s,%(summary)s,%(url)s,%(published_at)s,%(country)s,%(impact)s,%(forecast)s,%(previous)s,%(hash)s)')


def store(conn, items: list[dict]) -> list[dict]:
    """Ghi mục mới (bỏ qua trùng hash); trả các mục vừa thêm thật."""
    fresh = []
    with conn.cursor() as cur:
        for it in items:
            if cur.execute(_INS, it) == 1:
                fresh.append(it)
    conn.commit()
    return fresh


def publish(rdb, fresh: list[dict]) -> None:
    """Đẩy tối đa 20 mục mới nhất qua Redis cho gateway (kênh news:new). Lỗi Redis không làm mất tin đã lưu."""
    for it in sorted(fresh, key=lambda x: x['published_at'], reverse=True)[:20]:
        try:
            rdb.publish('news:new', json.dumps({'v': 1, 'type': 'news.new', 'kind': it['kind'], 'source': it['source'], 'title': it['title'],
                                                'url': it['url'], 'published_at': it['published_at'].isoformat() + 'Z'}))
        except Exception:  # noqa: BLE001
            return
