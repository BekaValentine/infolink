/* Infolink front end: shared core. Plain JavaScript, no build step.

   HOW THE FRONT END FITS TOGETHER
   The page loads these files in order (see index.html). Each is a classic script, so their top-level
   functions and constants are shared globals; only code inside functions runs later, so a file may call
   anything defined in any file, but load-time statements (listeners, constants) may only use earlier files.
     core.js           state, helpers, loading and the render cycle (this file)
     workspaces.js     switching, creating, renaming and deleting workspaces
     relations.js      relationship lines: merge markers, the hover badge, inspecting a relationship
     neighbourhood.js  the Neighbourhood view: regions, cards, line routing, the flying-card transition
     lists.js          the Gaps, Timeline, Outline, Index and By frame views
     related.js        "Maybe related" suggestions (word similarity and other evidence)
     atlas.js          the whole-web views: Islands and Gazetteer
     reader.js         the reading pane: text, images, audio and video, anchors, transclusions
     dialogs.js        modal dialogs and pop-ups: linking, filling roles, notes, frames, versions
     query.js          the Query view (Infolink Query Language editor and results)
     ui.js             tooltips, themes, the reading-pane splitter and the search box
     events.js         the page-wide click handler (a table of actions) and other page-wide listeners
     main.js           starts everything

   THE RENDER CYCLE
   load() fetches the whole workspace from /api/state into S.data, then render() draws the view tabs,
   the current view (renderView) and the reading pane (renderReader). Changing focus is go(id), which
   records history and calls render(). Edits call the API and then load() again. Views that keep state
   between renders (the Neighbourhood stage, the Islands map, the Query editor) reuse their DOM when it is
   already on screen, so focus, scroll and zoom survive.

   CLICKS
   Interactive elements say what they do with data-* attributes (data-go="t_http", data-act="note", ...).
   One click listener in events.js looks the attribute up in a table of actions, so markup never needs
   its own listener. Views with complicated pointer handling (Islands, Query) also bind their own.

   CACHES
   Expensive derived data (S.atlasCache, S.islandsCache, S.similarityCache) records the S.data it was built
   from and is rebuilt when load() replaces S.data with a new object.

   GLOSSARY: how the code's names map onto what people see
     thought           a note, image, recording or web page (D().thoughts)
     instance, inst    a relationship: one use of a frame, with thoughts filling its roles (D().instances)
     frame, role       a kind of relationship and its parts; roles point up, down or to the side (dir)
     anchor            the part of a thought a filler points at: a passage, a time range or an image region
     view              one of the tabs (Neighbourhood, Islands, ...); S.view holds the current one
     isl, island       Islands view; an island is a group of connected thoughts
     bundle, bi        three or more thoughts in one relationship, drawn as lines merging at a marker;
                       data-bi on a line or card names the relationship it belongs to
     IQL, iql          Infolink Query Language
     asof              the time scrubber: when set, the web is shown as it was then, read-only
*/
"use strict";

// All front-end state. Everything the views remember lives here, so it is in one place to read.
const S = {
  // the workspace and what is on screen
  ws: null,                 // id of the workspace this tab shows; sent with every API request
  data: null,               // the whole workspace from /api/state; read it through D()
  active: null,             // id of the focused thought or relationship
  inspect: null,            // a relationship being inspected in the reading pane without moving focus
  view: "neighbourhood",    // the current view (see VIEWS)
  shownView: null,          // the view renderView last drew, to notice a switch
  history: [],              // focus history, for Back
  asof: null,               // the time scrubber's date, or null for now
  range: null,              // [first, last] timestamps the scrubber can reach
  // settings remembered in config.json
  readerW: null,            // reading pane width in px
  tileScale: null,          // Neighbourhood card size, 0.6 to 1.4
  marker: null,             // merge marker style: "tilde" or "tie"
  // per-view state
  neighbourhoodFocus: null, // the thought the Neighbourhood stage was last drawn for (to animate changes)
  islands: null,            // Islands: { vb: view box, keyClosed, panned }
  connecting: null,         // Islands: a connection being drawn from the + handle, { from }
  lastIslandClick: null,    // Islands: the previous click, to recognise a double-click across redraws
  islandsRelaid: false,     // Islands: the layout was just rebuilt by the re-arrange button
  gazetteer: null,          // Gazetteer: { order, detail }
  index: null,              // Index: filters and sort
  byFrame: null,            // By frame: the frame shown
  query: null,              // Query: { src, result, err, side, ac }
  frameEdit: null,          // the frame open in the Frames dialog
  laneList: null,           // reader: the audio/video lanes on screen
  marks: {},                // reader: in and out points being marked on a recording, by thought id
  cleanup: null,            // reader: a function to call before the pane is redrawn (stops media, timers)
  rawFrames: null,          // frames as stored, before the theme recolours their roles
  // caches, rebuilt when S.data changes (see CACHES above)
  atlasCache: null,
  islandsCache: null,
  similarityCache: null,
  // timers
  declutterTimer: 0, tileScaleTimer: 0,
};
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const D = () => S.data;
// the round badge with a thought's kind letter (T, I, V, A, W); small for dense lists
const kindBadge = (kind, small) => `<span class="rd ${kind}${small ? " sm" : ""}">${KIND_LETTER[kind] || "T"}</span>`;
const KIND_LETTER = { note: "T", image: "I", video: "V", audio: "A", web: "W", frame: "F" };
const VIEWS = [
  ["neighbourhood", "N", "Neighbourhood"], ["islands", "L", "Islands"], ["gazetteer", "Z", "Gazetteer"],
  ["index", "I", "Index"], ["byframe", "F", "By frame"],
  ["gaps", "G", "Gaps"], ["timeline", "T", "Timeline"], ["outline", "O", "Outline"], ["query", "Q", "Query"],
];

