from datetime import datetime

from services.collector import news

RSS = b'''<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>Fed holds rates</title><link>https://x.test/a</link><pubDate>Wed, 17 Dec 2026 19:00:00 GMT</pubDate><description>&lt;p&gt;Committee &amp;amp; vote&lt;/p&gt;</description></item>
<item><title>Khong ngay</title><link>https://x.test/b</link></item>
</channel></rss>'''
CAL = b'''<?xml version="1.0"?><weeklyevents>
<event><title>CPI m/m</title><country>USD</country><date><![CDATA[12-22-2026]]></date><time><![CDATA[1:30pm]]></time><impact><![CDATA[High]]></impact><forecast>0.3%</forecast><previous>0.2%</previous></event>
<event><title>Bank Holiday</title><country>JPY</country><date><![CDATA[12-23-2026]]></date><time><![CDATA[All Day]]></time><impact>Holiday</impact></event>
<event><title>Hong</title><date>sai</date></event>
</weeklyevents>'''


def test_parse_rss_cleans_html_and_skips_undated():
    a, = news.parse_rss('fed', RSS)
    assert a['title'] == 'Fed holds rates' and a['summary'] == 'Committee & vote'
    assert a['published_at'] == datetime(2026, 12, 17, 19, 0) and len(a['hash']) == 64


def test_parse_calendar_times_and_all_day():
    cpi, hol = news.parse_calendar(CAL)
    assert cpi['published_at'] == datetime(2026, 12, 22, 13, 30) and cpi['impact'] == 'High' and cpi['forecast'] == '0.3%'
    assert hol['published_at'] == datetime(2026, 12, 23, 0, 0)


def test_collect_survives_one_source_failing():
    def getter(url):
        if 'ecb' in url or 'bea' in url:
            raise OSError('down')
        return CAL if 'faireconomy' in url else RSS
    items, errors = news.collect(getter)
    assert sorted(errors) == ['bea', 'ecb'] and {i['source'] for i in items} == {'fed', 'calendar'}


def test_hash_stable_across_runs():
    assert news.parse_rss('fed', RSS)[0]['hash'] == news.parse_rss('fed', RSS)[0]['hash']
