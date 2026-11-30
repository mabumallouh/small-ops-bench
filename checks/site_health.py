"""Verify every first-party production page and its declared local assets."""

import argparse
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
from xml.etree import ElementTree


DOCS = Path(__file__).resolve().parents[1] / "docs"
SITE = "https://mabumallouh.github.io/small-ops-bench/"
ROOT_PATH = urlsplit(SITE).path


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.policy = ""
        self.assets = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta" and attrs.get("http-equiv", "").lower() == "content-security-policy":
            self.policy = attrs.get("content", "")
        if tag == "script" and "src" in attrs:
            self.assets.append((attrs["src"], "javascript"))
        if tag == "link" and attrs.get("rel") == "stylesheet" and "href" in attrs:
            self.assets.append((attrs["href"], "text/css"))


def local_path(url):
    parts = urlsplit(url)
    if (parts.scheme, parts.netloc) != ("https", urlsplit(SITE).netloc) or not parts.path.startswith(ROOT_PATH):
        raise ValueError(f"Outside production site: {url}")
    if parts.query or parts.fragment:
        raise ValueError(f"Unexpected query or fragment: {url}")
    relative = unquote(parts.path[len(ROOT_PATH):])
    if relative == "" or relative.endswith("/"):
        relative += "index.html"
    path = (DOCS / relative).resolve()
    if not path.is_relative_to(DOCS.resolve()):
        raise ValueError(f"Outside site directory: {url}")
    return path


def verify(local):
    opener = build_opener(NoRedirect())
    checked_assets = set()

    def content(url, content_type):
        path = local_path(url)
        if local:
            body = path.read_bytes()
        else:
            with opener.open(url, timeout=15) as result:
                actual_type = result.headers.get_content_type()
                if content_type not in actual_type or result.status != 200:
                    raise ValueError(f"Unexpected status or content type ({result.status}, {actual_type}): {url}")
                body = result.read(2_000_001)
        if not body or len(body) > 2_000_000:
            raise ValueError(f"Unexpected file size: {url}")
        return body

    sitemap = ElementTree.fromstring(content(SITE + "sitemap.xml", "xml"))
    locations = [node.text for node in sitemap.findall(".//{*}loc")]
    if SITE not in locations or len(locations) < 5 or len(locations) != len(set(locations)):
        raise ValueError("Sitemap is missing the catalog or product pages or contains duplicates")
    for location in locations:
        parser = Page()
        parser.feed(content(location, "text/html").decode("utf-8"))
        if "connect-src 'none'" not in parser.policy or not parser.assets:
            raise ValueError(f"Missing private browser policy or declared assets: {location}")
        for target, kind in parser.assets:
            asset = urljoin(location, target)
            if asset not in checked_assets:
                content(asset, kind)
                checked_assets.add(asset)
        print(f"OK {location}")
    print(f"Verified {len(locations)} pages and {len(checked_assets)} assets.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local", action="store_true", help="Check the files on disk before deploying")
    try:
        verify(parser.parse_args().local)
    except (OSError, ValueError, ElementTree.ParseError) as error:
        print(f"Site health: {error}", file=sys.stderr)
        sys.exit(1)
