"""Finds the title and hero image of a web page, for the preview cards. The address comes from
a user, so nothing is fetched from a private or local address: every address is checked, the
connection goes to the address that was checked, and redirects are followed by hand."""

import http.client
import ipaddress
import json
import socket
import ssl
import subprocess
import tempfile
import time
from html.parser import HTMLParser
from urllib.parse import quote, unquote, urljoin, urlsplit

MAX_BYTES = 400_000
MAX_PDF = 8_000_000
MAX_REDIRECTS = 3
TIMEOUT = 4
KEPT = 600  # answers remembered, for an hour each
_cache = {}


def public_address(host, port):
    """An address for the host if all of its addresses are public, else None."""
    try:
        found = {info[4][0] for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)}
    except (socket.gaierror, UnicodeError):
        return None
    if not found or not all(ipaddress.ip_address(a).is_global for a in found):
        return None
    return sorted(found)[0]


def fetch(url, pdf=False, kind_wanted="html"):
    """The page at url (following redirects) as (text, final address), or for pdf=True the PDF as (bytes, final address); or None.
    Only the first part of a page is read."""
    for _ in range(MAX_REDIRECTS + 1):
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            return None
        port = parts.port or (443 if parts.scheme == "https" else 80)
        address = public_address(parts.hostname, port)
        if not address:
            return None
        sock = socket.create_connection((address, port), timeout=TIMEOUT)
        try:
            if parts.scheme == "https":
                sock = ssl.create_default_context().wrap_socket(sock, server_hostname=parts.hostname)
            conn = http.client.HTTPConnection(parts.hostname, port, timeout=TIMEOUT)
            conn.sock = sock
            path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
            conn.request("GET", path, headers={"Host": parts.netloc, "User-Agent": "Mozilla/5.0 (compatible; GoalShepherdPreview)",
                                               "Accept": "application/pdf" if pdf else ("application/json" if kind_wanted == "json" else "text/html"), "Connection": "close"})
            reply = conn.getresponse()
            if reply.status in (301, 302, 303, 307, 308) and reply.getheader("Location"):
                url = urljoin(url, reply.getheader("Location"))
                continue
            kind = reply.getheader("Content-Type") or ""
            if reply.status != 200 or ("pdf" not in kind if pdf else kind_wanted not in kind):
                return None
            if pdf:
                body = reply.read(MAX_PDF + 1)
                return (body, url) if len(body) <= MAX_PDF and body.startswith(b"%PDF") else None
            body = reply.read(MAX_BYTES)
            charset = reply.headers.get_content_charset() or "utf-8"
            return body.decode(charset, errors="replace"), url
        except (OSError, http.client.HTTPException, LookupError):
            return None
        finally:
            sock.close()
    return None


class Meta(HTMLParser):
    def __init__(self):
        super().__init__()
        self.image = self.title = self.page_title = None
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta":
            name = (a.get("property") or a.get("name") or "").lower()
            content = (a.get("content") or "").strip()
            if name in ("og:image", "og:image:url", "og:image:secure_url") and content and not self.image:
                self.image = content
            elif name == "twitter:image" and content and not getattr(self, "twitter", None):
                self.twitter = content
            elif name == "og:title" and content:
                self.title = self.title or content
        elif tag == "link" and "image_src" in (a.get("rel") or "").lower() and a.get("href"):
            self.link = a["href"]
        elif tag == "title":
            self.in_title = True

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.page_title = (self.page_title or "") + data


def find(url):
    """{"image": address or None, "title": text or None} for the page at url. A PDF's image is drawn from its first page."""
    if urlsplit(url).path.lower().endswith(".pdf"):
        name = unquote(urlsplit(url).path.rsplit("/", 1)[-1])
        return {"image": f"/api/preview-image?url={quote(url, safe='')}", "title": name}
    host = (urlsplit(url).hostname or "").removeprefix("www.").removeprefix("m.")
    if host in ("youtube.com", "youtu.be"):
        # YouTube's pages don't answer a server, but it tells a video's or playlist's title and picture on request.
        got = fetch("https://www.youtube.com/oembed?format=json&url=" + quote(url, safe=""), kind_wanted="json")
        try:
            data = json.loads(got[0]) if got else {}
        except ValueError:
            data = {}
        image = data.get("thumbnail_url")
        return {"image": image if isinstance(image, str) and image.startswith("https://") else None,
                "title": " ".join(str(data.get("title") or "").split())[:200] or None}
    got = fetch(url)
    if not got:
        return {"image": None, "title": None}
    html, final = got
    meta = Meta()
    try:
        meta.feed(html)
    except Exception:
        pass
    image = meta.image or getattr(meta, "twitter", None) or getattr(meta, "link", None)
    image = urljoin(final, image) if image else None
    if image and not image.startswith("https://"):
        image = None
    title = " ".join((meta.title or meta.page_title or "").split())[:200] or None
    return {"image": image, "title": title}


def preview(url):
    """find(url), remembered for an hour."""
    now = time.time()
    hit = _cache.get(url)
    if hit and now - hit[0] < 3600:
        return hit[1]
    answer = find(url)
    if len(_cache) >= KEPT:
        _cache.pop(next(iter(_cache)))
    _cache[url] = (now, answer)
    return answer


_pictures = {}


def first_page(url):
    """A PNG of the first page of the PDF at url, remembered for an hour; or None."""
    now = time.time()
    hit = _pictures.get(url)
    if hit and now - hit[0] < 3600:
        return hit[1]
    png = None
    got = fetch(url, pdf=True)
    if got:
        with tempfile.TemporaryDirectory() as folder:
            source, target = f"{folder}/in.pdf", f"{folder}/page"
            with open(source, "wb") as file:
                file.write(got[0])
            try:
                subprocess.run(["pdftoppm", "-png", "-f", "1", "-l", "1", "-singlefile", "-scale-to-x", "480", "-scale-to-y", "-1", source, target],
                               capture_output=True, timeout=15)
                with open(f"{target}.png", "rb") as picture:
                    png = picture.read()
            except (OSError, subprocess.SubprocessError):
                png = None
    if len(_pictures) >= 100:
        _pictures.pop(next(iter(_pictures)))
    _pictures[url] = (now, png)
    return png
