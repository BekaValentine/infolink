"""The web clipper: what the clipper bookmarklets send, turned into thoughts.

There are two bookmarklets. The Infolink clipper (static/clipper.js) adds a toolbar for queueing passages and
media; Capture page (static/capture.js) has no toolbar and just saves the page you're on.

The bookmarklet (static/clipper.js) runs inside any web page. You queue passages of text and pictures, sound
or video from the page, then send them. It opens the clip window (static/clip.html, served at /clip) and hands
it the queue with postMessage; the window posts it to /api/clip. On sites that cut a new window off from the
page that opened it, the bookmarklet submits a form to /clip instead. Either way save_clip() below does the
work, in the workspace opened last.

Capture page opens the clip window at /clip#capture=1&url=…&title=…&token=… and the window saves that. The
details ride in the #fragment, which browsers never send to a server, and the window wipes it from its address
as soon as it has read it. Needing no opener and no form, this works on every site that lets a pop-up open.

What a clip becomes (with nothing queued and no note, a clip is just the page):
  the page       a web thought in the Frontier (the one you already have for that address, if any)
  each passage   a note in the Frontier holding the quote; its "source" records the page, the nearest heading,
                 and a link that scrolls the page to the passage (a #:~:text= fragment)
  each picture,  an image, video or audio thought in the Frontier with the file in media/; a video or audio
  sound, video   clip's in and out points become a time anchor on its link to the page. Files the browser
                 could read are sent with the clip; others are fetched here. Streams with no file to fetch
                 (YouTube and the like) become a note with a link instead.
  your note      a note in the Vault, linked to the page as Related
Each passage and file is linked to the page as a Part of it.

Every clip carries the clip token from config.json (made on first use, and built into the bookmarklet on the
Guide page), so other web pages can't write into Infolink through these addresses.
"""

import base64
import binascii
import hmac
import mimetypes
import os
import re
import secrets
import urllib.parse
import urllib.request
import uuid

from store import CONFIG_PATH, LOCK, Locked, check_unlocked, config, is_locked, current_ws, load, new_id, now, safe_name, save, write_json, ws_meta, ws_path
from model import make_thought, scan_suggestions
from webcapture import wayback_calendar, wayback_save_async


KINDS = ("image", "video", "audio")


def clip_token():
    """The secret that clips must carry. Made the first time it's needed and kept in config.json."""
    with LOCK:
        cfg = config()
        if not cfg.get("clipToken"):
            cfg["clipToken"] = secrets.token_urlsafe(18)
            if not is_locked():
                write_json(CONFIG_PATH, cfg)
        return cfg["clipToken"]


def check_token(token):
    if not isinstance(token, str) or not hmac.compare_digest(token, clip_token()):
        raise PermissionError("This clipper isn't Infolink's current one. Get the bookmarklet again from the Guide.")


def bookmarklet(base, script="clipper.js"):
    """The javascript: address of a bookmarklet (static/clipper.js or static/capture.js) for an Infolink at base
    (like http://127.0.0.1:8765), with the token built in. Comment lines and indentation are dropped to keep the
    bookmark short."""
    with open(os.path.join(os.path.dirname(__file__), "static", script), encoding="utf-8") as f:
        src = f.read()
    lines = [ln.strip() for ln in src.splitlines()]
    code = "\n".join(ln for ln in lines if ln and not ln.startswith("//"))
    code = code.replace("__INFOLINK_BASE__", base).replace("__INFOLINK_TOKEN__", clip_token())
    # Encode only what a javascript: address can't hold as is (%, #, quotes, spaces, line breaks and the like).
    return "javascript:" + urllib.parse.quote(code, safe="()=>{}[];:,.!'*/+-?&$@~|^_=")


def short_title(text, n=64):
    """The start of a passage as a title: whole words, about n characters."""
    text = re.sub(r"\s+", " ", text or "").strip()
    if len(text) <= n:
        return text
    cut = text[:n].rsplit(" ", 1)[0] or text[:n]
    return cut.rstrip(",.;:—-") + "…"


def page_key(url):
    """An address without its #fragment, for spotting a page you already have."""
    return urllib.parse.urldefrag(url or "")[0]


def find_or_make_page(thoughts, pages, url, title):
    """The web thought for this address: the existing one, or a new Frontier one. Returns (thought, is_new)."""
    key = page_key(url)
    for t in thoughts.values():
        if t["kind"] == "web" and not t.get("deleted") and page_key(t.get("url")) == key:
            return t, False
    t = make_thought("web", title or key, "", zone="frontier", url=key)
    thoughts[t["id"]] = t
    # You were looking at the page, so it's live; its fingerprint is taken at the first health check.
    pages[t["id"]] = {"captured": now(), "hash": None, "status": "live", "checked": now(), "checks": [],
                      "archive": {"url": wayback_calendar(key), "state": "requested"}}
    return t, True


