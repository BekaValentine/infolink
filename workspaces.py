"""Making, opening and naming workspaces, and moving an install from before workspaces into one."""

import json
import os
import re

from store import current_ws, APP_DIR, CONFIG_PATH, STORES, WS_ROOT, _ctx, check_unlocked, config, now, read_json, write_json, ws_ids, ws_meta
from frames import FRAMES
from model import make_thought


def ws_summary(wid):
    """A workspace's name, dates and number of (undeleted) thoughts, for the workspace menu."""
    thoughts = read_json(os.path.join(WS_ROOT, wid, "data", "thoughts.json"), {})
    return {**ws_meta(wid), "thoughts": sum(1 for t in thoughts.values() if not t.get("deleted"))}


def ws_slug(name):
    """A new, unused folder name for a workspace, made from its name."""
    base = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")[:40] or "workspace"
    wid, n = base, 2
    while os.path.exists(os.path.join(WS_ROOT, wid)):
        wid, n = f"{base}-{n}", n + 1
    return wid


def open_ws(wid):
    """Make a workspace the one opened last (new tabs open it) and the one this request uses."""
    if wid not in ws_ids():
        raise KeyError(wid)
    cfg = config()
    cfg["workspace"] = wid
    write_json(CONFIG_PATH, cfg)
    _ctx.ws = wid


def create_ws(name):
    """A new, empty workspace: the built-in frames and one note to start from."""
    check_unlocked()
    name = (name or "").strip()[:80] or "Untitled workspace"
    wid = ws_slug(name)
    os.makedirs(os.path.join(WS_ROOT, wid, "data"))
    os.makedirs(os.path.join(WS_ROOT, wid, "media"))
    stamp = now()
    start = make_thought("note", name, "This is the first thought in this workspace. Edit it, or use + on its card to add related thoughts.", "vault")
    stores = {"frames": json.loads(json.dumps(FRAMES)), "thoughts": {start["id"]: start}}
    for st in STORES:
        write_json(os.path.join(WS_ROOT, wid, "data", f"{st}.json"), stores.get(st, {}))
    write_json(os.path.join(WS_ROOT, wid, "workspace.json"), {"name": name, "created": stamp, "home": start["id"]})
    return wid


def migrate_single_workspace():
    """Before workspaces, data/ and media/ sat in the app folder. Move them into a workspace called "main"."""
    old_data = os.path.join(APP_DIR, "data")
    if ws_ids() or not os.path.exists(os.path.join(old_data, "thoughts.json")):
        return
    check_unlocked()   # main() explains this at start-up
    dest = os.path.join(WS_ROOT, "main")
    os.makedirs(dest)
    os.replace(old_data, os.path.join(dest, "data"))
    old_media = os.path.join(APP_DIR, "media")
    if os.path.isdir(old_media):
        os.replace(old_media, os.path.join(dest, "media"))
    cfg = config()
    write_json(os.path.join(dest, "workspace.json"), {"name": "My workspace", "created": now(), "home": cfg.get("home")})
    cfg["workspace"] = "main"
    write_json(CONFIG_PATH, cfg)
    print("Moved your data into the workspace \"My workspace\" (workspaces/main).")


def rename_ws(wid, name):
    """Change a workspace's name (its folder keeps its id)."""
    name = (name or "").strip()[:80]
    if not name:
        raise ValueError("A workspace needs a name")
    if wid not in ws_ids():
        raise KeyError(wid)
    path = os.path.join(WS_ROOT, wid, "workspace.json")
    meta = read_json(path, {})
    meta["name"] = name
    write_json(path, meta)


def delete_ws(wid):
    """Move a workspace's folder into workspaces/.deleted, so nothing is lost by mistake. The workspace in use,
    and the last one, can't be deleted."""
    check_unlocked()
    ids = ws_ids()
    if wid not in ids:
        raise KeyError(wid)
    if wid == current_ws():
        raise ValueError("Switch to another workspace before deleting this one")
    if len(ids) < 2:
        raise ValueError("Keep at least one workspace")
    os.makedirs(os.path.join(WS_ROOT, ".deleted"), exist_ok=True)
    os.replace(os.path.join(WS_ROOT, wid), os.path.join(WS_ROOT, ".deleted", f"{wid}-{now().replace(':', '')}"))
