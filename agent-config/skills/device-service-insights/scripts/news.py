"""CoreGenie adaptation of lpx article-extract, wechat-article-spider and wechat-search."""
import os
import re
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urljoin, urlsplit

import requests
from bs4 import BeautifulSoup
from lxml import etree

SHANGHAI = timezone(timedelta(hours=8))
FEEDS = {
    "机器之心": "https://wechat2rss.xlab.app/feed/51e92aad2728acdd1fda7314be32b16639353001.xml",
    "量子位": "https://wechat2rss.xlab.app/feed/7131b577c61365cb47e81000738c10d872685908.xml",
}
WEB = {"www.leikeji.com", "www.qbitai.com", "www.cctime.com",
       "www.jiqizhixin.com", "www.news.cn", "mp.weixin.qq.com"}
REDFOX = "https://redfox.hk/story/api/gzh/search/hotArticle"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)


def request(url, host, *, params=None, payload=None, key=None):
    """Keep redirects on the original public host. Never forward an API credential."""
    for _ in range(4):
        parsed = urlsplit(url)
        if parsed.scheme != 'https' or parsed.netloc != host:
            raise ValueError("unexpected_url")
        headers = {"User-Agent": USER_AGENT, "Accept-Language": "zh-CN,zh;q=0.9"}
        if key:
            if url != REDFOX:
                raise ValueError("unexpected_api")
            headers["X-API-Key"] = key
        with requests.request("POST" if payload else "GET", url, params=params,
                              headers=headers, json=payload, allow_redirects=False,
                              stream=True, timeout=(6, 18)) as response:
            if response.is_redirect and not key:
                url = urljoin(url, response.headers["Location"])
                params = None
                continue
            if response.status_code != 200:
                raise ValueError(f"http_{response.status_code}")
            body = bytearray()
            # requests iter_content decodes gzip and deflate before HTML parsing.
            for chunk in response.iter_content(65536):
                body.extend(chunk)
                if len(body) > 10_000_000:
                    raise ValueError("response_too_large")
            if not body.strip():
                raise ValueError("empty_response")
            return bytes(body)
    raise ValueError("redirect_limit")


def text(node):
    return node.get_text(" ", strip=True) if node else ""


def window(body, offset):
    if offset < 0:
        raise ValueError("invalid_offset")
    end = min(len(body), offset + 4000)
    return {"text": body[offset:end], "length": len(body),
            "next_offset": end if end < len(body) else None}


def parse_article(url, html, offset=0):
    host = urlsplit(url).hostname
    doc = BeautifulSoup(html, "lxml")
    author, published = "", ""
    if host == "mp.weixin.qq.com":
        node = doc.select_one("#js_content, .rich_media_content")
        if node is None:
            if doc.find(string=re.compile("环境异常|完成验证|去验证")):
                return {"status": "verification_required"}
            return {"status": "no_article"}
        title = text(doc.select_one("#activity-name, .rich_media_title"))
        author = text(doc.select_one("#js_name, .rich_media_meta_nickname"))
        published = text(doc.select_one("#publish_time"))
        stamp = re.search(rb'var\s+(?:ct|create_time)\s*=\s*["\x27]?(\d{10})\b', html)
        if stamp:
            published = datetime.fromtimestamp(int(stamp[1]), SHANGHAI).date().isoformat()
    else:
        title = text(doc.title)
        node = doc.select_one(".article-content, .article-body, .article, article, #detail, .main-aticle")
        if node is None:
            return {"status": "no_article", "title": title[:150]}
        meta = doc.select_one('meta[property="article:published_time"], meta[name="pubdate"]')
        published = meta.get("content", "") if meta else text(doc.select_one("time, .time, .date"))
    for item in node.select("script, style, nav, footer, noscript, iframe, form, svg, aside"):
        item.decompose()
    body = node.get_text("\n", strip=True)
    if not published and host == "www.cctime.com":
        match = re.search(r"(20\d{2})年(\d{1,2})月(\d{1,2})日\s+\d+:\d+", text(doc)[:1500])
        if match:
            published = date(*map(int, match.groups())).isoformat()
    if not title or len(body) < 80 or "机器之心数据服务已上线" in body[:150]:
        return {"status": "no_article", "title": title[:150]}
    return {"status": "article", "url": url, "title": title, "account": author,
            "published": published[:50], **window(body, offset)}


def read(url, offset=0):
    parsed = urlsplit(url)
    if parsed.netloc not in WEB or parsed.path in ("", "/"):
        return {"status": "unsupported_url"}
    try:
        return parse_article(url, request(url, parsed.netloc), offset)
    except requests.RequestException as exc:
        return {"status": type(exc).__name__}
    except ValueError as exc:
        return {"status": str(exc)[:80]}


