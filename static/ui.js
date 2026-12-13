// Page furniture: tooltips on the view tabs and line key, themes, the reading-pane splitter, and the search box.

// Explanations for the views and the line key, shown after the pointer rests on one for a second.
const TIPS = {
  query: ["Query", "Ask the web a question in Infolink Query Language. Frames are predicates and roles are keywords, so review(reviewer: R, verdict: V) lists every reviewer with their verdict. Combine them with commas, “not” and rules.",
    "causation(effect: E), not causation(cause: E) finds the ends of causal chains."],
  neighbourhood: ["Neighbourhood", "One thought at a time, with what surrounds it: broader thoughts above, more specific ones below, siblings on the left, and its other relationships on the right.",
    "Focus “The Web paper (1991)” to see “Hypertext research” above it and HTTP, HTML and URL below."],
  islands: ["Islands", "A map of everything. Each group of connected thoughts is an island, with higher ground where links are dense; loose thoughts sit on the shore. Drag to pan and scroll to zoom.",
    "See at a glance that your Xanadu notes have never been connected to your Web notes."],
  gazetteer: ["Gazetteer", "Every island as a card: its shape, its size, and a tree from its broadest thoughts down, with other relationships listed beside each thought.",
    "Read down the Web paper island: Hypertext research, then the Web paper, then HTTP, HTML and URL."],
  index: ["Index", "Every thought in your Infolink in one list, including ones not connected to anything. Filter by kind, zone or frame, and sort by title, date or connections.",
    "Tick “Unconnected only” to find notes you haven't linked to anything yet."],
  byframe: ["By frame", "Pick a kind of relationship and see every instance of it, with who fills each role.",
    "Choose Causation to see every cause and effect you've recorded."],
  gaps: ["Gaps", "Every relationship with a core role nobody has filled yet: a list of the questions your research hasn't answered.",
    "A Review that names its reviewer and verdict but has no review text yet."],
  timeline: ["Timeline", "Every thought in the order you added it, newest at the top, grouped by month.",
    "Find the page you captured last week without remembering its title."],
  outline: ["Outline", "The up-and-down part of your web as an indented list: the broader thoughts above this one, then everything nested beneath it.",
    "“Hypertext research” with the Web paper under it, and HTTP, HTML and URL under that."],
  vault: ["Vault · solid line", "Your own thoughts. Links between them never break, and every edit is kept as a version.",
    "A note you wrote, like “Link rot”."],
  frontier: ["Frontier · dashed line", "A captured web page. The live page can change or disappear, so Infolink links to its copy in the Wayback Machine and checks the original.",
    "“NCSA Mosaic”, captured from Wikipedia."],
  locked: ["Locked", "This Infolink is read-only. You can browse, search and run queries, but nothing can be added, changed, captured, clipped or exported. To unlock it, set \"locked\" to false in config.json and reload."],
  "locked-btn": ["Locked", "Infolink is read-only, so this can't be used. To unlock it, set \"locked\" to false in config.json and reload."],
  gap: ["Gap · faint dashed line", "A role in a relationship that nobody fills yet. Click the empty card to fill it.",
    "“Add a review text” on a Review frame."],
};
(() => {
  const tip = document.createElement("div");
  tip.className = "tip"; tip.id = "tip"; tip.setAttribute("role", "tooltip"); tip.hidden = true;
  document.body.appendChild(tip);
  let timer = 0, owner = null;
  const hide = () => { clearTimeout(timer); tip.hidden = true; owner?.removeAttribute("aria-describedby"); owner = null; };
  const show = (el) => {
    const t = TIPS[el.dataset.tip];
    if (!t) return;
    tip.innerHTML = `<b>${esc(t[0])}</b><span>${esc(t[1])}</span>${t[2] ? `<span class="ex"><i>For example:</i> ${esc(t[2])}</span>` : ""}`;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2))}px`;
    tip.style.top = `${r.bottom + 10 + tip.offsetHeight > window.innerHeight ? r.top - tip.offsetHeight - 10 : r.bottom + 10}px`;
    owner = el; el.setAttribute("aria-describedby", "tip");
  };
  // A disabled button explains itself sooner than a key entry does.
  const arm = (el) => { clearTimeout(timer); timer = setTimeout(() => show(el), el.dataset.tip === "locked-btn" ? 350 : 1000); };
  document.addEventListener("pointerover", (e) => { const el = e.target.closest("[data-tip]"); if (el && el !== owner) { hide(); arm(el); } });
  document.addEventListener("pointerout", (e) => { const el = e.target.closest("[data-tip]"); if (el && !el.contains(e.relatedTarget)) hide(); });
  document.addEventListener("focusin", (e) => { const el = e.target.closest("[data-tip]"); if (el) arm(el); });
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", hide);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
})();

// ---------------------------------------------------------------- themes
async function themePicker(anchor) {
  const { themes, current } = await api("GET", "/api/themes");
  showPop(anchor, `<div class="k">Theme</div><div class="theme-list">${themes.map((t) => `<button class="theme-opt" data-theme="${esc(t.id)}" aria-current="${t.id === current}">
    <span class="logo" ${t.logo ? `style="--lb:url('${esc(t.logo)}') center / 24px 24px no-repeat, ${esc(t.logoBg || "#222")}"` : ""}></span><span class="sw">${(t.swatch.length ? t.swatch : ["#ccc"]).slice(0, 4).map((c) => `<i style="background:${esc(c)}"></i>`).join("")}</span>
    <span><b>${esc(t.name)}</b><small>${esc(t.description)}</small></span></button>`).join("")}</div>
    <span class="r-meta">Themes are CSS files in static/themes. Copy one to make your own.</span>`, "wide");
  const p = $("#pop");
  p.style.left = `${Math.max(8, anchor.getBoundingClientRect().right - p.offsetWidth)}px`;
}

