"""First run: writes config.json (shared settings) and the example workspace, a small web about the early
history of hypertext, into workspaces/example/ with copies of the sample media.

Runs automatically when config.json is missing or there are no workspaces. To start over, stop Infolink and
delete workspaces/ and config.json.
"""

import json
import os

from frames import FRAMES

CONFIG = {
    "appName": "Infolink",
    "host": "127.0.0.1",
    "port": 8765,
    "home": "t_webpaper",
    "defaultTheme": "leaf",
    "readerWidth": 480,
    "workspace": "example",
    "bundleMarker": "tilde",
    "tileScale": 1,
    "logRequests": False,
    "userAgent": "Mozilla/5.0 (Infolink personal knowledge organizer)",
    "fetchTimeoutSeconds": 15,
    "fetchMaxBytes": 3000000,
    "archiveTimeoutSeconds": 120,
    "kindLabels": {"note": "T", "image": "I", "video": "V", "audio": "A", "web": "W", "frame": "F"},
    "lexicon": {
        "rejected": {"frame": "review", "role": "Submission"},
        "turned down": {"frame": "review", "role": "Submission"},
        "reviewed": {"frame": "review", "role": "Submission"},
        "because": {"frame": "causation", "role": "Effect"},
        "led to": {"frame": "causation", "role": "Cause"},
        "caused": {"frame": "causation", "role": "Cause"},
        "contradicts": {"frame": "objection", "role": "Objection"},
        "however": {"frame": "objection", "role": "Objection"},
        "shows that": {"frame": "evidence", "role": "Evidence"},
        "for example": {"frame": "example", "role": "Example"},
        "bought": {"frame": "commerce", "role": "Buyer"},
        "sold": {"frame": "commerce", "role": "Seller"}
    }
}




# The longer note texts of the example web
WEBPAPER = (
    "Tim Berners-Lee and Robert Cailliau sent a paper on the World Wide Web to Hypertext ’91 in San Antonio. "
    "The committee rejected it, so the pair showed the system at a demo table instead.\n\n"
    "The design kept only one-way links embedded in pages. Anyone could publish and link without asking, "
    "and no central database had to approve anything.\n\n"
    "That same choice is why links break: a target can move or vanish and nothing warns the pages that point at it.\n\n"
    "[[The 1989 CERN proposal]]\n\n"
    "{{transclude:t_designnotes|The design traded link integrity for scale.}}"
)

DESIGNNOTES = (
    "Notes on the Web's design choices.\n\n"
    "The design traded link integrity for scale. One-way links, no central link database, "
    "and an error page instead of a guarantee.\n\n"
    "Richer systems such as Intermedia, Microcosm and Hyper-G kept links in a separate store, which let them "
    "promise more but tied them to a shared service."
)

MOSAIC = (
    "My notes on this page. NCSA Mosaic was a graphical web browser released in 1993.\n\n"
    "It showed images inline with text, which made the Web far easier for newcomers to use.\n\n"
    "Its popularity helped the Web overtake Gopher and other systems for sharing information on the Internet."
)


def T(tid, kind, title, created, body="", zone="vault", **extra):
    """An example thought."""
    t = {"id": tid, "kind": kind, "title": title, "body": body, "zone": zone, "media": None, "url": None,
         "created": created, "updated": created, "deleted": None}
    t.update(extra)
    t["versions"] = [{"at": created, "title": title, "body": body, "zone": zone}]
    return t


def anchor(body, quote):
    """A text anchor on the words `quote` in body."""
    i = body.index(quote)
    return {"type": "text", "start": i, "end": i + len(quote), "quote": quote}


def I(iid, frame, roles, created, uses=0, provenance="you"):
    """An example relationship."""
    return {"id": iid, "frame": frame, "roles": roles, "provenance": provenance,
            "created": created, "deleted": None, "uses": uses}


def F(tid, anc=None):
    """A role filler: a thought, optionally anchored."""
    return {"thought": tid, "anchor": anc}


