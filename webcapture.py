"""Web pages as thoughts: fetching and extracting text, checking a page is still there and unchanged,
and keeping copies in the Wayback Machine. Uses only the standard library (urllib and html.parser)."""

from html.parser import HTMLParser
import hashlib
import json
import re
import threading
import urllib.parse
import urllib.request

from store import LOCK, _ctx, config, current_ws, is_locked, load, now, save
from model import make_thought


class TextExtractor(HTMLParser):
    """Collects a page's title and readable text, skipping scripts, styles, navigation and forms."""
    BLOCK = {"p", "div", "br", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "section", "article", "blockquote", "pre"}
    SKIP = {"script", "style", "noscript", "svg", "nav", "footer", "header", "form"}

    def __init__(self):
        super().__init__()
        self.parts, self.title, self._skip, self._in_title = [], "", 0, False

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self._skip += 1
        if tag == "title":
            self._in_title = True
        if tag in self.BLOCK:
            self.parts.append("\n\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self._skip:
            self._skip -= 1
        if tag == "title":
            self._in_title = False
        if tag in self.BLOCK:
            self.parts.append("\n\n")

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif not self._skip:
            self.parts.append(data)


def html_to_text(raw):
    """A page's (title, text), its text as paragraphs separated by blank lines."""
    p = TextExtractor()
    p.feed(raw)
    text = "".join(p.parts)
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    paras = [re.sub(r"\s*\n\s*", " ", x).strip() for x in re.split(r"\n\s*\n", text)]
    paras = [x for x in paras if len(x) > 1]
    return p.title.strip(), "\n\n".join(paras)


def fetch_url(url, timeout=None):
    """Download a page as text, with the configured user agent, timeout and size limit."""
    cfg = config()
    req = urllib.request.Request(url, headers={"User-Agent": cfg.get("userAgent", "Infolink/1.0")})
    with urllib.request.urlopen(req, timeout=timeout or cfg.get("fetchTimeoutSeconds", 15)) as r:
        raw = r.read(cfg.get("fetchMaxBytes", 3_000_000))
        charset = r.headers.get_content_charset() or "utf-8"
        return raw.decode(charset, errors="replace")


def norm(s):
    """Text with whitespace collapsed and lower-cased, for comparing."""
    return re.sub(r"\s+", " ", s or "").strip().lower()


def sha(text):
    """A fingerprint of text, to tell whether a page has changed since it was captured."""
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


WAYBACK = "https://web.archive.org"


def wayback_calendar(url):
    """The Wayback Machine's list of every copy it has of a page."""
    return f"{WAYBACK}/web/*/{url}"


def wayback_lookup(url):
    """The Archive's closest existing copy of a page, or None."""
    api = "https://archive.org/wayback/available?url=" + urllib.parse.quote(url, safe="")
    try:
        snap = json.loads(fetch_url(api, timeout=12)).get("archived_snapshots", {}).get("closest")
        if snap and snap.get("available"):
            return {"url": snap["url"].replace("http://", "https://", 1), "timestamp": snap.get("timestamp", ""), "state": "archived"}
    except Exception:
        pass
    return None


def set_archive(tid, archive):
    """Record what the Wayback Machine said about a page. Skipped if Infolink was locked while it ran."""
    if is_locked():
        return
    with LOCK:
        pages = load("pages")
        if tid in pages:
            pages[tid]["archive"] = archive
            save("pages", pages)


def wayback_save_async(tid, url):
    """Ask the Wayback Machine to save the page now. This can take a minute, so it runs in the background."""
    ws = current_ws()

    def run():
        _ctx.ws = ws
        result, err = None, ""
        try:
            req = urllib.request.Request(f"{WAYBACK}/save/{url}", headers={"User-Agent": config().get("userAgent", "Infolink/1.0")})
            with urllib.request.urlopen(req, timeout=config().get("archiveTimeoutSeconds", 120)) as r:
                m = re.search(r"/web/(\d{14})/", r.geturl())
            if m:
                result = {"url": f"{WAYBACK}/web/{m.group(1)}/{url}", "timestamp": m.group(1), "state": "archived"}
        except Exception as e:
            err = str(e)[:200]
        result = result or wayback_lookup(url) or {"url": wayback_calendar(url), "state": "failed", "error": err}
        set_archive(tid, result)
    threading.Thread(target=run, daemon=True).start()


def capture(url):
    """Fetch a page and make a Frontier thought for it, with its page record (fingerprint, archive). Not saved."""
    try:
        title, text = html_to_text(fetch_url(url))
        status = "live"
    except Exception:
        title, text, status = "", "", "gone"   # still worth keeping: the Archive may have it
    t = make_thought("web", title or url, "", zone="frontier", url=url)
    found = wayback_lookup(url)
    page = {"captured": now(), "hash": sha(text) if text else None, "status": status, "checked": now(), "checks": [],
            "archive": dict(found or {"url": wayback_calendar(url)}, state="requested")}
    return t, page


def health_check(thought_id):
    """Fetch a captured page again and compare: live (unchanged), drifted (changed) or gone."""
    with LOCK:
        thoughts, pages = load("thoughts"), load("pages")
    t = thoughts.get(thought_id)
    if not t or not t.get("url"):
        raise ValueError("Not a web thought")
    page = pages.get(thought_id, {"captured": t["created"], "hash": None, "checks": []})
    try:
        _, live = html_to_text(fetch_url(t["url"]))
        if not page.get("hash"):
            page["hash"] = sha(live)
        status = "live" if sha(live) == page["hash"] else "drifted"
        page.pop("error", None)
    except Exception as e:  # network errors, 404s, timeouts
        status = "gone"
        page["error"] = str(e)[:200]
    page.update(status=status, checked=now())
    page["checks"] = (page.get("checks", []) + [{"at": now(), "status": status}])[-50:]
    arch = page.get("archive") or {}
    if arch.get("state") != "archived":
        page["archive"] = wayback_lookup(t["url"]) or dict(arch, url=arch.get("url") or wayback_calendar(t["url"]))
    with LOCK:
        pages = load("pages")
        pages[thought_id] = page
        save("pages", pages)
    return {"status": status, "checked": page["checked"], "archive": page.get("archive")}