// On a dark theme, near-black role colours would vanish, so they are drawn in the theme's text colour instead.
// Only the display copy changes; the frames you edit keep their own colours.
function themedFrames(raw) {
  const css = getComputedStyle(document.documentElement);
  if (css.getPropertyValue("--scheme").trim() !== "dark") return raw;
  const ink = css.getPropertyValue("--ink").trim() || "#F0F0F0";
  const lum = (hex) => {
    const n = parseInt((hex || "#000").replace("#", "").padEnd(6, "0").slice(0, 6), 16);
    return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  };
  const out = {};
  for (const [k, f] of Object.entries(raw)) out[k] = { ...f, roles: f.roles.map((r) => (lum(r.color) < 0.22 ? { ...r, color: ink } : r)) };
  return out;
}

// The tab icon is the current theme's logo, read from the header mark so a theme can point anywhere.
function setFavicon() {
  const mark = document.querySelector(".brand-mark");
  const m = mark && /url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(mark).backgroundImage);
  let icon = document.querySelector('link[rel="icon"]');
  if (!icon) { icon = document.createElement("link"); icon.rel = "icon"; document.head.appendChild(icon); }
  icon.href = m ? m[1] : "data:,";
}

// Switch theme: swap the stylesheet, recolour frames for it, and remember it as the default.
function applyTheme(id) {
  const link = $("#theme-css");
  link.onload = () => { if (S.rawFrames) S.data.frames = themedFrames(S.rawFrames); render(); setFavicon(); toast("Theme changed"); };
  link.href = `/static/themes/${encodeURIComponent(id)}.css`;
  api("PUT", "/api/config", { theme: id }).catch((e) => toast(e.message));
}


// --------------------------------------------------------------- splitter
const readerWidth = (w) => Math.round(Math.max(300, Math.min(window.innerWidth * .7, w)));
// Set the reading pane's width; save remembers it in config.json.
function setReaderWidth(w, save) {
  S.readerW = readerWidth(w);
  document.documentElement.style.setProperty("--reader-w", `${S.readerW}px`);
  if (save) api("PUT", "/api/config", { readerWidth: S.readerW }).catch(() => {});
}
(() => {
  const sp = $("#splitter");
  sp.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    sp.setPointerCapture(e.pointerId);
    sp.classList.add("drag"); document.body.classList.add("resizing");
    const move = (ev) => setReaderWidth(window.innerWidth - ev.clientX);
    const up = () => {
      sp.removeEventListener("pointermove", move); sp.removeEventListener("pointerup", up); sp.removeEventListener("pointercancel", up);
      sp.classList.remove("drag"); document.body.classList.remove("resizing");
      setReaderWidth(S.readerW, true);
    };
    sp.addEventListener("pointermove", move); sp.addEventListener("pointerup", up); sp.addEventListener("pointercancel", up);
  });
  sp.addEventListener("dblclick", () => setReaderWidth(480, true));
  sp.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setReaderWidth((S.readerW || 480) + (e.key === "ArrowLeft" ? 32 : -32), true);
  });
})();