def part_frame(frames):
    """The frame that says a clip is part of its page: Part of if this workspace still has it, else Jump."""
    for fid, want in (("part_of", ("Whole", "Part")), ("jump", ("Related",))):
        f = frames.get(fid)
        if f and not f.get("deleted") and all(any(r["name"] == w for r in f["roles"]) for w in want):
            return fid
    return None


def link(instances, frame, page_id, clip_id, anchor=None):
    """Link a clip to its page."""
    if frame == "part_of":
        roles = {"Whole": [{"thought": page_id, "anchor": None}], "Part": [{"thought": clip_id, "anchor": anchor}]}
    else:
        roles = {"Related": [{"thought": page_id, "anchor": None}, {"thought": clip_id, "anchor": anchor}]}
    iid = new_id("i")
    instances[iid] = {"id": iid, "frame": frame, "roles": roles, "provenance": "clipper", "created": now(), "deleted": None, "uses": 0}


def ext_for(mime, url):
    """A file extension for media: from its type, else from its address."""
    ext = mimetypes.guess_extension((mime or "").split(";")[0].strip()) or ""
    if ext in ("", ".bin", ".jpe"):
        ext = os.path.splitext(urllib.parse.urlparse(url or "").path)[1][:6] or ext or ".bin"
    return {".jpe": ".jpg", ".jpeg": ".jpg"}.get(ext, ext)


def file_stem(url, fallback):
    """A file name stem from a media address, like 'diagram' for https://x.org/img/diagram.png?w=800."""
    base = os.path.splitext(os.path.basename(urllib.parse.urlparse(url or "").path))[0]
    return safe_name(urllib.parse.unquote(base))[:40] if base else fallback


def media_bytes(item, referer):
    """(bytes, mime) for a picture, sound or video: the copy the browser sent, else fetched from its address."""
    data = item.get("data")
    if data:
        m = re.match(r"data:([^;,]*)((?:;[^;,]*)*),", data)
        if not m:
            raise ValueError("unreadable data")
        raw = data[m.end():]
        try:
            body = base64.b64decode(raw) if ";base64" in m.group(2) else urllib.parse.unquote_to_bytes(raw)
        except binascii.Error:
            raise ValueError("unreadable data")
        return body, m.group(1)
    url = item.get("url") or ""
    if not re.match(r"^https?://", url):
        raise ValueError("no file to fetch" if url.startswith("blob:") else "no address")
    cfg = config()
    headers = {"User-Agent": cfg.get("userAgent", "Mozilla/5.0 Infolink/1.0"), "Accept": "*/*"}
    if referer:
        headers["Referer"] = referer
    limit = cfg.get("clipMaxBytes", 200_000_000)
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=cfg.get("clipTimeoutSeconds", 60)) as r:
        body = r.read(limit + 1)
        mime = r.headers.get_content_type()
    if len(body) > limit:
        raise ValueError(f"larger than the {limit // 1_000_000} MB limit (clipMaxBytes in config.json)")
    return body, mime


def kind_matches(kind, mime):
    """Whether the file really is the kind of media it was picked as (pages answer some requests with HTML)."""
    top = (mime or "").split("/")[0]
    return top == kind or mime in ("application/octet-stream", "binary/octet-stream", "") or (kind == "video" and mime == "application/mp4")


def fmt_time(s):
    s = int(s or 0)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def save_clip(d):
    """Turn a clip (see the module docstring) into thoughts and links. Returns what was made and any problems."""
    check_unlocked()
    check_token(d.get("token"))
    page = d.get("page") or {}
    url, ptitle = (page.get("url") or "").strip(), (page.get("title") or "").strip()
    items = d.get("items") or []
    note = (d.get("note") or "").strip()
    web = bool(re.match(r"^https?://", url))
    # Nothing queued and no note: capture just the page (the Capture page bookmarklet always sends this).
    if not items and not note and not web:
        raise ValueError("Only web pages (http:// or https:// addresses) can be captured.")
    made, problems = [], []

    # Fetch media first, outside the lock: downloads can be slow.
    files = {}
    for n, it in enumerate(items):
        if it.get("type") not in KINDS:
            continue
        try:
            body, mime = media_bytes(it, url if web else None)
            if not kind_matches(it["type"], mime):
                raise ValueError(f"the address gave {mime or 'something else'}, not {it['type']}")
            name = f"{file_stem(it.get('url'), it['type'])}-{uuid.uuid4().hex[:6]}{ext_for(mime, it.get('url'))}"
            check_unlocked()   # downloads can be slow: Infolink may have been locked meanwhile
            os.makedirs(ws_path("media"), exist_ok=True)
            with open(os.path.join(ws_path("media"), name), "wb") as f:
                f.write(body)
            files[n] = name
        except Locked:
            remove_files(files)
            raise
        except Exception as e:
            files[n] = None
            problems.append(f"{it['type'].capitalize()} {n + 1}: couldn't get the file ({str(e)[:120]}), so it's kept as a link.")

    try:
        return save_clip_records(d, url, ptitle, items, note, web, files, made, problems)
    except Locked:
        remove_files(files)   # locked while the files were fetched: leave nothing behind
        raise


