"""What the API sends back when asked: the whole workspace (state), search results, and query answers."""

import re

from store import LOCK, Locked, config, current_ws, is_locked, load, now, save, ws_meta
from model import web_at
from themes import current_theme


def search(q, limit=8, asof=None):
    """Thoughts matching every word of q, in their title or text, best first: an exact title, then titles that
    start with the words, then titles where a word starts with them, then titles containing them, then text.
    Each hit comes with a short snippet of the text around the first match."""
    words = [w for w in re.split(r"\s+", (q or "").casefold().strip()) if w]
    if not words:
        return []
    with LOCK:
        thoughts, _ = web_at(load("thoughts"), {}, asof)
    phrase = " ".join(words)
    hits = []
    for t in thoughts.values():
        title, body = (t.get("title") or ""), (t.get("body") or "")
        tl, bl = title.casefold(), body.casefold()
        if not all(w in tl or w in bl for w in words):
            continue
        in_title = sum(1 for w in words if w in tl)
        if tl == phrase:
            score = 0
        elif tl.startswith(phrase):
            score = 1
        elif in_title == len(words) and all(re.search(r"(^|\W)" + re.escape(w), tl) for w in words):
            score = 2
        elif in_title == len(words):
            score = 3
        else:
            score = 4 + (len(words) - in_title)
        snippet = ""
        first = min((bl.find(w) for w in words if w in bl), default=-1)
        if first >= 0 and score >= 3:
            a = max(0, first - 40)
            a = body.rfind(" ", 0, a) + 1 if a else 0
            snippet = ("…" if a else "") + body[a:a + 120].replace("\n", " ").strip() + ("…" if a + 120 < len(body) else "")
        hits.append((score, len(title), title.casefold(), {"id": t["id"], "title": title, "kind": t.get("kind"), "zone": t.get("zone"), "snippet": snippet}))
    hits.sort(key=lambda h: h[:3])
    return [h[3] for h in hits[:limit]]


def run_iql(d):
    """Run an Infolink Query Language program against the open workspace (or the web as it was at `asof`)."""
    import query
    src, asof = d.get("source") or "", d.get("asof")
    with LOCK:
        thoughts, instances, frames = load("thoughts"), load("instances"), load("frames")
    thoughts, instances = web_at(thoughts, instances, asof)
    try:
        result = query.run_query(src, thoughts, instances, frames)
    except query.QueryError as e:
        out = {"error": e.msg}
        if e.pos is not None:
            out["line"], out["col"] = query.line_col(src, e.pos)
            out["pos"], out["length"] = e.pos, e.length
        return out, 400
    except RecursionError:
        return {"error": "This query nests too deeply to run"}, 400
    # remember recent queries, newest first, per workspace (not while Infolink is locked)
    if src.strip() and d.get("remember", True) and not is_locked():
        with LOCK:
            q = load("queries")
            recent = [x for x in q.get("recent", []) if x.get("source") != src][:29]
            q["recent"] = [{"source": src, "at": now(), "count": result["count"]}] + recent
            try:
                save("queries", q)
            except Locked:   # locked while the query ran: just don't remember it
                pass
    return result, 200


def state(asof=None):
    """The whole workspace for the front end: thoughts (without version history), frames, relationships,
    suggestions, pages, dismissals, recent queries, settings, and the timestamps the time scrubber can visit."""
    with LOCK:
        thoughts, frames, instances = load("thoughts"), load("frames"), load("instances")
        suggestions, pages, dismissals = load("suggestions"), load("pages"), load("dismissals")
    stamps = sorted({t["created"] for t in thoughts.values()} |
                    {v["at"] for t in thoughts.values() for v in t.get("versions", [])} |
                    {i["created"] for i in instances.values()})
    thoughts, instances = web_at(thoughts, instances, asof)
    for t in thoughts.values():
        t.pop("versions", None)
    cfg = config()
    ws = ws_meta(current_ws())
    return {"workspace": {"id": ws["id"], "name": ws["name"]},
            "config": {**{k: cfg.get(k) for k in ("appName", "lexicon", "kindLabels")}, "home": ws["home"] or cfg.get("home"), "theme": current_theme(), "readerWidth": cfg.get("readerWidth", 480), "bundleMarker": cfg.get("bundleMarker", "tilde"), "tileScale": cfg.get("tileScale", 1), "locked": is_locked()},
            "thoughts": thoughts, "frames": frames, "instances": instances,
            "suggestions": {k: s for k, s in suggestions.items() if s["status"] == "pending"},
            "dismissed": sorted(dismissals),
            "health": {k: {"status": v.get("status"), "checked": v.get("checked"), "archive": v.get("archive")} for k, v in pages.items()},
            "stamps": stamps, "asof": asof, "now": now(), "queries": load("queries").get("recent", [])}