const search = $("#search"), results = $("#search-results");
// Search runs on the server (GET /api/search), which ranks the matches. Typing waits a moment before asking,
// and an answer that arrives after a newer one has been asked for is ignored.
let searchSeq = 0, searchT = 0;
// Text as HTML with each of words marked, for search results.
function markWords(text, words) {
  if (!words.length) return esc(text);
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join("");
}
// Ask the server for matches and show them, unless a newer search has started meanwhile.
async function runSearch(q) {
  const seq = ++searchSeq;
  let r;
  try { r = await api("GET", `/api/search?q=${encodeURIComponent(q)}&limit=8${S.asof ? `&asof=${encodeURIComponent(S.asof)}` : ""}`); }
  catch (e) { if (seq === searchSeq) { results.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; results.hidden = false; } return; }
  if (seq !== searchSeq || search.value.trim() !== q) return;
  results.dataset.q = q;
  results.innerHTML = r.hits.map((t) => `<button data-go="${t.id}">${kindBadge(t.kind)}<span class="sr-text"><span class="sr-title">${markWords(t.title, r.words)}</span>${t.snippet ? `<small>${markWords(t.snippet, r.words)}</small>` : ""}</span></button>`).join("") || `<div class="empty-state">No matches</div>`;
  results.hidden = false;
}
search.addEventListener("input", () => {
  const q = search.value.trim();
  clearTimeout(searchT);
  if (!q) { searchSeq++; results.hidden = true; return; }
  searchT = setTimeout(() => runSearch(q), 110);
});
// Enter opens the best match; if typing hasn't been searched yet, search first
search.addEventListener("keydown", async (e) => {
  if (e.key !== "Enter") return;
  const q = search.value.trim();
  if (!q) return;
  clearTimeout(searchT);
  if (results.hidden || results.dataset.q !== q) await runSearch(q);
  const b = $("button", results);
  if (b) b.click();
});

// ------------------------------------------------------------------ locked
// With "locked": true in config.json the server refuses every change (see store.py). Here, everything that would
// change something stays where it is but is disabled: dimmed, a small lock before its label, a not-allowed
// cursor, and resting the pointer on it says why (the "locked-btn" tip). aria-disabled rather than disabled, so
// the explanation still shows. One pass marks them wherever they're drawn: applyLock() at each load, and a
// MutationObserver for anything drawn later (menus, dialogs, the reading pane). Clicks on them and form
// submissions are stopped before any handler sees them. The "Locked" chip in the header says so too.
// Gestures that edit (dragging an anchor, linking a text selection, the Islands + handles) check cantEdit().
const EDITS = ['[data-act="note"]', '[data-act="web"]', '[data-act="media"]', '[data-act="export"]', '[data-act="export-site"]',
  '[data-act="edit"]', '[data-act="save"]', '[data-act="rename"]', '[data-act="link"]', '[data-act="naturalize"]', '[data-act="delete"]',
  '[data-act="delete-inst"]', '[data-act="check"]', '[data-act="archive"]', "[data-add]", "[data-rlink]", "[data-rdismiss]", "[data-fill]",
  "[data-unlink]", "[data-sug]", "[data-create]", '[data-mark="link"]', "[data-ws-new]", "[data-ws-rename]", "[data-ws-del]",
  "#addrole", "#delframe", '[data-frame="__new"]', "[data-rm]", '#frm button:not([type="button"])', "#link-sel"].join(",");
// Buttons with a written label get the lock icon; icon-only ones (+, ×) are just dimmed.
const LABELLED = ".btn, .actions button, .add-opt, .fill, .empty, .stretch, #link-sel";
const LOCK_ICON = `<svg class="lock-ic" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5 7.5V5a3 3 0 0 1 6 0v2.5" fill="none" stroke="currentColor" stroke-width="1.7"/><rect x="3" y="7" width="10" height="7.5" rx="1.6" fill="currentColor"/></svg>`;
function markLocked(el) {
  if (el.classList.contains("is-locked")) return;
  el.classList.add("is-locked");
  el.setAttribute("aria-disabled", "true");
  if (el.dataset.tip) el.dataset.lockedTip = el.dataset.tip;
  el.dataset.tip = "locked-btn";
  if (el.hasAttribute("title")) { el.dataset.lockedTitle = el.getAttribute("title"); el.removeAttribute("title"); }
  if (el.matches(LABELLED) && el.textContent.trim().length > 1) el.insertAdjacentHTML("afterbegin", LOCK_ICON);
}
function unmarkLocked(el) {
  el.classList.remove("is-locked");
  el.removeAttribute("aria-disabled");
  if (el.dataset.lockedTip) { el.dataset.tip = el.dataset.lockedTip; delete el.dataset.lockedTip; } else delete el.dataset.tip;
  if (el.dataset.lockedTitle) { el.setAttribute("title", el.dataset.lockedTitle); delete el.dataset.lockedTitle; }
  el.querySelector(":scope > .lock-ic")?.remove();
}
// Show the header chip and mark (or, after unlocking, unmark) everything already on the page.
function applyLock() {
  $("#lock-chip").hidden = !locked();
  if (locked()) $$(EDITS).forEach(markLocked);
  else $$(".is-locked").forEach(unmarkLocked);
}
new MutationObserver((records) => {
  if (!locked()) return;
  for (const r of records) for (const n of r.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.matches(EDITS)) markLocked(n);
    n.querySelectorAll(EDITS).forEach(markLocked);
  }
}).observe(document.body, { childList: true, subtree: true });
document.addEventListener("click", (e) => {
  if (!e.target.closest?.('.is-locked[aria-disabled="true"]')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
document.addEventListener("submit", (e) => { if (locked()) { e.preventDefault(); e.stopImmediatePropagation(); toast("Infolink is locked, so nothing can be saved"); } }, true);