// ------------------------------------------------------------------ helpers
async function api(method, path, body, raw) {
  const opt = { method, headers: {} };
  if (S.ws) opt.headers["X-Infolink-Workspace"] = S.ws;
  if (raw) { opt.body = raw.body; opt.headers["X-Filename"] = encodeURIComponent(raw.name); }
  else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers["Content-Type"] = "application/json"; }
  const r = await fetch(path, opt);
  const j = await r.json().catch(() => ({}));
  if (r.status === 423) toast(j.error || "Infolink is locked");
  if (!r.ok) { const err = new Error(j.error || r.statusText); err.detail = j; throw err; }
  return j;
}
// A #rrggbb colour as rgba() with alpha a.
function hexA(hex, a) {
  const h = (hex || "#1E1F1C").replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
// A short message at the bottom of the screen that fades by itself.
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600);
}
const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never";
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const isInst = (id) => !!(D().instances[id]);
const T = (id) => D().thoughts[id];
const title = (id) => isInst(id) ? instTitle(D().instances[id]) : (T(id)?.title ?? "Missing");
const frameOf = (inst) => D().frames[inst.frame] || { name: inst.frame, roles: [] };
const roleDef = (frame, name) => frame.roles.find((r) => r.name === name) || { name, dir: "side", color: "#7D8A93", phrase: "", core: false };
const readonly = () => !!S.asof;
// Locked: config.json says "locked": true, so the server refuses every change (see ui.js, "Locked").
const locked = () => !!D()?.config?.locked;
// Nothing can be changed right now: looking at the past, or locked. Guards editing gestures; buttons that edit
// are hidden when looking at the past and shown disabled when locked.
const cantEdit = () => readonly() || locked();
const kindOf = (id) => isInst(id) ? "frame" : (T(id)?.kind || "note");

// Fill a role phrase with names. Leave out "self" (the thought the sentence is about), so a one-role
// frame like Jump reads "relates to B", not "relates to A and B".
function fillPhrase(phrase, inst, self) {
  return (phrase || "").replace(/\{([^}]+)\}/g, (_, r) => {
    const all = (inst.roles[r] || []).filter((f) => T(f.thought));
    const others = all.filter((f) => f.thought !== self);
    const names = (others.length ? others : all).map((f) => T(f.thought).title);
    return names.length ? names.join(" and ") : `[${r}?]`;
  });
}
// A relationship's title: its frame and the thoughts in it, e.g. "Review: Mark Frisse, The Web paper".
function instTitle(inst) {
  const fr = frameOf(inst);
  const lead = fr.roles.map((r) => (inst.roles[r.name] || [])[0]).find((f) => f && T(f.thought));
  return lead ? `${fr.name}: ${T(lead.thought).title}` : fr.name;
}
// Every relationship a thought is in: [{inst, frame, role it fills}].
function participations(id) {
  const out = [];
  for (const inst of Object.values(D().instances)) {
    const fr = frameOf(inst);
    for (const [rname, fillers] of Object.entries(inst.roles)) {
      fillers.forEach((f) => { if (f.thought === id) out.push({ inst, frame: fr, role: roleDef(fr, rname), filler: f }); });
    }
  }
  return out;
}
// The core roles a relationship has left empty (its gaps).
function emptyCore(inst) {
  return frameOf(inst).roles.filter((r) => r.core && !(inst.roles[r.name] || []).length);
}
// The thought with this title (ignoring case), if any.
function findByTitle(t) {
  const key = t.trim().toLowerCase();
  return Object.values(D().thoughts).find((x) => x.title.toLowerCase() === key);
}


