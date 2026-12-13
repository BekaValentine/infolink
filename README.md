# Infolink

A local hypermedia knowledge organizer. Thoughts (notes, images, audio, video and captured web pages) are joined by frames: structured relationships in which every participant plays a named role.

## Contributing / PRs

DO NOT SEND ME PRs.

Feel free to make feature requests but do NOT make PRs, I am NOT going to merge them. I don't want to deal with slop mods. I have taste and discretion, MY vibecode isn't slop, thank you very much.

## Run it

You need Python 3.9 or newer. Nothing else needs installing.

```
python3 server.py
```

Then open http://127.0.0.1:8765. To use a different port, change `port` in `config.json`, or run `INFOLINK_PORT=9000 python3 server.py`.

## Where everything lives

All data and settings are JSON files in this folder:

| File | What it holds |
| --- | --- |
| `config.json` | Shared settings: port, default theme, the workspace opened last, reading pane width, card size, merge marker, fetch settings, `locked` (see below), and the word list that suggests frames |
| `workspaces/<id>/workspace.json` | A workspace's name, creation date and home thought |
| `workspaces/<id>/data/thoughts.json` | Every thought, with its full version history (see Versions on any note) |
| `workspaces/<id>/data/frames.json` | Frame definitions: roles, compass directions, colours, phrases (each workspace has its own) |
| `workspaces/<id>/data/instances.json` | Relationships: which thought fills which role, with anchors |
| `workspaces/<id>/data/suggestions.json` | Frame suggestions found in your notes, and which you accepted or dismissed |
| `workspaces/<id>/data/dismissals.json` | Pairs of thoughts you marked as not related, so they aren't suggested again |
| `workspaces/<id>/data/pages.json` | For captured web pages: a fingerprint of the text, health checks, and the Wayback Machine link |
| `workspaces/<id>/data/queries.json` | Your recent queries in the Query view |
| `workspaces/<id>/media/` | Images, audio and video added to that workspace |

Themes are CSS files in `static/themes/`. The theme Infolink opens with is `defaultTheme` in `config.json`. Choosing a theme with the Theme button updates it, and you can also edit it by hand: use the theme's file name without `.css`, such as `"hazard-sign"`.

HTML exports are written to `exports/<workspace id>/`; the exports folder is shared. Deleting `workspaces/` and `config.json` resets Infolink to the example web the next time it starts. An older install that kept `data/` and `media/` in the app folder is moved into a workspace called "My workspace" (`workspaces/main`) the first time this version starts.

**Workspaces.** Each workspace is a separate web with its own thoughts, relationships, frames and media. The button beside the Infolink name switches between them, makes a new one (with the built-in frames and one starting note), renames the current one, or deletes another (its folder moves to `workspaces/.deleted`). Each browser tab sends its workspace with every request (`X-Infolink-Workspace`, or `?ws=` on media links), so two tabs can show two workspaces. API: `GET /api/workspaces`, `POST /api/workspaces {name}`, `POST /api/workspaces/<id>/open`, `PUT /api/workspaces/<id> {name}`, `DELETE /api/workspaces/<id>`.

## Using it

The full user guide is built in: choose **Guide** in the header, or open http://127.0.0.1:8765/guide. It is the file `static/guide.html`. A quick summary:

