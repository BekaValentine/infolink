"""Exporting a workspace as a static HTML site in exports/<workspace id>/, readable without Infolink."""

import html
import os
import re

from store import EXPORT_DIR, current_ws, load, now, ws_meta, check_unlocked


EXPORT_CSS = """body{font:16px/1.6 'Helvetica Neue',Helvetica,Arial,sans-serif;background:#E9E5DC;color:#1E1F1C;margin:0}
main{max-width:720px;margin:0 auto;padding:64px 24px}h1{font-size:44px;letter-spacing:-.03em;line-height:1.05;margin:0 0 8px}
.k{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#6B6A63}section{border-top:1px solid #C9C4B8;padding:28px 0}
h2{font-size:24px;letter-spacing:-.02em;margin:4px 0 12px}p{white-space:pre-wrap;margin:0 0 12px}blockquote{margin:0;padding:12px 16px;background:#F4F1EA}
a{color:#4F6D86}.rel{font-size:14px;color:#46463F}"""


def render_body_static(body, thoughts):
    """A note's text as static HTML: transclusions become quotations, [[links]] become emphasis."""
    def repl_tx(m):
        src = thoughts.get(m.group(1))
        quote = m.group(2)
        text = quote if quote else (src["body"] if src else "")
        cite = html.escape(src["title"]) if src else "missing source"
        return f"\u0000BQ{html.escape(text)}\u0001{cite}\u0002"
    body = re.sub(r"\{\{transclude:([\w-]+)(?:\|([^}]*))?\}\}", repl_tx, body or "")
    out = html.escape(body)
    out = re.sub(r"\[\[(.+?)\]\]", lambda m: f"<em>{m.group(1)}</em>", out)
    out = re.sub("\u0000BQ(.*?)\u0001(.*?)\u0002",
                 lambda m: f"<blockquote>{m.group(1)}<br><span class=k>from {m.group(2)}</span></blockquote>", out, flags=re.S)
    return out


def export_site():
    """Write the workspace as one static HTML page. Returns its path under exports/. Refused while locked."""
    check_unlocked()
    thoughts, frames, instances = load("thoughts"), load("frames"), load("instances")
    live = {k: v for k, v in thoughts.items() if not v.get("deleted")}
    wid = current_ws()
    folder = os.path.join(EXPORT_DIR, wid)
    check_unlocked()   # again, just before writing
    os.makedirs(folder, exist_ok=True)
    for t in live.values():
        rel = []
        for inst in instances.values():
            if inst.get("deleted"):
                continue
            ids = [f["thought"] for fs in inst["roles"].values() for f in fs]
            if t["id"] in ids:
                frame = frames.get(inst["frame"], {"name": inst["frame"], "roles": []})
                for role, fs in inst["roles"].items():
                    for f in fs:
                        if f["thought"] != t["id"] and f["thought"] in live:
                            rel.append(f"<div class=rel>{html.escape(frame['name'])} · {html.escape(role)}: "
                                       f"<a href='{f['thought']}.html'>{html.escape(live[f['thought']]['title'])}</a></div>")
        page = (f"<!doctype html><meta charset=utf-8><title>{html.escape(t['title'])}</title><style>{EXPORT_CSS}</style>"
                f"<main><div class=k><a href='index.html'>Index</a> · {t['kind']}</div><h1>{html.escape(t['title'])}</h1>"
                f"<p>{render_body_static(t.get('body', ''), thoughts)}</p><section>{''.join(rel)}</section></main>")
        with open(os.path.join(folder, f"{t['id']}.html"), "w", encoding="utf-8") as f:
            f.write(page)
    items = "".join(f"<div class=rel><a href='{t['id']}.html'>{html.escape(t['title'])}</a></div>"
                    for t in sorted(live.values(), key=lambda x: x["title"].lower()))
    with open(os.path.join(folder, "index.html"), "w", encoding="utf-8") as f:
        f.write(f"<!doctype html><meta charset=utf-8><title>Infolink export</title><style>{EXPORT_CSS}</style>"
                f"<main><div class=k>Exported {now()[:10]}</div><h1>{html.escape(ws_meta(wid)['name'])}</h1><section>{items}</section></main>")
    return f"{wid}/index.html"
