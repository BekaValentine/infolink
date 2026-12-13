#!/usr/bin/env python3
"""Infolink: a local hypermedia knowledge organizer.

Run:  python3 server.py   (then open http://127.0.0.1:8765)

Uses only the Python standard library. This file is the web server: the HTTP handler with its table of
API routes, and start-up. The rest of the server is in modules of its own:
  store.py       files, the data model, and which workspace a request is in   (start here)
  model.py       thoughts, history, frame suggestions
  workspaces.py  making and opening workspaces
  webcapture.py  capturing web pages, health checks, the Wayback Machine
  clip.py        the web clipper bookmarklet: turning what it sends into thoughts
  exports.py     static HTML export
  themes.py      themes and their logos
  reads.py       the whole-workspace state, search and queries
  query.py       Infolink Query Language: parser and engine
  frames.py      the built-in frames every workspace starts with
  seed.py        the example workspace made on first run
"""

import html
import json
import mimetypes
import os
import re
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from store import APP_DIR, CONFIG_PATH, EXPORT_DIR, LOCK, LOCKED_MESSAGE, STATIC_DIR, STORES, Locked, _ctx, check_unlocked, config, is_locked, current_ws, load, new_id, now, read_json, safe_name, save, write_json, ws_ids, ws_path
from model import check_zone, make_thought, scan_suggestions, snapshot_version, upgrade_zones
from workspaces import create_ws, delete_ws, migrate_single_workspace, open_ws, rename_ws, ws_summary
from webcapture import capture, health_check, wayback_calendar, wayback_save_async
from clip import bookmarklet, save_clip
from exports import export_site
from themes import current_theme, list_themes
from reads import run_iql, search, state


# The API, as a table: (method, path pattern, handler). The @route decorator below each handler's name adds it;
# the first pattern that matches the whole path wins, and its groups become the handler's arguments.
# Handlers raise KeyError for "not found" (404), ValueError for bad input (400), PermissionError for a missing
# or wrong clip token (403) and store.Locked when Infolink is locked (423); see Handler.guarded.
#
# Locking: while config.json says "locked": true, every route that isn't a GET is refused with 423 before its
# handler runs, unless it is marked when_locked="allow". Those few only read (a query), only navigate (opening a
# workspace), or quietly skip their write while locked (display settings, counting a followed link, the clip form,
# which shows the refusal in its own page).
ROUTES = []


def route(method, pattern, when_locked="refuse"):
    """Decorator: add the handler below to ROUTES. when_locked="allow" lets it run while Infolink is locked."""
    def add(fn):
        ROUTES.append((method, re.compile(pattern), fn, when_locked))
        return fn
    return add