- **The map.** The focused thought sits in the middle. Broader thoughts are above it and more specific ones below. On the left are its siblings: other thoughts under the same broader thought, joined by faint links to that broader thought rather than to the focus, since they aren't related to it directly. On the right is everything the focused thought is related to through other frames (causes, effects, evidence, objections, reviews and so on). A link gets heavier each time you follow it. When a region holds more than fits, it scrolls on its own, and links follow the cards and fade as they scroll out of view. Clicking a card moves it smoothly into the centre while the rest of the map rearranges. Resizing the window only rescales the map; nothing moves around.
- **Zones.** Solid borders are your Vault. Dashed borders are Frontier web pages, which may change or disappear.
- **Adding related thoughts.** The focused card has a + button. Type a title, new or existing, then choose where it goes: above (broader), below (more specific), left (a sibling under one of the broader thoughts), or right (any other frame, such as cause, evidence or objection). When a frame instance is focused, + adds someone to one of its roles.
- **Search.** The search box asks the server (`GET /api/search?q=…`), which ranks thoughts containing every word: exact title, title prefix, title word, title, then text, with a snippet.
- **Query.** The Query view runs Infolink Query Language, a Datalog whose predicates are frames with role names as keyword arguments (`review(reviewer: R, verdict: V)`), repeatable to match several fillers of one relationship. It has `@"Title"` thought references, `~"text"` matching, `none`, `not`, comparisons, `R = frame(...)`, the built-ins `thought(...)` and `relation(...)`, anchor patterns with `at`, and (recursive) rules. Queries run on the server (`POST /api/query {source}`, in `query.py`): rules are evaluated bottom-up, semi-naively, after a magic-sets rewrite that limits them to what the query asks about. Recent queries are kept per workspace in `data/queries.json`. The editor highlights syntax in the theme's colours and autocompletes frames, roles and thoughts.
- **Relationship lines.** Every line on the Neighbourhood and Islands maps stands for a relationship: hover it for a badge naming the frame and its roles, click it to inspect the relationship in the reading pane without leaving the focused thought. Relationships of three or more thoughts are drawn as a bundle merging at a marker, a tilde in a dot or a cable tie, chosen with a small toggle in either view and saved as `bundleMarker` in `config.json`.
- **Neighbourhood layout.** General and Specific keep to the middle and reach the top and bottom edges; the side columns run nearly full height. Lines meet each card on the side facing the focus, and cards are solid. A sibling related in several ways gets a line for each. The card-size buttons (− and +, 60–140%) in the map's bottom-left corner, beside the merge-marker toggle, fit more or fewer cards; saved as `tileScale`.
- **Unlinking.** Each relationship in the reading pane has a × (click it twice); so does each thought on a relationship's own page. Clicking a segment in an audio or video lane gives a menu to play it, open what it links to, or unlink that excerpt. Unlinking removes one thought or excerpt from the relationship, or the whole relationship if fewer than two thoughts would remain (`POST /api/instances/<id>/unlink`).
- **Linking.** Select words in a note or page, drag a box on an image, or mark in and out points on audio or video, then pick a frame and roles. Roles left empty show up as gaps.
- **Note syntax.** `[[Title]]` folds another thought in inline. `{{transclude:THOUGHT_ID|exact words}}` quotes another note live and warns you if the source changes. Use "Copy transclusion" to get the code. At the bottom of each thought's reading pane, "Transcluded in other thoughts" lists every thought that quotes it, the words quoted, and whether each quote still matches. Pointing at a quote highlights it in the text.
- **Maybe related.** Infolink suggests thoughts that might be related to the focused one, each with its reasons. It looks for: another thought's title named in this one's text, or this one's named in another's; `[[links]]` and transclusions that aren't relationships yet; frame words such as "because" in the same sentence as a mention, which also suggest the frame and roles; similar wording; and thoughts added within 15 minutes of each other, or web pages from the same site. Similar wording compares only distinctive words: common words ("the", "and", "however" and about 250 others) are never compared, and any word used in more than 30% of thoughts is ignored once there are eight or more, so only words that set a thought apart count. Suggestions appear under "Maybe related" in the reading pane, and as dotted cards on the map when the focused thought has no relationships. Choose Link to connect one, with the frame filled in when one was detected (otherwise Jump), or × to never suggest that pair again. Everything is worked out locally.
- **Frame suggestions.** Words listed in `config.json` under `lexicon` (such as "because" or "rejected") get a dotted underline. Click one to add that frame.
- **Views.** Neighbourhood (the map); two views of everything at once: Islands (a pan-and-zoom map where each group of connected thoughts is an island and loose thoughts sit on a shore; zoom in to get a + handle beside each thought: click one, then click another thought to link them and choose the frame, or click the water to cancel. The map re-lays itself out when a link or unlink moves thoughts between islands or the loose shore; ⟳ tidies it after other changes), Gazetteer (a card per island with its shape, counts and a tree from its broadest thoughts down); Index (every thought in one list, filtered by words, kind, zone, frame or "unconnected only", and sorted by title, date, connections or kind); By frame (pick a frame to see every relationship of that kind and who fills each role); Gaps (relationships with an empty core role, their roles listed alphabetically); Timeline (every thought, newest at the top); and Outline (broader and narrower thoughts as an indented list). Rest the pointer on a view's button, or on an entry in the line key, for a second to see what it means, with an example.
- **Reading pane width.** Drag the line between the map and the reading pane to resize it (or focus it and use the arrow keys; double-click resets it). The width is saved as `readerWidth` in `config.json`.
- **Back.** The Back button returns to the thought you were on before.
- **Web pages.** "Capture page" records the address, title and a fingerprint of the text, and asks the Internet Archive's Wayback Machine to save a copy; Infolink keeps no copy itself and links to the archived one instead. "Check now" tells you whether the live page is unchanged, has changed, or is gone. "Archive now" asks the Wayback Machine for a fresh copy (this can take a minute). Write your own notes on a page with Edit, and anchor links to them.
- **Locking.** Set `"locked": true` in `config.json` to make Infolink read-only, without a restart. The server refuses every change, export and clip with 423 Locked (`server.route` marks the few POSTs that are allowed: queries, opening a workspace, display settings and link-use counts, which skip their writes) and serves everything as it is. The lock is also checked at the moment of every write (`store.write_json` refuses anything inside `workspaces/`, and media, export and workspace-folder writes call `check_unlocked`), so a slow request or background job that began before you locked it saves nothing afterwards; a write to `config.json` always keeps the `locked` value on disk. `true`, `1` and `"true"` lock it; `false`, `0`, `"false"`, `"off"` or a missing key don't. The front end shows a Locked label in the header and disables every button that would change something, with a lock icon and an explanation on hover (`static/ui.js`, "Locked").
- **Web clipper.** A bookmarklet, installed from the Guide's "Clipping from the web" section, that adds a toolbar to any web page: queue passages of text (Add selection) and pictures, video and sound (Pick media, then click them; In and Out mark part of a recording), add a note, and Send. A small Infolink window saves the clip and the toolbar takes itself off the page, leaving it as it was. The page becomes a web thought, each passage a Frontier note with a link back to that spot on the page, each file an image, video or audio thought with its own copy, all linked to the page with Part of; the note goes in the Vault. Send with nothing queued saves just the page. A second bookmarklet, Capture page (`static/capture.js`), does only that, with no toolbar: it opens the clip window with the page's address in its #fragment. Clips carry a private key (`clipToken` in `config.json`) so other sites can't post into Infolink.
- **Themes.** Use the Theme button to switch between Leaf (the default), Soft Club, Y2K, Factory Pomo, Monokai, Dracula, Nord, Solarized Light, LCARS, Metal Ice, Amber HUD, Phosphor, Transmission, Blue Glass, Halftone Clash, Mono Scan and Hazard Sign; your choice is remembered. To make your own, copy `static/themes/leaf.css`, which lists every variable a theme can set, give it a new name on its `@name` line, and change the values. A theme file can also add ordinary CSS rules. New files appear in the picker straight away. Each theme ends with a *text centring* block of fixed paddings that put its font's letters and symbols in the middle of buttons and kind circles; a new theme with a different font needs its own values there, because each font sits its glyphs differently.
- **Logo.** The logo is the Ghost Dot: a lowercase i whose dot is linked to a dashed copy of itself, a nod to transclusion. Each theme draws its own version as an SVG in `static/themes/logos/`, named after the theme file, and points to it with the `--logo` variable. The header and the browser tab icon both follow the current theme. A new theme without its own logo uses Leaf's.
- **Frames.** Edit the built-in frames or add your own, with any number of roles. A two-role frame with one role set to up and the other to down becomes part of the vertical axis; roles set to side appear on the right.

