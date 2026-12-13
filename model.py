"""Thoughts and their history, reading the web as it was at a moment, and frame suggestions from wording."""

import re

from store import config, new_id, now


def snapshot_version(t):
    """The part of a thought kept in its version history."""
    return {"at": t["updated"], "title": t["title"], "body": t.get("body", ""), "zone": t["zone"]}


# Where a thought lives: the Vault (your own) or the Frontier (web pages you don't control). Older versions
# also had a Pending zone; thoughts there are moved into the Vault (see upgrade_zones).
ZONES = ("vault", "frontier")


def check_zone(zone):
    if zone not in ZONES:
        raise ValueError(f"Unknown zone: {zone}")
    return zone


def upgrade_zones(thoughts):
    """Move thoughts from the old Pending zone into the Vault, in their history too. Returns True if any changed."""
    changed = False
    for t in thoughts.values():
        for v in [t] + t.get("versions", []):
            if v.get("zone") not in ZONES:
                v["zone"] = "vault"
                changed = True
    return changed


def make_thought(kind, title, body="", zone="vault", **extra):
    """A new thought, with its first version recorded. Not saved; the caller stores it."""
    stamp = now()
    t = {"id": new_id("t"), "kind": kind, "title": title, "body": body, "zone": zone,
         "media": None, "url": None, "created": stamp, "updated": stamp, "deleted": None}
    t.update(extra)
    t["versions"] = [snapshot_version(t)]
    return t


def thought_as_of(t, asof):
    """How a thought read at `asof`, or None if it didn't exist then."""
    if t["created"] > asof or (t.get("deleted") and t["deleted"] <= asof):
        return None
    view = dict(t)
    for v in t.get("versions", []):
        if v["at"] <= asof:
            view.update(title=v["title"], body=v["body"], zone=v["zone"])
    return view


def scan_suggestions(thought, instances, suggestions):
    """Words evoke frames: find lexicon hits in a note and offer pending frame instances."""
    lexicon = config().get("lexicon", {})
    body = thought.get("body") or ""
    taken = {(s["start"], s["frame"]) for s in suggestions.values()
             if s["thought"] == thought["id"]}
    dismissed = {(s["quote"].lower(), s["frame"]) for s in suggestions.values()
                 if s["thought"] == thought["id"] and s["status"] == "dismissed"}
    anchored = []
    for inst in instances.values():
        if inst.get("deleted"):
            continue
        for fillers in inst["roles"].values():
            for f in fillers:
                a = f.get("anchor") or {}
                if f["thought"] == thought["id"] and a.get("type") == "text":
                    anchored.append((a["start"], a["end"], inst["frame"]))
    for word, spec in lexicon.items():
        for m in re.finditer(r"\b" + re.escape(word) + r"\b", body, flags=re.I):
            key = (m.start(), spec["frame"])
            if key in taken or (m.group(0).lower(), spec["frame"]) in dismissed:
                continue
            if any(a <= m.start() < b and fr == spec["frame"] for a, b, fr in anchored):
                continue
            sid = new_id("s")
            suggestions[sid] = {"id": sid, "thought": thought["id"], "start": m.start(), "end": m.end(),
                                "quote": m.group(0), "frame": spec["frame"], "role": spec["role"],
                                "status": "pending", "created": now()}
    # drop pending suggestions whose words no longer sit where they were
    for s in list(suggestions.values()):
        if s["thought"] == thought["id"] and s["status"] == "pending":
            if body[s["start"]:s["end"]].lower() != s["quote"].lower():
                del suggestions[s["id"]]


def web_at(thoughts, instances, asof=None):
    """The thoughts and relationships that exist at `asof`, or now if it is None. Deleted ones stay in storage
    so the time scrubber can show the past, so every read of the web goes through here. In the past, thoughts
    read as they did then (from their version history)."""
    if asof:
        thoughts = {k: v for k, v in ((k, thought_as_of(t, asof)) for k, t in thoughts.items()) if v}
        instances = {k: i for k, i in instances.items() if i["created"] <= asof and not (i.get("deleted") and i["deleted"] <= asof)}
    else:
        thoughts = {k: t for k, t in thoughts.items() if not t.get("deleted")}
        instances = {k: i for k, i in instances.items() if not i.get("deleted")}
    return thoughts, instances