def wechat_link(url):
    return isinstance(url, str) and url.startswith(("https://mp.weixin.qq.com/s?",
                                                   "https://mp.weixin.qq.com/s/"))


def feed_items(account):
    url = FEEDS[account]
    root = etree.fromstring(request(url, "wechat2rss.xlab.app"),
                            parser=etree.XMLParser(resolve_entities=False, no_network=True))
    if root.findtext("channel/title", "").strip() != account:
        raise ValueError("feed_mismatch")
    for item in root.findall("channel/item"):
        link = item.findtext("link", "")
        if not wechat_link(link):
            continue
        dt = parsedate_to_datetime(item.findtext("pubDate", "")).astimezone(SHANGHAI)
        yield {"title": item.findtext("title", ""), "url": link, "account": account,
               "published": dt.date().isoformat(), "feed": url}, item.findtext("{*}encoded", "")


def read_feed(account, url, offset=0):
    """A subscription copy is a separate source, never a verified original."""
    if account not in FEEDS:
        return {"status": "feed_unavailable"}
    try:
        for row, raw in feed_items(account):
            if row["url"] == url:
                doc = BeautifulSoup(raw, "lxml")
                for el in doc.select("script,style,iframe"):
                    el.decompose()
                body = doc.get_text(" ", strip=True)
                if len(body) < 150:
                    return {"status": "summary_only"}
                return {"status": "feed_copy", **row, **window(body, offset)}
        return {"status": "not_in_recent_feed"}
    except (ValueError, TypeError, requests.RequestException, etree.XMLSyntaxError) as exc:
        return {"status": "feed_error", "reason": type(exc).__name__}


def redfox(keyword, start, end):
    import json
    key = os.getenv("REDFOX_API_KEY")
    if not key:
        return "not_configured", []
    payload = {"keyword": keyword, "startDate": start, "endDate": end,
               "source": "公众号爆款文章洞察-SkillHub"}
    result = json.loads(request(REDFOX, "redfox.hk", payload=payload, key=key))
    if result.get("code") != 2000:
        return "api_error", []
    rows = [{"title": item.get("title"), "account": item.get("author"),
             "url": item["url"], "published": str(item.get("publicTime") or "")[:10]}
            for item in result["data"]["articles"] if wechat_link(item.get("url"))]
    return "ok", rows


def search(account, start, end, terms=()):
    """Inclusive YYYY-MM-DD. One account at a time. No automatic date expansion."""
    begin, finish = date.fromisoformat(start), date.fromisoformat(end)
    if finish < begin or not account.strip() or isinstance(terms, str):
        raise ValueError("invalid_query")
    statuses, found = {}, {}
    def add(row, source):
        if (row.get("account") or "").strip().casefold() != account.strip().casefold():
            return
        if not (start <= row["published"] <= end) or not row["title"]:
            return
        if terms and not any(term.casefold() in row["title"].casefold() for term in terms):
            return
        found[row["url"]] = {**row, "via": source}
    try:
        statuses["redfox"], rows = redfox(account, start, end)
        for row in rows:
            add(row, "redfox")
    except (requests.RequestException, ValueError, KeyError, TypeError, AttributeError) as exc:
        statuses["redfox"] = type(exc).__name__
    if account in FEEDS:
        try:
            items = [row for row, _ in feed_items(account)]
            statuses["recent_feed"] = {"count": len(items),
                "oldest": min((row["published"] for row in items), default=None)}
            for row in items:
                add(row, "recent_feed")
        except (ValueError, TypeError, requests.RequestException, etree.XMLSyntaxError) as exc:
            statuses["recent_feed"] = type(exc).__name__
    if not found:
        try:
            raw = request("https://weixin.sogou.com/weixin", "weixin.sogou.com",
                          params={"type": "2", "query": account + " " + " ".join(terms)})
            doc = BeautifulSoup(raw, "lxml")
            hits = doc.select(".news-list li")
            statuses["sogou"] = "results" if hits else "no_readable_results"
            for hit in hits:
                tag = hit.select_one("h3 a[href]")
                stamp = hit.select_one("[t]")
                if not tag or not wechat_link(tag["href"]) or not stamp:
                    continue
                published = datetime.fromtimestamp(int(stamp["t"]), SHANGHAI)
                add({"account": text(hit.select_one(".account, .all-time-y2")),
                     "url": tag["href"], "title": text(tag),
                     "published": published.date().isoformat()}, "sogou")
        except (requests.RequestException, ValueError, OverflowError) as exc:
            statuses["sogou"] = str(exc) if type(exc) is ValueError and str(exc) == "empty_response" else type(exc).__name__
    return {"channels": statuses, "candidates": sorted(found.values(),
            key=lambda row: row["published"], reverse=True)[:20]}