The example media (`sample-media/demo-clip.mp4`, `sample-media/interview-tone.wav` and `sample-media/early-hypertext-map.svg`) are generated placeholders to try anchoring with; they are copied into the example workspace when it is made.

Infolink listens only on 127.0.0.1 and has no login, so keep it that way unless you add your own access control.

## For developers: how the code is laid out

Infolink has no build step and no dependencies beyond Python 3's standard library and a browser.

**Server (Python).** `server.py` is the web server: an HTTP handler whose API is a table of routes, one
method per endpoint, each marked with `@route("POST", r"/api/thoughts")` and a docstring. The rest is in
modules: `store.py` (files on disk, the data model, and which workspace a request is in: read this first),
`model.py` (thoughts, history, frame suggestions), `workspaces.py`, `webcapture.py` (capturing pages, health
checks, the Wayback Machine), `clip.py` (the web clipper: its token, its bookmarklet, saving clips), `exports.py`, `themes.py`, `reads.py` (the whole-workspace state, search and
queries), `query.py` (Infolink Query Language), `frames.py` (the built-in frames) and `seed.py` (the example
workspace).

**Front end (JavaScript).** Plain scripts in `static/`, loaded in order by `index.html` and sharing globals.
`core.js` starts with an overview of how they fit together (the render cycle, the state object `S`, how
clicks are handled) and a glossary mapping the code's names to what people see. Then one file per area:
`workspaces.js`, `relations.js`, `neighbourhood.js`, `lists.js`, `related.js`, `atlas.js` (Islands,
Gazetteer), `reader.js`, `dialogs.js`, `query.js`, `ui.js` and `events.js` (the page-wide click
handler, a table of actions keyed by `data-*` attribute), with `main.js` last.

The web clipper is `static/clipper.js`, which runs inside other sites' pages (its opening comment explains how it
stays out of their way and how clips travel), and `static/clip.html`, the window that receives and saves clips.

`static/query.js` keeps a copy of the query language's tokenizer for highlighting; it must be changed
together with `query.py`.
