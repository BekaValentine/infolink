// The Infolink clipper: a bookmarklet that adds a small toolbar to any web page. Select text and add it, or
// pick pictures, sound and video by pointing at them; then Send hands the lot to Infolink and the toolbar
// takes itself off the page. The Guide builds this file into a javascript: link (see clip.py, bookmarklet()),
// filling in the address and token below. Lines starting with // are dropped from the bookmark, so comments
// here never sit inside code.
//
// Leaving the page as it was: everything the toolbar shows lives in one element with a closed shadow root,
// styled by its own stylesheet, so page styles and toolbar styles never mix. The page's own elements are never
// changed. Queued passages are coloured with the CSS Custom Highlight API, which marks ranges without touching
// the page's HTML; the only thing added to the document is one stylesheet (for that colour and the pick-mode
// cursor). Every listener shares one AbortController, so closing removes them all at once, then the stylesheet,
// the highlight and the element.
//
// Sending (with nothing queued, the clip is just the page): Send opens the clip window (BASE/clip) and hands it the queue with postMessage; the window saves it.
// A window can't be blocked by the page's rules for requests or by the browser's local-network prompt, so this
// works on most sites. Some sites cut new windows off from themselves (Cross-Origin-Opener-Policy); there the
// window looks closed at once, so the next press of Send submits the queue as a form instead.
(() => {
const BASE = "__INFOLINK_BASE__", TOKEN = "__INFOLINK_TOKEN__", ORIGIN = new URL(BASE).origin;
const KEY = Symbol.for("infolink-clipper");
if (window[KEY]) { window[KEY].close(); return; }
const ac = new AbortController();
const on = (t, ev, fn, opt) => t.addEventListener(ev, fn, Object.assign({ signal: ac.signal }, opt || {}));
const queue = [];
let picking = false, hover = null, closed = false, formPayload = null, corner = 0;

// Make an element: h("button", {class: "x", onclick: fn}, "text", child...). Text goes in as text nodes.
const h = (tag, props, ...kids) => {
const e = document.createElement(tag);
for (const [k, v] of Object.entries(props || {})) {
if (k === "class") e.className = v;
else if (k.startsWith("on")) on(e, k.slice(2), v);
else if (typeof v === "boolean") e[k] = v;
else e.setAttribute(k, v);
}
for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
return e;
};
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); const m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`; };
const clean = (s) => (s || "").replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();

// ------------------------------------------------------------ the toolbar's element and styles
const host = document.createElement("infolink-clipper");
const root = host.attachShadow({ mode: "closed" });
const STYLE = `:host { all: initial !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important;
overflow: visible !important; pointer-events: none !important; z-index: 2147483647 !important; display: block !important; color-scheme: light !important; }
* { box-sizing: border-box; }
.panel { position: absolute; right: 16px; bottom: 16px; width: 340px; max-height: min(78vh, 640px); display: flex; flex-direction: column;
pointer-events: auto; background: #F6F3EC; color: #1E1F1C; border: 1px solid #1E1F1C; border-radius: 10px; box-shadow: 0 12px 40px rgba(0,0,0,.28);
font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; text-align: left; letter-spacing: normal; }
.panel.c1 { right: auto; left: 16px; } .panel.c2 { right: auto; left: 16px; bottom: auto; top: 16px; } .panel.c3 { bottom: auto; top: 16px; }
.head { display: flex; align-items: center; gap: 8px; padding: 9px 10px 9px 12px; background: #1E1F1C; color: #F6F3EC; border-radius: 9px 9px 0 0; }
.dot { width: 9px; height: 9px; border-radius: 50%; background: #9DB37A; flex: none; }
.head b { font-weight: 700; flex: 1; }
.head button { width: 26px; height: 26px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 6px; background: transparent; color: inherit; font: 15px/1 system-ui, sans-serif; cursor: pointer; }
.head button:hover { background: rgba(255,255,255,.14); }
.tools { display: flex; gap: 6px; padding: 10px 12px 4px; }
button.t { flex: 1; height: 32px; padding: 0 10px; border: 1px solid #C9C2B2; border-radius: 16px; background: #FFFDF8; color: #1E1F1C; font: 600 12.5px/1 system-ui, sans-serif; cursor: pointer; }
button.t:hover:not(:disabled) { border-color: #1E1F1C; }
button.t:disabled { opacity: .45; cursor: default; }
button.t[aria-pressed="true"] { background: #1E1F1C; color: #F6F3EC; border-color: #1E1F1C; }
.hint { margin: 4px 12px 6px; color: #6B675E; font-size: 12px; }
ol { list-style: none; margin: 0; padding: 0 12px; overflow-y: auto; min-height: 0; flex: 1 1 auto; }
li { display: flex; gap: 8px; align-items: flex-start; padding: 8px 0; border-top: 1px solid #E2DCCF; }
.thumb { width: 46px; height: 46px; flex: none; border-radius: 4px; background: #E7E1D4 center / cover no-repeat; display: grid; place-items: center; color: #6B675E; font-size: 17px; overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.what { flex: 1; min-width: 0; }
.what .k { font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: #6B675E; font-weight: 700; }
.what .q { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
.times { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-top: 4px; font-size: 12px; }
.times button { height: 22px; padding: 0 7px; border: 1px solid #C9C2B2; border-radius: 11px; background: #FFFDF8; color: #1E1F1C; font: 11.5px/1 system-ui, sans-serif; cursor: pointer; }
.times button:hover { border-color: #1E1F1C; }
.times span { font-variant-numeric: tabular-nums; margin-right: 4px; }
.rm { width: 24px; height: 24px; flex: none; padding: 0; border: 0; border-radius: 50%; background: transparent; color: #6B675E; font: 16px/1 system-ui, sans-serif; cursor: pointer; }
.rm:hover { background: #E7E1D4; color: #1E1F1C; }
.empty { padding: 10px 0 12px; color: #6B675E; border-top: 1px solid #E2DCCF; }
.found { margin: 0 12px; padding: 6px 0; border-top: 1px dashed #C9C2B2; font-size: 12px; color: #6B675E; }
.found button { margin: 3px 4px 0 0; height: 24px; padding: 0 8px; border: 1px solid #C9C2B2; border-radius: 12px; background: #FFFDF8; color: #1E1F1C; font: 11.5px/1 system-ui, sans-serif; cursor: pointer; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
textarea { margin: 8px 12px 0; width: calc(100% - 24px); min-height: 52px; max-height: 140px; resize: vertical; padding: 7px 9px; border: 1px solid #C9C2B2; border-radius: 6px; background: #FFFDF8; color: #1E1F1C; font: 13px/1.4 system-ui, sans-serif; }
textarea:focus, button:focus-visible { outline: 2px solid #5E6B4E; outline-offset: 1px; }
.status { margin: 6px 12px 0; font-size: 12px; color: #6B675E; min-height: 0; }
.status.err { color: #A4542F; font-weight: 600; }
.foot { display: flex; gap: 8px; padding: 10px 12px 12px; }
.foot button { height: 34px; padding: 0 14px; border-radius: 17px; border: 1px solid #1E1F1C; background: transparent; color: #1E1F1C; font: 600 13px/1 system-ui, sans-serif; cursor: pointer; }
.foot .send { flex: 1; background: #1E1F1C; color: #F6F3EC; }
.foot .send:disabled { opacity: .5; cursor: default; }
.box { position: fixed; display: none; pointer-events: none; border: 2px solid #E8B400; background: rgba(232,180,0,.12); border-radius: 3px; box-shadow: 0 0 0 1px rgba(0,0,0,.35); }
.box span { position: absolute; left: -2px; top: -24px; padding: 3px 7px; white-space: nowrap; background: #1E1F1C; color: #F6F3EC; border-radius: 4px; font: 600 11.5px/1.2 system-ui, sans-serif; }
.box.low span { top: auto; bottom: -24px; }
.box.have { border-color: #5E6B4E; background: rgba(94,107,78,.14); }`;
if ("adoptedStyleSheets" in root && typeof CSSStyleSheet === "function" && "replaceSync" in CSSStyleSheet.prototype) {
const sheet = new CSSStyleSheet(); sheet.replaceSync(STYLE); root.adoptedStyleSheets = [sheet];
} else root.append(h("style", null, STYLE));
// The one stylesheet added to the page: the colour of queued passages, and the crosshair while picking media.
let docSheet = null;
const HL = "::highlight(infolink-clip) { background-color: rgba(232,180,0,.38); }";
try { docSheet = new CSSStyleSheet(); docSheet.replaceSync(HL); document.adoptedStyleSheets = [...document.adoptedStyleSheets, docSheet]; } catch (e) { docSheet = null; }

// ------------------------------------------------------------ the panel
const addSelBtn = h("button", { class: "t", disabled: true, title: "Add the text you've selected on the page" }, "Add selection");
const pickBtn = h("button", { class: "t", "aria-pressed": "false", title: "Point at pictures, video or sound and click to add them" }, "Pick media");
const list = h("ol", { "aria-label": "Queued for Infolink" });
const found = h("div", { class: "found", hidden: true });
const note = h("textarea", { placeholder: "Your note about this page (optional)", "aria-label": "Your note" });
const status = h("div", { class: "status", role: "status" });
const sendBtn = h("button", { class: "send" }, "Send to Infolink");
const cornerBtn = h("button", { title: "Move the toolbar to another corner", "aria-label": "Move the toolbar" }, "⇱");
const panel = h("div", { class: "panel", role: "dialog", "aria-label": "Infolink clipper" },
h("div", { class: "head" }, h("span", { class: "dot" }), h("b", null, "Infolink clipper"), cornerBtn,
h("button", { title: "Close without sending", "aria-label": "Close", onclick: () => askClose() }, "×")),
h("div", { class: "tools" }, addSelBtn, pickBtn),
h("div", { class: "hint" }, "Select text on the page and press Add selection, or press Pick media and click a picture, video or sound. The page itself is always saved, even with nothing queued."),
list, found, note, status,
h("div", { class: "foot" }, h("button", { onclick: () => askClose() }, "Cancel"), sendBtn));
const box = h("div", { class: "box" }, h("span"));
root.append(panel, box);
host.setAttribute("popover", "manual");
document.documentElement.append(host);
// The top layer keeps the toolbar above the page's own dialogs and pop-ups.
try { host.showPopover(); } catch (e) { }

// Keep the page's selection when a toolbar button is pressed.
on(panel, "mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
on(cornerBtn, "click", () => { panel.classList.remove("c" + corner); corner = (corner + 1) % 4; if (corner) panel.classList.add("c" + corner); });
on(addSelBtn, "click", addSelection);
on(pickBtn, "click", () => setPicking(!picking));
on(sendBtn, "click", send);
const say = (msg, err) => { status.textContent = msg || ""; status.className = "status" + (err ? " err" : ""); };

// ------------------------------------------------------------ text
const selectionUsable = () => { const s = getSelection(); return !!(s && s.rangeCount && !s.isCollapsed && s.toString().trim()); };
on(document, "selectionchange", () => { addSelBtn.disabled = !selectionUsable(); });
const BLOCK = "p,li,blockquote,td,th,h1,h2,h3,h4,h5,h6,pre,dd,dt,figcaption,article,section,div";
const blockOf = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest(BLOCK) || document.body;
// A link that opens the page scrolled to this passage, with it highlighted (a text fragment).
function fragmentLink(text) {
const enc = (s) => encodeURIComponent(s).replace(/-/g, "%2D").replace(/,/g, "%2C");
const words = text.replace(/\s+/g, " ").trim().split(" ");
const directive = words.length <= 10 ? enc(words.join(" ")) : `${enc(words.slice(0, 5).join(" "))},${enc(words.slice(-5).join(" "))}`;
return location.href.split("#")[0] + "#:~:text=" + directive;
}
function headingBefore(node) {
const hs = document.querySelectorAll("h1,h2,h3,h4,h5,h6");
for (let i = hs.length - 1; i >= 0 && i >= hs.length - 3000; i--) {
if (hs[i].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) return clean(hs[i].innerText || hs[i].textContent).slice(0, 200);
}
return "";
}
function addSelection() {
const sel = getSelection();
if (!selectionUsable()) return say("Select some text on the page first.", true);
for (let i = 0; i < sel.rangeCount; i++) {
const r = sel.getRangeAt(i);
const text = clean(sel.rangeCount === 1 ? sel.toString() : r.toString());
if (!text) continue;
let prefix = "", suffix = "";
try {
const b = document.createRange(); b.setStart(blockOf(r.startContainer), 0); b.setEnd(r.startContainer, r.startOffset); prefix = clean(b.toString()).slice(-80);
const a = document.createRange(); const end = blockOf(r.endContainer); a.setStart(r.endContainer, r.endOffset); a.setEnd(end, end.childNodes.length); suffix = clean(a.toString()).slice(0, 80);
} catch (e) { }
queue.push({ type: "text", text, prefix, suffix, link: fragmentLink(text), heading: headingBefore(r.startContainer), range: r.cloneRange() });
}
sel.removeAllRanges();
say("");
render();
}
function paintHighlights() {
try {
const ranges = queue.filter((q) => q.range).map((q) => q.range);
if (ranges.length) CSS.highlights.set("infolink-clip", new Highlight(...ranges)); else CSS.highlights.delete("infolink-clip");
} catch (e) { }
}

// ------------------------------------------------------------ media
// Every element under a point, looking inside open shadow roots too; the topmost first.
function elementsAt(x, y, scope, depth) {
const out = [];
for (const el of (scope || document).elementsFromPoint(x, y)) {
if (el === host) continue;
if (el.shadowRoot && (depth || 0) < 3 && el.shadowRoot.elementsFromPoint) out.push(...elementsAt(x, y, el.shadowRoot, (depth || 0) + 1).filter((e) => e !== el));
out.push(el);
}
return out;
}
const abs = (u) => { try { return new URL(u, document.baseURI).href; } catch (e) { return u; } };
// The biggest picture an <img> offers (its srcset), not just the one shown at this size.
function bestSrc(img) {
let best = null, bw = 0;
for (const part of (img.getAttribute("srcset") || "").split(/,\s+/)) {
const [u, d] = part.trim().split(/\s+/);
const w = parseFloat(d) * (/x$/.test(d || "") ? 1000 : 1) || 1;
if (u && w > bw) { best = u; bw = w; }
}
let src = best ? abs(best) : img.currentSrc || img.src;
if ((!src || src.startsWith("data:")) && (img.dataset.src || img.dataset.original)) src = abs(img.dataset.src || img.dataset.original);
return src;
}
const nameOf = (u) => { try { return decodeURIComponent(new URL(u).pathname.split("/").pop() || ""); } catch (e) { return ""; } };
// What media an element is, if any: {type, url, label, alt, el, ...}.
function asMedia(el) {
const r = el.getBoundingClientRect();
const big = r.width >= 16 && r.height >= 16;
const tag = el.tagName;
if (tag === "IMG" && big) { const url = bestSrc(el); return url && { type: "image", url, el, alt: el.alt || el.title || "", label: el.alt || el.title || nameOf(url), w: el.naturalWidth, hgt: el.naturalHeight }; }
if (tag === "VIDEO" || tag === "AUDIO") {
const url = el.currentSrc || el.src || (el.querySelector("source[src]") && abs(el.querySelector("source[src]").getAttribute("src")));
const type = tag === "VIDEO" ? "video" : "audio";
return { type, url: url || "", el, label: el.title || el.getAttribute("aria-label") || nameOf(url) || document.title, alt: "", w: el.videoWidth, hgt: el.videoHeight };
}
if (tag === "CANVAS" && big) return { type: "image", url: "", canvas: true, el, label: "Canvas drawing", alt: "", w: el.width, hgt: el.height };
if (el instanceof SVGElement) {
let s = el; while (s.ownerSVGElement) s = s.ownerSVGElement;
const sr = s.getBoundingClientRect();
if (sr.width >= 24 && sr.height >= 24) return { type: "image", url: "", svg: true, el: s, label: s.getAttribute("aria-label") || "Drawing (SVG)", alt: s.getAttribute("aria-label") || "", w: Math.round(sr.width), hgt: Math.round(sr.height) };
return null;
}
if (big && r.width >= 40 && el !== document.body && el !== document.documentElement) {
const m = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(getComputedStyle(el).backgroundImage || "");
if (m && !m[1].startsWith("data:image/svg")) { const url = abs(m[1]); return { type: "image", url, el, label: el.getAttribute("aria-label") || el.title || nameOf(url), alt: el.getAttribute("aria-label") || "" }; }
}
return null;
}
function mediaAt(x, y) {
for (const el of elementsAt(x, y)) { const m = asMedia(el); if (m) return m; }
return null;
}
const queued = (m) => queue.find((q) => q.el === m.el || (m.url && q.url === m.url && q.type === m.type));
function showBox(m) {
hover = m;
if (!m) { box.style.setProperty("display", "none"); return; }
const r = m.el.getBoundingClientRect(), have = queued(m);
for (const [k, v] of [["display", "block"], ["left", r.left - 2 + "px"], ["top", r.top - 2 + "px"], ["width", r.width + 4 + "px"], ["height", r.height + 4 + "px"]]) box.style.setProperty(k, v);
box.classList.toggle("low", r.top < 30);
box.classList.toggle("have", !!have);
const size = m.w && m.hgt ? ` · ${m.w}×${m.hgt}` : "";
box.firstChild.textContent = have ? "Already queued · click to remove" : `${m.type === "image" ? "Picture" : m.type === "video" ? "Video" : "Sound"}${size} · click to add`;
}
function addMedia(m) {
const have = queued(m);
if (have) queue.splice(queue.indexOf(have), 1);
else queue.push(Object.assign(m, { start: null, end: null }));
render();
showBox(m);
}
// Sound and video that can't be pointed at: hidden players, or ones drawn by a custom control.
function listHidden() {
found.textContent = "";
const hidden = [...document.querySelectorAll("audio, video")].filter((el) => { const r = el.getBoundingClientRect(); return r.width < 16 || r.height < 16; });
found.hidden = !hidden.length || !picking;
if (found.hidden) return;
found.append(`Not on screen: ${hidden.length} ${hidden.length === 1 ? "player" : "players"}. `);
for (const el of hidden) {
const m = asMedia(el);
found.append(h("button", { title: m.url || "", onclick: () => { addMedia(m); listHidden(); } }, `${queued(m) ? "✓ " : "+ "}${m.type === "video" ? "Video" : "Sound"}: ${m.label}`.slice(0, 60)));
}
}
function setPicking(v) {
picking = v;
pickBtn.setAttribute("aria-pressed", String(v));
pickBtn.textContent = v ? "Picking… (Esc)" : "Pick media";
if (docSheet) try { docSheet.replaceSync(HL + (v ? " * { cursor: crosshair !important; }" : "")); } catch (e) { }
if (!v) showBox(null);
listHidden();
}
const inToolbar = (e) => e.composedPath().includes(host);
on(window, "pointermove", (e) => { if (picking && !inToolbar(e)) showBox(mediaAt(e.clientX, e.clientY)); }, { capture: true, passive: true });
on(window, "scroll", () => { if (picking && hover) showBox(hover); }, { capture: true, passive: true });
// While picking, clicks on the page pick media instead of following links or pressing the page's buttons.
for (const ev of ["pointerdown", "mousedown", "pointerup", "mouseup", "auxclick", "dblclick", "contextmenu"]) {
on(window, ev, (e) => { if (picking && !inToolbar(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }, { capture: true, passive: false });
}
on(window, "click", (e) => {
if (!picking || inToolbar(e)) return;
e.preventDefault(); e.stopImmediatePropagation();
const m = mediaAt(e.clientX, e.clientY);
if (m) addMedia(m); else say("Nothing to pick there. Point at a picture, video or sound.");
}, { capture: true });
on(window, "keydown", (e) => { if (e.key === "Escape" && picking) { e.preventDefault(); e.stopImmediatePropagation(); setPicking(false); } }, { capture: true });

// ------------------------------------------------------------ the queue
function render() {
list.textContent = "";
if (!queue.length) list.append(h("li", { class: "empty" }, "Nothing queued yet."));
queue.forEach((q, i) => {
const thumb = h("div", { class: "thumb", "aria-hidden": "true" });
if (q.type === "text") thumb.append("❝");
else if (q.type === "image" && q.url) thumb.append(h("img", { src: q.url, alt: "", referrerpolicy: "no-referrer-when-downgrade", onerror: (e) => e.target.replaceWith("▣") }));
else if (q.type === "image" && q.svg) thumb.append(h("img", { src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(q.el)), alt: "", onerror: (e) => e.target.replaceWith("▣") }));
else if (q.type === "image" && q.canvas) { try { thumb.append(h("img", { src: q.el.toDataURL("image/png"), alt: "" })); } catch (e) { thumb.append("▣"); } }
else thumb.append(q.type === "video" ? "▶" : q.type === "audio" ? "♪" : "▣");
const what = h("div", { class: "what" }, h("div", { class: "k" }, q.type === "text" ? "Passage" + (q.heading ? " · " + q.heading.slice(0, 40) : "") : q.type === "image" ? "Picture" : q.type === "video" ? "Video" : "Sound"),
h("div", { class: "q" }, q.type === "text" ? `“${q.text}”` : q.label || q.url || "Untitled"));
if ((q.type === "video" || q.type === "audio") && q.el) {
const set = (k) => () => { q[k] = q.el.currentTime || 0; if (k === "start" && q.end != null && q.end <= q.start) q.end = null; if (k === "end" && (q.start == null || q.start >= q.end)) q.start = q.start != null && q.start < q.end ? q.start : 0; render(); };
const span = q.start != null || q.end != null ? `${fmt(q.start || 0)} – ${q.end != null ? fmt(q.end) : "end"}` : "Whole";
what.append(h("div", { class: "times" }, h("span", null, span),
h("button", { title: "Start the clip where the player is now", onclick: set("start") }, "In"),
h("button", { title: "End the clip where the player is now", onclick: set("end") }, "Out"),
(q.start != null || q.end != null) && h("button", { title: "Keep the whole recording", onclick: () => { q.start = q.end = null; render(); } }, "Whole")));
}
list.append(h("li", null, thumb, what, h("button", { class: "rm", title: "Remove", "aria-label": "Remove from the queue", onclick: () => { queue.splice(i, 1); render(); } }, "×")));
});
sendBtn.textContent = queue.length ? `Send ${queue.length} to Infolink` : "Send the page to Infolink";
formPayload = null;
paintHighlights();
}

// ------------------------------------------------------------ sending
// A file the page can read (same site, or shared with others) as a data: URL; null means Infolink fetches it.
async function grab(q) {
try {
if (q.svg) { const s = q.el.cloneNode(true); if (!s.getAttribute("xmlns")) s.setAttribute("xmlns", "http://www.w3.org/2000/svg"); return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s.outerHTML); }
if (q.canvas) return q.el.toDataURL("image/png");
if (!q.url || q.url.startsWith("data:")) return q.url || null;
if (!/^(https?|blob):/.test(q.url)) return null;
const r = await fetch(q.url, { credentials: "include" });
if (!r.ok) return null;
const b = await r.blob();
if (b.size > (q.url.startsWith("blob:") ? 150e6 : 25e6)) return null;
return await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(b); });
} catch (e) { return null; }
}
async function payload() {
const items = [];
for (const q of queue) {
if (q.type === "text") items.push({ type: "text", text: q.text, prefix: q.prefix, suffix: q.suffix, link: q.link, heading: q.heading });
else {
let start = q.start, end = q.end;
if (start != null && end == null) end = q.el && isFinite(q.el.duration) ? q.el.duration : null;
if (end != null && start == null) start = 0;
items.push({ type: q.type, url: q.svg || q.canvas ? "" : q.url, label: q.label, alt: q.alt, start, end, data: await grab(q) });
}
}
return { token: TOKEN, page: { url: location.href, title: document.title }, note: note.value.trim(), items };
}
function busy(v, msg) { sendBtn.disabled = v; if (msg != null) say(msg); }
async function send() {
if (!queue.length && !note.value.trim() && !/^https?:/.test(location.href)) return say("Only web pages (http:// or https://) can be captured. Queue something from this page instead.", true);
if (formPayload) return sendForm(formPayload);
setPicking(false);
const w = window.open(BASE + "/clip", "infolink-clip", "popup,width=480,height=640");
if (!w) return say("Your browser blocked the clip window. Allow pop-ups for this site, then press Send again.", true);
busy(true, queue.some((q) => q.type !== "text") ? "Reading the files…" : "Sending…");
const cutOff = w.closed;
const data = await payload();
if (cutOff || w.closed) {
formPayload = data;
busy(false, "");
sendBtn.textContent = "Send again";
return say("This site keeps new windows apart from itself, so the clip has to go another way. Press Send again.");
}
let ready = false, done = false;
const hand = () => { if (ready && !done) w.postMessage({ type: "infolink-clip", payload: data }, ORIGIN); };
on(window, "message", (e) => {
if (e.source !== w || e.origin !== ORIGIN || !e.data) return;
if (e.data.type === "infolink-clip-ready") { ready = true; hand(); }
if (e.data.type === "infolink-clip-got") { done = true; close(); }
});
hand();
setTimeout(() => {
if (done || closed) return;
busy(false, "");
say(w.closed ? "The clip window closed before it got the clip. Press Send to try again." : `Infolink didn't answer. Is it running at ${BASE}?`, true);
}, 20000);
}
// For sites that cut windows off: a form posted straight to Infolink, into a new window.
function sendForm(data) {
const name = "infolink-clip-" + Date.now();
const f = h("form", { method: "post", action: BASE + "/clip", target: name, "accept-charset": "utf-8" });
const field = h("input", { type: "hidden", name: "payload" });
field.value = JSON.stringify(data);
f.append(field);
root.append(f);
let blocked = false;
on(document, "securitypolicyviolation", (e) => { if (/form-action/.test(e.violatedDirective || e.effectiveDirective || "")) blocked = true; });
const w = window.open("about:blank", name, "popup,width=480,height=640");
f.submit();
f.remove();
setTimeout(() => {
if (!blocked) return close();
try { w && w.close(); } catch (e) { }
formPayload = null;
render();
say("This site's security settings don't let pages send anything elsewhere, so the clipper can't send from here. In Infolink, use Capture page with this page's address instead.", true);
}, 400);
}

// ------------------------------------------------------------ closing
let confirming = false;
function askClose() {
if (!queue.length && !note.value.trim()) return close();
if (confirming) return close();
confirming = true;
say(`Close and drop ${queue.length ? queue.length + " queued " + (queue.length === 1 ? "item" : "items") : "your note"}? Press × or Cancel again to close.`, true);
setTimeout(() => { confirming = false; }, 4000);
}
function close() {
if (closed) return;
closed = true;
picking = false;
ac.abort();
try { CSS.highlights.delete("infolink-clip"); } catch (e) { }
if (docSheet) try { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== docSheet); } catch (e) { }
try { host.hidePopover(); } catch (e) { }
host.remove();
delete window[KEY];
}
window[KEY] = { close };
render();
if (selectionUsable()) addSelBtn.disabled = false;
})();