def remove_files(files):
    """Delete media files a clip had saved, when the clip can't be finished."""
    for name in files.values():
        if name:
            try:
                os.remove(os.path.join(ws_path("media"), name))
            except OSError:
                pass


def save_clip_records(d, url, ptitle, items, note, web, files, made, problems):
    """The second half of save_clip: the thoughts and links, saved under the lock. The media files are already
    saved, as files[n] for item n (None for those kept as links)."""
    with LOCK:
        check_unlocked()
        thoughts, instances, frames, pages, sugg = load("thoughts"), load("instances"), load("frames"), load("pages"), load("suggestions")
        frame = part_frame(frames)
        page_t, new_page = find_or_make_page(thoughts, pages, url, ptitle) if web else (None, False)
        source = {"url": url, "title": ptitle}

        def add(t, anchor=None):
            thoughts[t["id"]] = t
            made.append({"id": t["id"], "kind": t["kind"], "title": t["title"]})
            if page_t and frame:
                link(instances, frame, page_t["id"], t["id"], anchor)

        for n, it in enumerate(items):
            kind = it.get("type")
            if kind == "text":
                text = (it.get("text") or "").strip()
                if not text:
                    continue
                src = dict(source, link=it.get("link") or url, heading=(it.get("heading") or "")[:200],
                           prefix=(it.get("prefix") or "")[-80:], suffix=(it.get("suffix") or "")[:80])
                add(make_thought("note", f"“{short_title(text)}”", text, zone="frontier", source=src))
            elif kind in KINDS:
                start, end = it.get("start"), it.get("end")
                timed = kind != "image" and isinstance(start, (int, float)) and isinstance(end, (int, float)) and end > start
                label = it.get("label") or it.get("alt") or ""
                if files.get(n):
                    title = short_title(label, 60) or f"{kind.capitalize()} from {short_title(ptitle, 48) or 'the web'}"
                    t = make_thought(kind, title, (it.get("alt") or "")[:2000], zone="frontier", media=files[n],
                                     source=dict(source, link=url, media=it.get("url") if not str(it.get("url", "")).startswith("data:") else None))
                    add(t, {"type": "time", "start": round(start, 2), "end": round(end, 2)} if timed else None)
                else:
                    when = f", {fmt_time(start)}–{fmt_time(end)}" if timed else ""
                    where = it.get("url") if re.match(r"^https?://", it.get("url") or "") else url
                    body = (f"A {kind} on {ptitle or url}{when}. Infolink couldn't keep a copy of the file, so this "
                            f"links to it instead.")
                    add(make_thought("note", f"{kind.capitalize()}: {short_title(label or ptitle, 48) or 'from the web'}{when}", body,
                                     zone="frontier", source=dict(source, link=where)))
        if note:
            t = make_thought("note", short_title(note.splitlines()[0], 60) or "Note", note, zone="vault", source=source)
            scan_suggestions(t, instances, sugg)
            thoughts[t["id"]] = t
            made.append({"id": t["id"], "kind": "note", "title": t["title"]})
            if page_t and "jump" in frames and not frames["jump"].get("deleted"):
                link(instances, "jump", page_t["id"], t["id"])
        if page_t and not frame:
            problems.append("This workspace has no Part of or Jump frame, so the clips aren't linked to the page.")
        save("thoughts", thoughts)
        save("instances", instances)
        save("pages", pages)
        save("suggestions", sugg)
    if new_page:
        wayback_save_async(page_t["id"], page_t["url"])
    ws = current_ws()
    return {"workspace": ws_meta(ws), "page": page_t and {"id": page_t["id"], "title": page_t["title"], "new": new_page},
            "made": made, "problems": problems}