// ---------------------------------------------------------------- loading
async function load() {
  const data = await api("GET", "/api/state" + (S.asof ? `?asof=${encodeURIComponent(S.asof)}` : ""));
  // the workspace this tab was showing is gone (deleted elsewhere): start afresh in the one we were given
  if (S.ws && data.workspace.id !== S.ws) resetForWorkspace();
  S.ws = data.workspace.id;
  S.data = data;
  renderWorkspace();
  applyLock();
  S.rawFrames = S.data.frames;
  S.data.frames = themedFrames(S.rawFrames);
  if (!S.readerW) setReaderWidth(D().config.readerWidth || 480, false);
  if (!S.marker) S.marker = D().config.bundleMarker === "tie" ? "tie" : "tilde";
  if (!S.tileScale) S.tileScale = Math.min(1.4, Math.max(.6, +D().config.tileScale || 1));
  if (S.inspect && !isInst(S.inspect)) S.inspect = null;
  if (!S.asof || !S.range) {
    const st = D().stamps.map((s) => Date.parse(s));
    S.range = [Math.min(...st), Date.parse(D().now)];
  }
  if (!S.active || !(T(S.active) || isInst(S.active))) {
    const h = decodeURIComponent(location.hash.slice(1));
    S.active = (h && (D().thoughts[h] || D().instances[h])) ? h : (D().config.home && T(D().config.home) ? D().config.home : Object.keys(D().thoughts)[0]);
  }
  S.history = S.history.filter((id) => T(id) || isInst(id));
  if (!S.history.length && S.active) S.history = [S.active];
  render();
}

// Focus a thought or relationship. viaInst is the relationship followed to get there; its use is counted.
function go(id, viaInst) {
  if (!id || !(T(id) || isInst(id))) return;
  if (viaInst && !cantEdit()) api("POST", `/api/instances/${viaInst}/use`).then(() => { const i = D().instances[viaInst]; if (i) i.uses = (i.uses || 0) + 1; }).catch(() => {});
  if (S.history[S.history.length - 1] !== id) {
    S.history.push(id);
    if (S.history.length > 50) S.history.shift();
  }
  S.active = id;
  S.inspect = null;
  history.replaceState(null, "", "#" + encodeURIComponent(id));
  render();
}

// ----------------------------------------------------------------- render
function render() {
  if (!D()) return;
  renderViewTabs();
  renderView();
  renderReader();
  $("#back").disabled = S.history.length < 2;
}

// Return focus to the previous thought in the history.
function back() {
  if (S.history.length < 2) return;
  S.history.pop();
  S.active = S.history[S.history.length - 1];
  S.inspect = null;
  history.replaceState(null, "", "#" + encodeURIComponent(S.active));
  render();
}

// The row of view tabs above the map.
function renderViewTabs() {
  $("#view-tabs").innerHTML = VIEWS.map(([k, l, name]) =>
    `<button role="tab" aria-selected="${S.view === k}" data-view="${k}" data-tip="${k}"><span class="rd">${l}</span>${name}</button>`).join("");
}

// ------------------------------------------------------------------ views
// Draw the current view. Switching to another view first closes anything floating over the old one.
function renderView() {
  const v = $("#view");
  if (S.view !== S.shownView) { closeFloating(); S.shownView = S.view; }
  ({ neighbourhood: renderNeighbourhood, islands: renderIslands, gazetteer: renderGazetteer, index: renderIndex, byframe: renderByFrame, gaps: renderGaps, timeline: renderTimeline, outline: renderOutline, query: renderQuery })[S.view](v);
}

// Close everything that floats over a view: pop-up menus and tool panels (like the Neighbourhood's + menu),
// the Link button beside a selection, the relationship badge, and a connection being drawn in Islands.
function closeFloating() {
  $("#pop").hidden = true;
  $("#link-sel").hidden = true;
  hideRelBadge();
  if (S.connecting) islConnEnd($(".isl-svg"));
}

// Frames with one role pointing up and one pointing down form the vertical axis: broader above, more specific below.
function hierFrames() {
  const out = {};
  for (const [fid, fr] of Object.entries(D().frames)) {
    if (fr.roles.length !== 2) continue;
    const up = fr.roles.find((r) => r.dir === "up"), down = fr.roles.find((r) => r.dir === "down");
    if (up && down) out[fid] = [up, down];
  }
  return out;
}
