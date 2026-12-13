"""Themes: CSS files in static/themes/, each with a Ghost Dot logo in static/themes/logos/. The theme a page
opens with is config.json's defaultTheme (older installs used "theme")."""

import os
import re

from store import STATIC_DIR, config


THEME_DIR = os.path.join(STATIC_DIR, "themes")


def header_colour(path):
    """The first plain colour in a theme's --band-bg, so the picker can show its logo on the header it was drawn for."""
    with open(path, encoding="utf-8") as f:
        css = f.read()
    m = re.search(r"--band-bg:\s*([^;]+);", css)
    if not m:
        return "#222"
    hexes = re.findall(r"#[0-9A-Fa-f]{3,8}\b", m.group(1))
    if hexes:
        return hexes[0]
    ref = re.search(r"var\((--[\w-]+)", m.group(1))
    m2 = ref and re.search(re.escape(ref.group(1)) + r":\s*(#[0-9A-Fa-f]{3,8})", css)
    return m2.group(1) if m2 else "#222"


def list_themes():
    """Each .css file in static/themes is a theme. Its opening comment can carry
    @name, @description and @swatch lines for the theme picker."""
    out = []
    for fn in sorted(os.listdir(THEME_DIR)) if os.path.isdir(THEME_DIR) else []:
        if not fn.endswith(".css"):
            continue
        with open(os.path.join(THEME_DIR, fn), encoding="utf-8") as f:
            head = f.read(2000)
        meta = {}
        for k, v in re.findall(r"^\s*@(name|description|swatch)\s+([^\n*]+)", head, flags=re.M):
            meta.setdefault(k, v)
        tid = fn[:-4]
        logo = f"/static/themes/logos/{tid}.svg" if os.path.exists(os.path.join(THEME_DIR, "logos", f"{tid}.svg")) else ""
        out.append({"id": tid, "name": meta.get("name", tid).strip(),
                    "description": meta.get("description", "").strip(),
                    "swatch": meta.get("swatch", "").split(),
                    "logo": logo, "logoBg": header_colour(os.path.join(THEME_DIR, fn))})
    order = {"leaf": 0}
    return sorted(out, key=lambda t: (order.get(t["id"], 1), t["name"].lower()))


def current_theme():
    """The theme every page opens with: defaultTheme in config.json (older files called it theme)."""
    cfg = config()
    t = cfg.get("defaultTheme", cfg.get("theme", "leaf"))
    return t if os.path.exists(os.path.join(THEME_DIR, f"{t}.css")) else "leaf"