class Handler(BaseHTTPRequestHandler):
    """One instance per request. Helpers first, then dispatch, then a handler method per route."""
    server_version = "Infolink/1.0"

    def log_message(self, fmt, *args):
        if config().get("logRequests"):
            super().log_message(fmt, *args)

    # -- plumbing
    def send_json(self, value, code=200):
        """Answer with JSON (never cached)."""
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path):
        """Answer with a file, honouring Range requests so audio and video can seek."""
        if not os.path.isfile(path):
            return self.send_json({"error": "not found"}, 404)
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        size = os.path.getsize(path)
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        if rng and rng.startswith("bytes="):
            a, _, b = rng[6:].partition("-")
            start = int(a) if a else max(0, size - int(b))
            end = int(b) if a and b else size - 1
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            remaining = end - start + 1
            while remaining > 0:
                chunk = f.read(min(65536, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def body(self):
        """The request body as bytes."""
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def jbody(self):
        """The request body as JSON ({} if empty)."""
        raw = self.body()
        return json.loads(raw.decode("utf-8")) if raw else {}

    def guarded(self, fn):
        """Run a handler, turning KeyError into 404, ValueError and TypeError into 400, anything else into 500."""
        try:
            fn()
        except KeyError as e:
            self.send_json({"error": f"not found: {e}"}, 404)
        except (ValueError, TypeError) as e:
            self.send_json({"error": str(e)}, 400)
        except PermissionError as e:
            self.send_json({"error": str(e)}, 403)
        except Locked as e:
            self.send_json({"error": str(e), "locked": True}, 423)
        except Exception as e:  # keep the server alive and say what happened
            self.send_json({"error": f"{type(e).__name__}: {e}"}, 500)

    def static_under(self, root, rel):
        """Serve a file under root, refusing paths that climb out of it."""
        path = os.path.normpath(os.path.join(root, urllib.parse.unquote(rel)))
        if not (path == root or path.startswith(root + os.sep)):
            return self.send_json({"error": "bad path"}, 400)
        return self.send_file(path)

    def page(self, name, fill=None):
        """Serve one of the HTML pages with the chosen theme already linked, so it never flashes the default.
        fill maps placeholders in the page to the text that replaces them."""
        with open(os.path.join(STATIC_DIR, name), encoding="utf-8") as f:
            page = f.read().replace("/static/themes/leaf.css", f"/static/themes/{current_theme()}.css")
        for k, v in (fill or {}).items():
            page = page.replace(k, v)
        body = page.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def arg(self, name, default=None):
        """A query-string parameter."""
        return (self.query.get(name) or [default])[0]

    # -- dispatch
    def begin(self):
        """Each browser tab says which workspace it is showing (a header, or ?ws= on media links), so two tabs can
        show two workspaces. Without one, a request uses the workspace opened last."""
        url = urllib.parse.urlparse(self.path)
        self.query = urllib.parse.parse_qs(url.query)
        _ctx.ws = None
        want = self.headers.get("X-Infolink-Workspace") or self.arg("ws")
        _ctx.ws = want if want and want in ws_ids() else current_ws()
        return url.path

    def dispatch(self, method):
        """Find the first route matching the method and whole path, and run its handler."""
        path = self.begin()
        for m, pattern, fn, when_locked in ROUTES:
            match = pattern.fullmatch(path)
            if m == method and match:
                if method != "GET" and when_locked != "allow" and is_locked():
                    return self.send_json({"error": LOCKED_MESSAGE, "locked": True}, 423)
                return self.guarded(lambda: fn(self, *match.groups()))
        self.send_json({"error": "not found"}, 404)

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_DELETE(self):
        self.dispatch("DELETE")

    # -- pages and files
    @route("GET", r"/|/index\.html")
    def get_app(self):
        self.page("index.html")

    @route("GET", r"/guide")
    def get_guide(self):
        """The Guide, with the two clipper bookmarklets built for this Infolink's address and token."""
        base = f"http://{self.headers.get('Host') or '127.0.0.1:8765'}"
        self.page("guide.html", {"__CLIPPER_HREF__": html.escape(bookmarklet(base), quote=True),
                                 "__CAPTURE_HREF__": html.escape(bookmarklet(base, "capture.js"), quote=True)})

    # -- the web clipper (see clip.py)
    @route("GET", r"/clip")
    def get_clip(self):
        """The clip window, which the bookmarklet opens and hands what you queued."""
        self.page("clip.html", {"__CLIP_RESULT__": "null"})

    @route("POST", r"/clip", when_locked="allow")
    def post_clip_form(self):
        """A clip sent as a form (payload=JSON), for sites that cut new windows off from the page. Saves it and
        shows the clip window with the outcome."""
        form = urllib.parse.parse_qs(self.body().decode("utf-8", errors="replace"))
        try:
            result = save_clip(json.loads((form.get("payload") or ["{}"])[0]))
        except (ValueError, TypeError, PermissionError, KeyError, Locked) as e:
            result = {"error": str(e)}
        # The result goes into a <script> block, so "</" must not end it early.
        self.page("clip.html", {"__CLIP_RESULT__": json.dumps(result, ensure_ascii=False).replace("</", "<\\/")})

    @route("POST", r"/api/clip")
    def post_clip(self):
        """{token, page: {url, title}, items, note}: save a clip from the clip window (see clip.save_clip)."""
        self.send_json(save_clip(self.jbody()))

    @route("GET", r"/static/(.+)")
    def get_static(self, rel):
        self.static_under(STATIC_DIR, rel)

    @route("GET", r"/media/(.+)")
    def get_media(self, rel):
        """A file uploaded to the request's workspace."""
        self.static_under(ws_path("media"), rel)

    @route("GET", r"/exports/(.+)")
    def get_export(self, rel):
        self.static_under(EXPORT_DIR, rel)

    @route("POST", r"/api/upload")
    def upload(self):
        """Store an uploaded file (the request body) in the workspace's media/, named after X-Filename with a
        short random suffix so names never clash. Returns {media: file name}."""
        name = safe_name(urllib.parse.unquote(self.headers.get("X-Filename", "upload")))
        stem, ext = os.path.splitext(name)
        final = f"{stem}-{uuid.uuid4().hex[:6]}{ext}"
        body = self.body()
        check_unlocked()   # again: a large upload can take a while to arrive
        os.makedirs(ws_path("media"), exist_ok=True)
        with open(os.path.join(ws_path("media"), final), "wb") as f:
            f.write(body)
        self.send_json({"media": final})

    # -- reading
    @route("GET", r"/api/state")
    def get_state(self):
        """The whole workspace, as it is now or at ?asof=. The front end works from this."""
        self.send_json(state(self.arg("asof")))

    @route("GET", r"/api/search")
    def get_search(self):
        """?q=words&limit=8&asof=: ranked thoughts containing every word (see reads.search)."""
        q = self.arg("q", "")
        limit = max(1, min(50, int(self.arg("limit", "8") or 8)))
        self.send_json({"hits": search(q, limit, self.arg("asof")), "words": [w for w in re.split(r"\s+", q.casefold().strip()) if w]})

    @route("POST", r"/api/query", when_locked="allow")
    def post_query(self):
        """{source, asof}: run an Infolink Query Language program. Errors come back as 400 with line and column."""
        self.send_json(*run_iql(self.jbody()))

    @route("GET", r"/api/history/([^/]+)")
    def get_history(self, tid):
        """Every saved version of a thought, oldest first."""
        self.send_json(load("thoughts")[tid].get("versions", []))

    @route("GET", r"/api/themes")
    def get_themes(self):
        self.send_json({"themes": list_themes(), "current": current_theme()})

    # -- settings and workspaces
    @route("PUT", r"/api/config", when_locked="allow")
    def put_config(self):
        """Shared settings the app changes: theme, merge marker, Neighbourhood card size, reading pane width.
        While locked they are checked but not saved: the change shows on screen until the page reloads."""
        d = self.jbody()
        with LOCK:
            cfg = config()
            if "theme" in d:
                if d["theme"] not in {t["id"] for t in list_themes()}:
                    raise ValueError("Unknown theme")
                cfg["defaultTheme"] = d["theme"]
                cfg.pop("theme", None)
            if "bundleMarker" in d:
                if d["bundleMarker"] not in ("tilde", "tie"):
                    raise ValueError("Unknown marker")
                cfg["bundleMarker"] = d["bundleMarker"]
            if "tileScale" in d:
                cfg["tileScale"] = round(max(0.6, min(1.4, float(d["tileScale"]))), 2)
            if "readerWidth" in d:
                cfg["readerWidth"] = max(260, min(2400, int(d["readerWidth"])))
            if not is_locked():
                write_json(CONFIG_PATH, cfg)
        self.send_json({"theme": current_theme()})

    @route("GET", r"/api/workspaces")
    def get_workspaces(self):
        self.send_json({"current": current_ws(), "workspaces": [ws_summary(w) for w in ws_ids()]})

    @route("POST", r"/api/workspaces")
    def post_workspace(self):
        """{name}: make a new workspace and open it."""
        with LOCK:
            wid = create_ws(self.jbody().get("name"))
            open_ws(wid)
        self.send_json(ws_summary(wid))

    @route("POST", r"/api/workspaces/([^/]+)/open", when_locked="allow")
    def open_workspace(self, wid):
        with LOCK:
            open_ws(wid)
        self.send_json(ws_summary(wid))

    @route("PUT", r"/api/workspaces/([^/]+)")
    def put_workspace(self, wid):
        """{name}: rename a workspace."""
        with LOCK:
            rename_ws(wid, self.jbody().get("name"))
        self.send_json(ws_summary(wid))

    @route("DELETE", r"/api/workspaces/([^/]+)")
    def delete_workspace(self, wid):
        with LOCK:
            delete_ws(wid)
        self.send_json({"ok": True})

    # -- thoughts
    @route("POST", r"/api/thoughts")
    def post_thought(self):
        """{kind, title, body, zone, media, url}: a new thought. Notes are scanned for frame suggestions."""
        d = self.jbody()
        with LOCK:
            thoughts, instances, sugg = load("thoughts"), load("instances"), load("suggestions")
            t = make_thought(d.get("kind", "note"), d.get("title") or "Untitled", d.get("body", ""),
                             check_zone(d.get("zone", "vault")), media=d.get("media"), url=d.get("url"))
            thoughts[t["id"]] = t
            if t["kind"] == "note":
                scan_suggestions(t, instances, sugg)
            save("thoughts", thoughts)
            save("suggestions", sugg)
        self.send_json(t)

    @route("PUT", r"/api/thoughts/([^/]+)")
    def put_thought(self, tid):
        """{title, body, zone}: change a thought, keeping the old text as a version."""
        self.update_thought(tid, self.jbody())

    @route("POST", r"/api/naturalize/([^/]+)")
    def naturalize(self, tid):
        """Move a thought into the Vault."""
        self.update_thought(tid, {"zone": "vault"})

    @route("DELETE", r"/api/thoughts/([^/]+)")
    def delete_thought(self, tid):
        """Mark deleted; it stays in storage so the time scrubber can still show it."""
        self.mark_deleted("thoughts", tid)

    def update_thought(self, tid, d):
        """Change a thought's title, body or zone, record the new version, rescan a note for suggestions."""
        with LOCK:
            thoughts, instances, sugg = load("thoughts"), load("instances"), load("suggestions")
            t = thoughts[tid]
            if "zone" in d:
                check_zone(d["zone"])
            for k in ("title", "body", "zone"):
                if k in d:
                    t[k] = d[k]
            t["updated"] = now()
            t.setdefault("versions", []).append(snapshot_version(t))
            if t["kind"] == "note" and "body" in d:
                scan_suggestions(t, instances, sugg)
                save("suggestions", sugg)
            save("thoughts", thoughts)
        out = dict(t)
        out.pop("versions", None)
        self.send_json(out)

    def mark_deleted(self, store_name, key):
        """Delete a thought or relationship by marking it, so the time scrubber can still show it."""
        with LOCK:
            store = load(store_name)
            store[key]["deleted"] = now()
            save(store_name, store)
        self.send_json({"ok": True})

    # -- web pages
    @route("POST", r"/api/capture")
    def post_capture(self):
        """{url}: fetch a web page into the Frontier and ask the Wayback Machine to keep a copy."""
        url = self.jbody().get("url", "").strip()
        if not re.match(r"^https?://", url):
            raise ValueError("Give a full http:// or https:// address")
        t, page = capture(url)
        with LOCK:
            thoughts, pages = load("thoughts"), load("pages")
            thoughts[t["id"]] = t
            pages[t["id"]] = page
            save("thoughts", thoughts)
            save("pages", pages)
        wayback_save_async(t["id"], url)
        self.send_json(t)

    @route("POST", r"/api/archive/([^/]+)")
    def post_archive(self, tid):
        """Ask the Wayback Machine (again) to save a copy of a captured page; it runs in the background."""
        with LOCK:
            t = load("thoughts")[tid]
            pages = load("pages")
            page = pages.setdefault(tid, {"captured": t["created"], "hash": None, "checks": []})
            prev = {k: v for k, v in (page.get("archive") or {}).items() if k != "error"}
            page["archive"] = dict(prev or {"url": wayback_calendar(t["url"])}, state="requested")
            save("pages", pages)
        wayback_save_async(tid, t["url"])
        self.send_json(page["archive"])

    @route("POST", r"/api/health/([^/]+)")
    def post_health(self, tid):
        """Check a captured page is still there and unchanged: live, drifted or gone."""
        self.send_json(health_check(tid))

    # -- frames
    @route("POST", r"/api/frames")
    def post_frame(self):
        d = self.jbody()
        with LOCK:
            frames = load("frames")
            fid = d.get("id") or new_id("f")
            d["id"], d["builtin"] = fid, False
            frames[fid] = d
            save("frames", frames)
        self.send_json(d)

    @route("PUT", r"/api/frames/([^/]+)")
    def put_frame(self, fid):
        d = self.jbody()
        with LOCK:
            frames = load("frames")
            d["id"], d["builtin"] = fid, frames[fid].get("builtin", False)
            frames[fid] = d
            save("frames", frames)
        self.send_json(d)

    @route("DELETE", r"/api/frames/([^/]+)")
    def delete_frame(self, fid):
        with LOCK:
            frames = load("frames")
            if frames[fid].get("builtin"):
                raise ValueError("Built-in frames can be edited but not deleted")
            del frames[fid]
            save("frames", frames)
        self.send_json({"ok": True})

    # -- relationships (instances)
    @route("POST", r"/api/instances")
    def post_instance(self):
        """{frame, roles, provenance}: a new relationship."""
        d = self.jbody()
        with LOCK:
            frames, instances = load("frames"), load("instances")
            if d["frame"] not in frames:
                raise ValueError("Unknown frame")
            inst = {"id": new_id("i"), "frame": d["frame"], "roles": d.get("roles", {}),
                    "provenance": d.get("provenance", "you"), "created": now(), "deleted": None, "uses": 0}
            instances[inst["id"]] = inst
            save("instances", instances)
        self.send_json(inst)

    @route("PUT", r"/api/instances/([^/]+)")
    def put_instance(self, iid):
        """{roles}: replace a relationship's fillers."""
        d = self.jbody()
        with LOCK:
            instances = load("instances")
            instances[iid]["roles"] = d["roles"]
            save("instances", instances)
        self.send_json(instances[iid])

    @route("DELETE", r"/api/instances/([^/]+)")
    def delete_instance(self, iid):
        self.mark_deleted("instances", iid)

    @route("POST", r"/api/instances/([^/]+)/use", when_locked="allow")
    def use_instance(self, iid):
        """Count a relationship as followed; lines for often-followed ones are drawn thicker. Not counted while locked."""
        if is_locked():
            return self.send_json({"ok": True, "counted": False})
        with LOCK:
            instances = load("instances")
            instances[iid]["uses"] = instances[iid].get("uses", 0) + 1
            save("instances", instances)
        self.send_json({"ok": True})

    @route("POST", r"/api/instances/([^/]+)/fill")
    def fill_instance(self, iid):
        """{role, thought, anchor}: add a filler to a role."""
        d = self.jbody()
        with LOCK:
            instances = load("instances")
            inst = instances[iid]
            inst["roles"].setdefault(d["role"], []).append({"thought": d["thought"], "anchor": d.get("anchor")})
            save("instances", instances)
        self.send_json(inst)

    @route("POST", r"/api/instances/([^/]+)/unlink")
    def unlink_instance(self, iid):
        """{role, index, thought}: take one filler (a thought, or one excerpt of it) out of a relationship. If
        fewer than two thoughts would be left, the whole relationship is marked deleted instead. Answers 409 if
        that filler has changed since the page loaded."""
        d = self.jbody()
        role, tid = d.get("role"), d.get("thought")
        try:
            idx = int(d.get("index", -1))
        except (TypeError, ValueError):
            idx = -1
        with LOCK:
            instances = load("instances")
            inst = instances.get(iid)
            fillers = (inst or {}).get("roles", {}).get(role, [])
            if not inst or inst.get("deleted") or not (0 <= idx < len(fillers)) or fillers[idx].get("thought") != tid:
                return self.send_json({"error": "That link has changed since the page loaded. Reload and try again."}, 409)
            left = {f["thought"] for r, fs in inst["roles"].items() for i, f in enumerate(fs) if not (r == role and i == idx)}
            deleted = len(left) < 2
            if deleted:
                inst["deleted"] = now()
            else:
                fillers.pop(idx)
                inst["changed"] = now()
            save("instances", instances)
        self.send_json({"ok": True, "deleted": deleted})

    # -- suggestions
    @route("POST", r"/api/suggestions/([^/]+)/(accept|dismiss)")
    def answer_suggestion(self, sid, answer):
        """Accept a frame suggested by a note's wording (making a relationship anchored to those words) or
        dismiss it."""
        inst = None
        with LOCK:
            sugg, instances = load("suggestions"), load("instances")
            s = sugg[sid]
            if answer == "accept":
                anchor = {"type": "text", "start": s["start"], "end": s["end"], "quote": s["quote"]}
                inst = {"id": new_id("i"), "frame": s["frame"],
                        "roles": {s["role"]: [{"thought": s["thought"], "anchor": anchor}]},
                        "provenance": "suggestion", "created": now(), "deleted": None, "uses": 0}
                instances[inst["id"]] = inst
                s["status"] = "accepted"
                save("instances", instances)
            else:
                s["status"] = "dismissed"
            save("suggestions", sugg)
        self.send_json({"ok": True, "instance": inst["id"] if inst else None})

    @route("POST", r"/api/related/dismiss")
    def dismiss_related(self):
        """{a, b}: never suggest these two thoughts as "maybe related" again. Kept as unordered pairs."""
        d = self.jbody()
        a, b = sorted([str(d.get("a", "")), str(d.get("b", ""))])
        if not a or not b or a == b:
            return self.send_json({"error": "Two different thoughts are needed"}, 400)
        with LOCK:
            dis = load("dismissals")
            dis[f"{a}|{b}"] = {"a": a, "b": b, "at": now()}
            save("dismissals", dis)
        self.send_json({"ok": True})

    # -- export
    @route("POST", r"/api/export/site")
    def post_export(self):
        self.send_json({"path": "/exports/" + export_site()})


def main():
    """Prepare the folders (moving an older install into a workspace, making the example on first run,
    filling in any missing store files) and serve until Ctrl+C."""
    os.makedirs(EXPORT_DIR, exist_ok=True)
    if is_locked() and not ws_ids():
        raise SystemExit("Infolink is locked, and it has no workspaces yet to show. To set it up, set \"locked\" to "
                         "false in config.json and start it again.")
    migrate_single_workspace()
    if not os.path.exists(CONFIG_PATH) or not ws_ids():
        import seed
        seed.run(APP_DIR)
        thoughts, instances, sugg = load("thoughts"), load("instances"), load("suggestions")
        for t in thoughts.values():
            if t["kind"] == "note":
                scan_suggestions(t, instances, sugg)
        save("suggestions", sugg)
    with LOCK:
        cfg = config()
        if "locked" not in cfg:
            # Locking makes Infolink read-only (see store.py). It's off unless you set it to true here.
            write_json(CONFIG_PATH, {**cfg, "locked": False})
    for wid in ws_ids() if not is_locked() else []:
        # older workspaces: thoughts in the Pending zone, which no longer exists, move into the Vault
        path = ws_path("data", "thoughts.json", ws=wid)
        thoughts = read_json(path, {})
        if upgrade_zones(thoughts):
            write_json(path, thoughts)
        os.makedirs(ws_path("media", ws=wid), exist_ok=True)
        for name in STORES:
            if not os.path.exists(ws_path("data", f"{name}.json", ws=wid)):
                write_json(ws_path("data", f"{name}.json", ws=wid), {})
    cfg = config()
    # INFOLINK_PORT overrides the port; WAYMARK_PORT is still honoured from when the app was called Waymark
    host, port = cfg.get("host", "127.0.0.1"), int(os.environ.get("INFOLINK_PORT", os.environ.get("WAYMARK_PORT", cfg.get("port", 8765))))
    httpd = ThreadingHTTPServer((host, port), Handler)
    print(f"Infolink is running at http://{host}:{port}{'  (locked: read-only)' if is_locked() else ''}  (Ctrl+C to stop)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