def run(app_dir, ws_id="example", name="Example: the early Web"):
    """Write the example web into workspaces/<ws_id>, with copies of the sample media, and config.json if missing."""
    import shutil
    ws = os.path.join(app_dir, "workspaces", ws_id)
    data = os.path.join(ws, "data")
    os.makedirs(data, exist_ok=True)
    cfg_path = os.path.join(app_dir, "config.json")
    if not os.path.exists(cfg_path):
        with open(cfg_path, "w", encoding="utf-8") as f:
            json.dump({**CONFIG, "workspace": ws_id}, f, indent=2, ensure_ascii=False)
    with open(os.path.join(ws, "workspace.json"), "w", encoding="utf-8") as f:
        json.dump({"name": name, "created": "2026-01-12T10:00:00Z", "home": "t_webpaper"}, f, indent=2, ensure_ascii=False)

    media = os.path.join(ws, "media")
    os.makedirs(media, exist_ok=True)
    sample = os.path.join(app_dir, "sample-media")
    for fn in os.listdir(sample) if os.path.isdir(sample) else []:
        if not os.path.exists(os.path.join(media, fn)):
            shutil.copyfile(os.path.join(sample, fn), os.path.join(media, fn))
    have = set(os.listdir(media))

    thoughts = [
        T("t_research", "note", "Hypertext research, 1987–91", "2026-01-12T10:00:00Z",
          "The ACM Hypertext conferences from 1987 gathered systems like NoteCards, Intermedia, KMS and HyperCard. "
          "Most assumed links should be two-way and managed."),
        T("t_enquire", "note", "ENQUIRE (1980)", "2026-01-20T10:00:00Z",
          "Berners-Lee's personal linked notebook at CERN, written during a 1980 consultancy."),
        T("t_proposal", "note", "The 1989 CERN proposal", "2026-02-03T10:00:00Z",
          "Berners-Lee's March 1989 proposal for managing CERN's scattered knowledge. "
          "His manager annotated it “Vague, but exciting.”"),
        T("t_webpaper", "note", "The Web paper (1991)", "2026-02-18T10:00:00Z", WEBPAPER),
        T("t_designnotes", "note", "Web design notes", "2026-03-02T10:00:00Z", DESIGNNOTES),
        T("t_http", "note", "HTTP", "2026-03-10T10:00:00Z", "The Web's request and response protocol."),
        T("t_html", "note", "HTML", "2026-03-10T10:05:00Z", "The Web's markup language, with links embedded as anchor elements."),
        T("t_url", "note", "URL", "2026-03-10T10:10:00Z", "The Web's address for a resource. Anyone can mint one."),
        T("t_oneway", "note", "One-way links let anyone publish", "2026-04-04T10:00:00Z",
          "Because a link needs nothing from its target, no one has to ask permission to link."),
        T("t_spaghetti", "note", "Links that can break are spaghetti", "2026-04-04T10:30:00Z",
          "A 1991 reviewer's view: a system whose links can break is like a program full of gotos."),
        T("t_linkrot", "note", "Link rot", "2026-05-15T10:00:00Z",
          "Links that no longer resolve. A 2024 Pew Research Center study found 38% of pages from 2013 were gone a decade later."),
        T("t_frisse", "note", "Mark Frisse", "2026-06-01T10:00:00Z", "A reviewer at Hypertext ’91."),
        T("t_ht91", "note", "Hypertext ’91", "2026-06-01T10:10:00Z",
          "The third ACM Hypertext conference, San Antonio, December 1991."),
        T("t_verdict", "note", "Rejected; shown at a demo table", "2026-06-01T10:20:00Z",
          "The paper was not accepted; Berners-Lee and Cailliau demonstrated the Web at a table instead."),
        T("t_mosaic", "web", "NCSA Mosaic", "2026-07-08T10:00:00Z", MOSAIC, zone="frontier",
          url="https://en.wikipedia.org/wiki/Mosaic_(web_browser)"),
        T("t_notecards", "note", "NoteCards (about 1985)", "2026-01-14T10:00:00Z",
          "Xerox PARC's hypertext system with typed links and browser cards that showed the link structure."),
        T("t_intermedia", "note", "Intermedia (1985)", "2026-01-15T10:00:00Z",
          "Brown University's system. It kept links in a separate database, so every link was two-way."),
        T("t_hypercard", "note", "HyperCard (1987)", "2026-01-16T10:00:00Z",
          "Bill Atkinson's stack-and-card tool, free with every Mac. Single-user and offline."),
        T("t_gopher", "note", "Gopher (1991)", "2026-09-21T10:00:00Z",
          "A menu-based Internet information system from the University of Minnesota."),
    ]
    if "early-hypertext-map.svg" in have:
        thoughts.append(T("t_map", "image", "Map of early hypertext systems", "2026-08-02T10:00:00Z",
                          "A sketch map: research systems on the left, personal-computer tools in the middle, the Web on the right.",
                          media="early-hypertext-map.svg"))
    if "interview-tone.wav" in have:
        thoughts.append(T("t_audio", "audio", "Interview excerpt (demo audio)", "2026-10-05T10:00:00Z",
                          "A placeholder recording for trying out waveform anchors and speaker lanes.",
                          media="interview-tone.wav"))
    if "demo-clip.mp4" in have:
        thoughts.append(T("t_video", "video", "Lecture clip (demo video)", "2026-11-12T10:00:00Z",
                          "A placeholder clip for trying out the film strip and role lanes.",
                          media="demo-clip.mp4"))
    th = {t["id"]: t for t in thoughts}

    # a later edit, so the time scrubber has history to show
    th["t_webpaper"]["versions"].insert(0, {"at": "2026-02-18T09:00:00Z", "title": "Web paper",
                                            "body": "Notes to come on the 1991 Web paper.", "zone": "vault"})
    th["t_webpaper"]["created"] = "2026-02-18T09:00:00Z"

    instances = [
        I("i_gen", "generalization", {"General": [F("t_research")], "Specific": [F("t_webpaper")]}, "2026-02-18T11:00:00Z", 6),
        I("i_gen2", "generalization", {"General": [F("t_research")], "Specific": [F("t_notecards")]}, "2026-01-14T11:00:00Z", 2),
        I("i_gen3", "generalization", {"General": [F("t_research")], "Specific": [F("t_intermedia")]}, "2026-01-15T11:00:00Z", 1),
        I("i_gen4", "generalization", {"General": [F("t_research")], "Specific": [F("t_hypercard")]}, "2026-01-16T11:00:00Z", 3),
        I("i_part1", "part_of", {"Whole": [F("t_webpaper")], "Part": [F("t_http")]}, "2026-03-10T11:00:00Z", 3),
        I("i_part2", "part_of", {"Whole": [F("t_webpaper")], "Part": [F("t_html")]}, "2026-03-10T11:01:00Z", 2),
        I("i_part3", "part_of", {"Whole": [F("t_webpaper")], "Part": [F("t_url")]}, "2026-03-10T11:02:00Z", 1),
        I("i_cause1", "causation", {"Cause": [F("t_proposal")], "Effect": [F("t_webpaper")]}, "2026-02-19T11:00:00Z", 9),
        I("i_prec", "precedence", {"Before": [F("t_enquire")], "After": [F("t_webpaper")]}, "2026-02-20T11:00:00Z", 0),
        I("i_cause2", "causation", {"Cause": [F("t_webpaper")], "Effect": [F("t_mosaic")]}, "2026-07-08T11:00:00Z", 12),
        I("i_cause3", "causation", {"Cause": [F("t_webpaper", anchor(WEBPAPER, "a target can move or vanish and nothing warns the pages that point at it"))],
                                    "Effect": [F("t_linkrot")]}, "2026-05-15T11:00:00Z", 4),
        I("i_evid", "evidence", {"Evidence": [F("t_oneway")],
                                 "Claim": [F("t_webpaper", anchor(WEBPAPER, "Anyone could publish and link without asking"))]},
          "2026-04-04T11:00:00Z", 5),
        I("i_obj", "objection", {"Objection": [F("t_spaghetti")],
                                 "Claim": [F("t_webpaper", anchor(WEBPAPER, "That same choice is why links break"))]},
          "2026-04-04T11:30:00Z", 3),
        I("i_review", "review", {"Reviewer": [F("t_frisse")],
                                 "Submission": [F("t_webpaper", anchor(WEBPAPER, "The committee rejected it"))],
                                 "Venue": [F("t_ht91")], "Verdict": [F("t_verdict")],
                                 "Reason": [F("t_spaghetti")], "Review text": []}, "2026-06-01T11:00:00Z", 2),
        I("i_mosaic_ev", "evidence", {"Evidence": [F("t_mosaic", anchor(MOSAIC, "It showed images inline with text, which made the Web far easier for newcomers to use."))],
                                      "Claim": [F("t_oneway")]}, "2026-07-08T11:30:00Z", 1),
    ]
    if "t_map" in th:
        instances.append(I("i_map", "example", {"Concept": [F("t_research")],
                                                "Example": [F("t_map", {"type": "region", "x": 6, "y": 50, "w": 30, "h": 22})]},
                           "2026-08-02T11:00:00Z", 1))
    if "t_audio" in th:
        instances.append(I("i_audio", "evidence", {"Evidence": [F("t_audio", {"type": "time", "start": 2.0, "end": 4.5})],
                                                   "Claim": [F("t_spaghetti")]}, "2026-10-05T11:00:00Z", 1))
    if "t_video" in th:
        instances.append(I("i_video1", "evidence", {"Evidence": [F("t_video", {"type": "time", "start": 3.0, "end": 7.0})],
                                                    "Claim": [F("t_oneway")]}, "2026-11-12T11:00:00Z", 2))
        instances.append(I("i_video2", "objection", {"Objection": [F("t_video", {"type": "time", "start": 11.0, "end": 14.0})],
                                                     "Claim": [F("t_webpaper")]}, "2026-11-12T11:05:00Z", 1))
    ins = {i["id"]: i for i in instances}

    pages = {"t_mosaic": {"captured": "2026-07-08T10:00:00Z", "hash": None, "checks": [], "status": "unchecked", "checked": None,
                          "archive": {"url": "https://web.archive.org/web/2024/https://en.wikipedia.org/wiki/Mosaic_(web_browser)",
                                      "timestamp": "2024", "state": "archived"}}}

    def dump(name, value):
        """Write one store of the example workspace."""
        with open(os.path.join(data, f"{name}.json"), "w", encoding="utf-8") as f:
            json.dump(value, f, indent=2, ensure_ascii=False)

    dump("frames", FRAMES)
    dump("thoughts", th)
    dump("instances", ins)
    dump("suggestions", {})
    dump("pages", pages)
    dump("dismissals", {})
