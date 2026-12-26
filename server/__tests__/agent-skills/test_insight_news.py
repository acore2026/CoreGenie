"""Offline regression checks for the device-service-insights sandbox helper."""
import importlib.util
import os
import unittest
from pathlib import Path
from unittest.mock import patch

source = Path(__file__).resolve().parents[3] / "agent-config/skills/device-service-insights/scripts/news.py"
spec = importlib.util.spec_from_file_location("news", source)
news = importlib.util.module_from_spec(spec)
spec.loader.exec_module(news)


class NewsTest(unittest.TestCase):
    def test_wechat(self):
        link = "https://mp.weixin.qq.com/s/article"
        html = ('<h1 id="activity-name">Title</h1><div id="js_name">human five</div>'
                '<script>var ct = "1767323898";</script>'
                '<div id="js_content"><script>ignore</script>' + 'a'*4100 + '</div>')
        item = news.parse_article(link, html.encode())
        self.assertEqual(item['account'], 'human five')
        self.assertEqual(item['published'], '2026-01-02')
        self.assertEqual(item['next_offset'], 4000)
        self.assertEqual(item['length'], 4100)
        self.assertEqual(news.parse_article(link, '<p>环境异常</p>')['status'],
                         'verification_required')

    def test_no_false_body_or_offsite(self):
        self.assertEqual(news.read('https://www.leikeji.com.example.org/x')['status'], 'unsupported_url')
        item = news.parse_article("https://www.jiqizhixin.com/articles/abc",
                                  b"<title>Article</title><div>Login</div>")
        self.assertEqual(item['status'], 'no_article')
        with self.assertRaises(ValueError):
            news.request("https://example.org/", "redfox.hk", key="fake")

    def test_feed_is_not_original(self):
        link = 'https://mp.weixin.qq.com/s/test'
        row = {'title': '机器人', 'account': '机器之心', 'published': '2026-12-21', 'url': link}
        items = [(row, '<p>' + 'x'*200 + '</p>')]
        with patch.dict(os.environ, {}, clear=True), patch.object(news, 'feed_items', return_value=items):
            result = news.search('机器之心', '2026-12-21', '2026-12-21', ['机器人'])
            self.assertEqual(result['channels']['redfox'], 'not_configured')
            self.assertEqual(result['candidates'][0]['url'], link)
            self.assertEqual(news.read_feed('机器之心', link)['status'], 'feed_copy')

    def test_filter_and_empty_response(self):
        base = {'title': '机器人','published': '2026-12-15', 'account': '雷科技'}
        rows = [dict(base, url='a'), dict(base, url='b', account='其他'),
                dict(base, url='c', published='2026-12-14')]
        with patch.object(news, 'redfox', return_value=('ok', rows)), patch.object(
                news, 'request', side_effect=ValueError('empty_response')):
            result = news.search("雷科技", "2026-12-15", "2026-12-16", ["机器人"])
            self.assertEqual([r['url'] for r in result['candidates']], ['a'])
            result = news.search("雷科技", "2026-12-15", "2026-12-16", ["手表"])
            self.assertEqual(result["channels"]["sogou"], "empty_response")
            self.assertEqual(result["candidates"], [])


if __name__ == '__main__':
    unittest.main()
