"""Storage: where everything lives on disk, and which workspace a request is working in.

Everything is JSON. Settings shared by all workspaces are in config.json. Each workspace is a folder under
workspaces/<id>/ with workspace.json (its name, created date and home thought), data/<store>.json for each
of STORES, and media/ for uploaded files. Files are written atomically (to a .tmp file, then renamed), and
every read-modify-write in the server holds LOCK, so concurrent requests can't lose each other's changes.

THE DATA MODEL, as stored (ids are prefixed: t_ thoughts, i_ relationships):
  thoughts.json   {id: {id, kind: note|image|video|audio|web, title, body, zone: vault|frontier,
                        media: file name in media/ or null, url: for web pages, created, updated,
                        source: for thoughts made by the web clipper, {url, title, link, ...} (see clip.py),
                        deleted: timestamp or null (kept for the time scrubber),
                        versions: [{at, title, body, zone}, ...] oldest first}}
  frames.json     {id: {id, name, description, roles: [{name, dir: up|down|side, color, phrase, core}]}}
                  "phrase" says what a filler is to the others, e.g. "is part of {Whole}"; core roles are
                  ones a relationship should fill. A frame with one up and one down role is hierarchical.
  instances.json  {id: {id, frame, roles: {role name: [{thought, anchor}, ...]}, provenance, created,
                        deleted, uses}}   -- a relationship; a role can have several fillers. uses counts
                  how often it was followed. anchor is null (the whole thought) or one of
                  {type: "text", start, end, quote}, {type: "time", start, end} (seconds) or
                  {type: "region", x, y, w, h} (percent of the image).
  suggestions.json   frames suggested by words in notes ("rejected" suggests Review), and their fate
  pages.json         web pages: a fingerprint of the captured text, health checks, the Wayback Machine copy
  dismissals.json    pairs of thoughts marked "not related", so they aren't suggested again
  queries.json       {recent: [{source, at, count}]}: recent queries in the Query view

LOCKED: with "locked": true in config.json, Infolink is read-only. The server refuses every request that would
change a workspace, export it or save a clip (423 Locked; see server.route), and serves everything as it is. The
lock is checked again at every write (write_json, check_unlocked), so work that began before it was set can't
save afterwards, and the server never changes the "locked" value itself.

WHICH WORKSPACE: each request works in one workspace, set at its start from the browser tab's
X-Infolink-Workspace header (or ?ws=), else the one opened last (config.json "workspace"). It is kept in a
thread-local (_ctx), so store_path() and load() need no workspace argument. Work that runs in a background
thread must copy _ctx.ws into the thread when it starts (see webcapture.wayback_save_async).
"""

from datetime import datetime, timezone
import json
import os
import re
import threading
import uuid


APP_DIR = os.path.dirname(os.path.abspath(__file__))


WS_ROOT = os.path.join(APP_DIR, "workspaces")


EXPORT_DIR = os.path.join(APP_DIR, "exports")


STATIC_DIR = os.path.join(APP_DIR, "static")


CONFIG_PATH = os.path.join(APP_DIR, "config.json")


LOCK = threading.RLock()


STORES = ["thoughts", "frames", "instances", "suggestions", "pages", "dismissals", "queries"]


def now():
    """The current time in UTC, as stored everywhere: 2026-12-12T21:03:48Z."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def new_id(prefix):
    """A fresh id: t_… for thoughts, i_… for relationships, f_… for frames."""
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def read_json(path, default):
    """A JSON file's contents, or default if the file doesn't exist."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def write_json(path, value):
    """Write JSON atomically: to a .tmp file first, then rename it over the old one.

    Every JSON write goes through here, so locking is enforced here too, not only when a request arrives: nothing is
    written inside workspaces/ while locked, whatever asked for it (a slow request that began before the lock was
    set, or background work such as a Wayback Machine request). And a write to config.json keeps the "locked" value
    the file has at that moment, so the server can never change it, even if you edit the file at the same instant."""
    full = os.path.abspath(path)
    if full == CONFIG_PATH:
        on_disk = read_json(CONFIG_PATH, {})
        if "locked" in on_disk:
            value = {**value, "locked": on_disk["locked"]}
    elif in_workspaces(full):
        check_unlocked()
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


# Each request works in one workspace: the one open when it arrived (config.json's "workspace"). Work that
# runs in the background keeps the workspace it started in, even if you switch while it runs.
_ctx = threading.local()


def ws_ids():
    """The workspaces, by folder name. Folders starting with a dot (like .deleted) are not workspaces."""
    if not os.path.isdir(WS_ROOT):
        return []
    return sorted(d for d in os.listdir(WS_ROOT) if not d.startswith(".") and os.path.isdir(os.path.join(WS_ROOT, d)))


def current_ws():
    """The workspace this request works in: the one set for it, else the one opened last, else the first."""
    w = getattr(_ctx, "ws", None)
    if w:
        return w
    ids = ws_ids()
    w = read_json(CONFIG_PATH, {}).get("workspace")
    return w if w in ids else (ids[0] if ids else "main")


def ws_path(*parts, ws=None):
    """A path inside a workspace's folder (the current one unless ws is given)."""
    return os.path.join(WS_ROOT, ws or current_ws(), *parts)


def ws_meta(wid):
    """A workspace's name, created date and home thought, from its workspace.json."""
    m = read_json(os.path.join(WS_ROOT, wid, "workspace.json"), {})
    return {"id": wid, "name": m.get("name") or wid, "created": m.get("created"), "home": m.get("home")}


def store_path(name):
    """The file for one of STORES in the current workspace."""
    return ws_path("data", f"{name}.json")


def load(name):
    """Read a store of the current workspace, as a dict. Hold LOCK around a load, change and save."""
    return read_json(store_path(name), {})


def save(name, value):
    """Write a store of the current workspace."""
    write_json(store_path(name), value)


def config():
    """The shared settings in config.json."""
    return read_json(CONFIG_PATH, {})


class Locked(Exception):
    """Raised by anything that would change Infolink while config.json says "locked": true. Answers 423."""


LOCKED_MESSAGE = 'Infolink is locked, so nothing can be changed. To unlock it, set "locked" to false in config.json.'


def is_locked():
    """Whether config.json says Infolink is locked. Read on every call, so it takes effect without a restart.
    Anything but an off value counts as locked: true, 1 and "true" lock it; false, 0, "false", "no", "off" and a
    missing key don't. An unreadable config.json raises, so nothing gets written."""
    v = config().get("locked", False)
    if isinstance(v, str):
        return v.strip().lower() not in ("", "false", "no", "off", "0")
    return bool(v)


def check_unlocked():
    """Raise Locked if Infolink is locked. Called before any write that doesn't go through write_json (media files,
    exports, moving a workspace folder)."""
    if is_locked():
        raise Locked(LOCKED_MESSAGE)


def in_workspaces(path):
    """Whether a path is inside workspaces/."""
    full = os.path.abspath(path)
    return full == WS_ROOT or full.startswith(WS_ROOT + os.sep)


def safe_name(name):
    """A file name safe to store: letters, digits, dots, dashes and underscores, at most 80 characters."""
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", os.path.basename(name or "file")).strip("-.") or "file"
    return base[:80]
