// The reading pane: the focused thought (note, web page, image, audio or video) with its anchors,
// relationships, transclusions and suggestions; or a relationship being inspected.

function renderReader() {
  const r = $("#reader");
  if (S.inspect && isInst(S.inspect)) return renderInstanceReader(r, D().instances[S.inspect], true);
  if (isInst(S.active)) return renderInstanceReader(r, D().instances[S.active]);
  const t = T(S.active);
  if (!t) { r.innerHTML = `<p class="empty-state">Nothing selected.</p>`; return; }
  const ro = readonly();
  const tools = [];
  if (!ro) {
    if (t.kind === "note" || t.kind === "web") tools.push(`<button class="btn dark" data-act="edit">Edit</button>`);
    else tools.push(`<button class="btn" data-act="rename">Rename</button>`);
    tools.push(`<button class="btn" data-act="link">Link</button>`);
    if (t.kind === "note") tools.push(`<button class="btn" data-act="transclude">Copy transclusion</button>`);
    if (t.zone === "frontier") tools.push(`<button class="btn" data-act="naturalize">Move to Vault</button>`);
    tools.push(`<button class="btn" data-act="versions">Versions</button>`, `<button class="btn" data-act="delete">Delete</button>`);
  }
  r.innerHTML = `<div class="r-kick">${kindBadge(t.kind)}<span class="k">${t.kind} · ${t.zone}</span></div>
    <h1 class="r-title">${esc(t.title)}</h1><div class="r-meta">Added ${fmtDate(t.created)} · edited ${fmtDate(t.updated)}${clippedFrom(t)}</div>
    <div class="r-tools">${tools.join("")}</div><div id="r-body"></div>
    <div class="section-h"><span class="k">Relationships, from this thought's view</span></div><ul class="rels">${relList(t.id)}</ul>
    ${transclusionsHTML(t)}
    ${maybeRelatedHTML(t)}
    ${countsHTML(t)}`;
  const body = $("#r-body", r);
  if (t.kind === "note") renderNoteBody(body, t);
  else if (t.kind === "web") renderWebBody(body, t);
  else if (t.kind === "image") renderImageBody(body, t);
  else if (t.kind === "video" || t.kind === "audio") renderTimedBody(body, t);
}

// For a thought made by the web clipper: a link back to where it came from. For a passage the link scrolls the
// page to it and highlights it (a text fragment), in browsers that support that.
function clippedFrom(t) {
  const s = t.source;
  if (!s || !/^https?:/.test(s.link || s.url || "")) return "";
  let host = "";
  try { host = new URL(s.url || s.link).hostname.replace(/^www\./, ""); } catch (e) { return ""; }
  const what = t.kind === "note" && s.prefix !== undefined ? "Show on the page" : "Clipped from " + host;
  return ` · <a href="${esc(s.link || s.url)}" target="_blank" rel="noopener" title="${esc(s.title || s.url)}${s.heading ? " · " + esc(s.heading) : ""}">${esc(what)} ↗</a>`;
}

// A short description of the part of a thought a link is anchored to.
function anchorText(a) {
  if (!a) return "";
  if (a.type === "time") return `${fmtTime(a.start)}–${fmtTime(a.end)}`;
  if (a.type === "text") { const q = a.quote || ""; return `“${q.length > 48 ? q.slice(0, 46) + "…" : q}”`; }
  if (a.type === "region") return "a region of the image";
  return "";
}
// The unlink button: one click arms it, a second click within three seconds unlinks.
function unlinkBtn(inst, role, idx, thought, label = "×", cls = "unlink") {
  if (readonly()) return "";
  return `<button class="${cls}" data-unlink="${inst.id}" data-role="${esc(role)}" data-idx="${idx}" data-thought="${thought}" data-label="${esc(label)}"
    aria-label="Unlink ${esc(title(thought))} from ${esc(instTitle(inst))}" title="Unlink">${esc(label)}</button>`;
}
const fillerIndex = (p) => (p.inst.roles[p.role.name] || []).indexOf(p.filler);

// The reading pane's list of relationships, each as a sentence from this thought's point of view.
function relList(id) {
  const ps = participations(id);
  if (!ps.length) return `<li class="view-sub" style="margin:0">No relationships yet.</li>`;
  return ps.map((p) => {
    const n = p.frame.roles.length;
    const other = n <= 2 ? Object.entries(p.inst.roles).flatMap(([rn, fs]) => fs.filter((f) => f.thought !== id).map((f) => f.thought)).find((x) => T(x)) : null;
    const target = other || p.inst.id;
    const color = n <= 2 ? (p.frame.roles.find((r) => r.name !== p.role.name) || p.role).color : p.role.color;
    const ex = anchorText(p.filler.anchor);
    return `<li class="rel-row"><button class="rel-go" data-go="${target}" data-via="${p.inst.id}"><i style="background:${color}"></i><span>This ${esc(fillPhrase(p.role.phrase, p.inst, id))}${ex ? `<small class="rel-ex">from ${esc(ex)}</small>` : ""}</span><span class="fr">${esc(p.frame.name)}</span></button>${unlinkBtn(p.inst, p.role.name, fillerIndex(p), id)}</li>`;
  }).join("");
}

// Every place another thought quotes this one with {{transclude:ID|words}}.
function transclusionsOf(id) {
  const re = new RegExp(`\\{\\{transclude:${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\|([^}]*))?\\}\\}`, "g");
  const out = [];
  for (const x of Object.values(D().thoughts)) {
    if (x.id === id || !x.body) continue;
    const quotes = [...x.body.matchAll(re)].map((m) => m[1] || "");
    if (quotes.length) out.push({ thought: x, quotes });
  }
  return out.sort((a, b) => a.thought.title.localeCompare(b.thought.title));
}

// Where else this thought is quoted (transcluded), with the quoted words.
function transclusionsHTML(t) {
  const list = transclusionsOf(t.id);
  const body = t.body || "";
  const items = list.map(({ thought, quotes }) => `<li><button class="tx-who" data-go="${thought.id}">${kindBadge(thought.kind)}${esc(thought.title)}</button>
    ${quotes.map((q) => {
      const ok = !q || body.includes(q);
      return `<div class="tx-quote ${ok ? "" : "changed"}" ${q && ok ? `data-txq="${esc(q)}"` : ""}><span class="q">${q ? `“${esc(q)}”` : "The whole note"}</span>
        <span class="st">${ok ? "Matches this note" : "No longer matches this note's text"}</span></div>`;
    }).join("")}</li>`).join("");
  return `<div class="section-h"><span class="k">Transcluded in other thoughts</span>${list.length ? `<span class="k">${list.length}</span>` : ""}</div>
    ${list.length ? `<ul class="tx-list">${items}</ul>` : `<p class="view-sub tx-none">No other thought quotes this one yet. Use Copy transclusion to quote it somewhere.</p>`}`;
}

// Highlight a quoted passage in the reading pane's text while the pointer is on its entry.
function rangeInText(start, end) {
  const segs = $$("#r-body .textbody .seg[data-s]");
  const at = (pos) => {
    for (const sg of segs) {
      const a = +sg.dataset.s, node = sg.firstChild;
      if (node && pos >= a && pos <= a + node.length) return [node, pos - a];
    }
    return null;
  };
  const s = at(start), e = at(end);
  if (!s || !e) return null;
  const r = document.createRange();
  r.setStart(...s); r.setEnd(...e);
  return r;
}
// Highlight a quoted passage in the note in the reading pane and scroll it into view.
function showQuoted(q) {
  if (!window.CSS || !CSS.highlights) return;
  CSS.highlights.delete("tx-src");
  const t = T(S.active);
  const i = q && t && (t.body || "").indexOf(q);
  if (!q || i == null || i < 0) return;
  const r = rangeInText(i, i + q.length);
  if (!r) return;
  CSS.highlights.set("tx-src", new Highlight(r));
  const box = r.getBoundingClientRect(), pane = $("#reader").getBoundingClientRect();
  if (box.top < pane.top || box.bottom > pane.bottom) r.startContainer.parentElement.scrollIntoView({ block: "center", behavior: "smooth" });
}
document.addEventListener("pointerover", (e) => {
  const q = e.target.closest && e.target.closest("[data-txq]");
  if (q) showQuoted(q.dataset.txq);
  else if (window.CSS && CSS.highlights && CSS.highlights.has("tx-src") && !e.target.closest(".tx-list")) CSS.highlights.delete("tx-src");
});

// The counts at the foot of the pane: mapped relationships, backlinks, mentions, transclusions.
function countsHTML(t) {
  const all = Object.values(D().thoughts).filter((x) => x.id !== t.id);
  const links = all.filter((x) => (x.body || "").toLowerCase().includes(`[[${t.title.toLowerCase()}]]`)).length;
  const tx = all.filter((x) => (x.body || "").includes(`{{transclude:${t.id}`)).length;
  const mentions = all.filter((x) => (x.body || "").toLowerCase().includes(t.title.toLowerCase()) && !(x.body || "").toLowerCase().includes(`[[${t.title.toLowerCase()}]]`)).length;
  return `<div class="counts"><div><b>${participations(t.id).length}</b><span>Mapped</span></div><div><b>${links}</b><span>Backlinks</span></div>
    <div><b>${mentions}</b><span>Mentions</span></div><div><b>${tx}</b><span>Transcluded in</span></div></div>`;
}

// anchors on a thought, with the colour of the other side of the relationship
function anchorsOn(id, type) {
  const out = [];
  for (const p of participations(id)) {
    const a = p.filler.anchor;
    if (!a || a.type !== type) continue;
    const n = p.frame.roles.length;
    const sig = n === 2 ? p.frame.roles[0] : p.role;
    const color = sig.color, otherRole = sig;
    const label = `${p.role.name} › ${p.frame.name}`;
    const other = n <= 2 ? Object.values(p.inst.roles).flat().map((f) => f.thought).find((x) => x !== id && T(x)) : null;
    out.push({ id: p.inst.id, ...a, color, label: n === 2 ? p.frame.name : p.role.name, full: `${label}: this ${fillPhrase(p.role.phrase, p.inst, id)}`, target: other || p.inst.id, inst: p.inst.id, role: p.role.name, fidx: fillerIndex(p), thought: id });
  }
  return out;
}

// Find each text anchor in the current text: exact, moved (approx) or lost after edits.
function placeText(body, anchors) {
  return anchors.map((a) => {
    if (body.slice(a.start, a.end) === a.quote) return { ...a, state: "exact" };
    const i = a.quote ? body.indexOf(a.quote) : -1;
    return i >= 0 ? { ...a, start: i, end: i + a.quote.length, state: "approx" } : { ...a, state: "lost" };
  });
}

// A note's text as HTML, with anchored passages marked and [[links]] and transclusions in place.
function textHTML(body, anchors, tokens) {
  const len = body.length, cuts = new Set([0, len]), toks = [];
  if (tokens) {
    const re = /\[\[(.+?)\]\]|\{\{transclude:([\w-]+)(?:\|([^}]*))?\}\}/g;
    let m;
    while ((m = re.exec(body))) { toks.push({ s: m.index, e: m.index + m[0].length, title: m[1], src: m[2], quote: m[3] }); cuts.add(m.index); cuts.add(m.index + m[0].length); }
  }
  anchors.forEach((a) => { if (a.state !== "lost") { cuts.add(Math.max(0, a.start)); cuts.add(Math.min(len, a.end)); } });
  const pts = [...cuts].sort((a, b) => a - b);
  let html = "";
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    const tok = toks.find((t) => t.s === a);
    if (tok) {
      html += tokenHTML(tok);
      k = pts.indexOf(tok.e) - 1;
      continue;
    }
    if (toks.some((t) => a > t.s && a < t.e)) continue;
    const cov = anchors.filter((x) => x.state !== "lost" && x.start <= a && x.end >= b && x.end > x.start);
    const real = cov.filter((x) => !x.sug), sug = cov.filter((x) => x.sug);
    let style = "", cls = "seg";
    if (real.length) {
      cls += " hl";
      style = `background:${hexA(real[0].color, .14)};box-shadow:${real.map((x, i) => `inset 0 -${2 * (i + 1)}px 0 ${x.state === "approx" ? hexA(x.color, .5) : x.color}`).join(",")}`;
    } else if (sug.length) cls += " sug";
    html += `<span class="${cls}" data-s="${a}" ${cov.length ? `data-a="${cov.map((x) => x.uid).join(" ")}"` : ""} style="${style}">${esc(body.slice(a, b))}</span>`;
  }
  return html;
}

// A [[link]] (opens in place, or offers to create the thought) or a transclusion (shows the quote).
function tokenHTML(tok) {
  if (tok.title !== undefined) {
    const target = findByTitle(tok.title);
    if (!target) return `<button class="stretch missing" data-create="${esc(tok.title)}">+ Create “${esc(tok.title)}”</button>`;
    return `<button class="stretch" data-stretch="${target.id}" aria-expanded="false">▸ ${esc(target.title)}</button><span class="stretch-body" data-for="${target.id}" hidden></span>`;
  }
  const src = T(tok.src);
  if (!src) return `<span class="tx changed"><span class="src"><i></i>Missing source</span></span>`;
  const changed = tok.quote && !src.body.includes(tok.quote);
  return `<span class="tx ${changed ? "changed" : ""}"><span class="src"><i></i>Transcluded from&nbsp;<a href="#" data-go="${src.id}">${esc(src.title)}</a>&nbsp;· ${changed ? "source changed since" : "matches source"}</span><span class="q">${esc(tok.quote || src.body)}</span></span>`;
}

// Put a note's text in the pane, with the anchor rail beside it and lost anchors listed below.
function mountText(container, body, anchors, tokens) {
  anchors.forEach((a, i) => (a.uid = "a" + i));
  container.innerHTML = `<div class="textwrap"><div class="rail" aria-hidden="true"></div><div class="textbody" style="position:relative">${textHTML(body, anchors, tokens)}</div></div>
    ${anchors.some((a) => a.state === "lost") ? `<div class="surv" style="margin-top:10px">${anchors.filter((a) => a.state === "lost").map((a) => `<span><i class="lost"></i>${esc(a.label)} anchor lost: “${esc(a.quote)}”</span>`).join("")}</div>` : ""}`;
  const tb = $(".textbody", container), rail = $(".rail", container);
  requestAnimationFrame(() => {
    const spans = anchors.filter((a) => !a.sug && a.state !== "lost").map((a) => {
      const segs = $$(`[data-a~="${a.uid}"]`, tb);
      if (!segs.length) return null;
      const top = Math.min(...segs.map((s) => s.offsetTop)), bot = Math.max(...segs.map((s) => s.offsetTop + s.offsetHeight));
      return { a, top, bot };
    }).filter(Boolean).sort((x, y) => x.top - y.top);
    const cols = [];
    rail.innerHTML = spans.map((s) => {
      let c = cols.findIndex((end) => end < s.top);
      if (c < 0) { c = cols.length; cols.push(0); }
      cols[c] = s.bot;
      return `<span class="bracket ${s.a.state === "approx" ? "approx" : ""}" title="${esc(s.a.full)}" data-go="${s.a.target}" data-via="${s.a.inst}"
        style="top:${s.top + 3}px;height:${s.bot - s.top - 6}px;right:${c * 8}px;background:${s.a.color};border-color:${s.a.color}"></span>`;
    }).join("");
  });
  tb.addEventListener("click", (e) => {
    const seg = e.target.closest(".seg[data-a]");
    if (!seg || window.getSelection().toString()) return;
    const hit = anchors.filter((a) => seg.dataset.a.split(" ").includes(a.uid));
    if (!$("#pop").hidden && $("#pop")._anchor === seg) { $("#pop").hidden = true; return; }
    showPop(seg, hit.map((a) => a.sug
      ? `<div><strong>“${esc(a.quote)}”</strong> suggests a <strong>${esc(D().frames[a.frame]?.name || a.frame)}</strong> frame, with this thought as ${esc(a.role)}.</div>${readonly() ? "" : `<div class="row"><button class="btn dark" data-sug="${a.id}" data-do="accept">Accept</button><button class="btn" data-sug="${a.id}" data-do="dismiss">Dismiss</button></div>`}`
      : `<div><span class="k" style="color:${a.color}">${esc(a.label)}</span><div>${esc(a.full)}</div></div><div class="row"><button class="btn dark" data-go="${a.target}" data-via="${a.inst}">Open</button>${a.target !== a.inst ? `<button class="btn" data-go="${a.inst}">Frame</button>` : ""}</div>`).join("<hr style='border:0;border-top:1px solid #DAD4C8;width:100%'>"));
  });
  tb.addEventListener("mouseup", () => setTimeout(() => offerSelection(tb, body), 0));
}

// When text is selected in a note, show the Link button beside it.
function offerSelection(tb, body) {
  const btn = $("#link-sel");
  const sel = window.getSelection();
  if (cantEdit() || !sel.rangeCount || sel.isCollapsed) { btn.hidden = true; return; }
  const rg = sel.getRangeAt(0);
  const off = (node, o) => {
    const seg = (node.nodeType === 3 ? node.parentElement : node).closest?.(".seg");
    return seg && tb.contains(seg) ? +seg.dataset.s + (node.nodeType === 3 ? o : 0) : null;
  };
  const s = off(rg.startContainer, rg.startOffset), e = off(rg.endContainer, rg.endOffset);
  if (s === null || e === null || e <= s) { btn.hidden = true; return; }
  const rect = rg.getBoundingClientRect();
  btn.style.left = `${Math.min(window.innerWidth - 160, rect.left)}px`;
  btn.style.top = `${rect.bottom + 8}px`;
  btn.hidden = false;
  btn.onclick = () => { btn.hidden = true; linkDialog({ type: "text", start: s, end: e, quote: body.slice(s, e) }); };
}

// A note in the reading pane.
function renderNoteBody(el, t) {
  const anchors = placeText(t.body, anchorsOn(t.id, "text"));
  Object.values(D().suggestions).filter((s) => s.thought === t.id).forEach((s) =>
    anchors.push({ ...s, sug: true, state: t.body.slice(s.start, s.end).toLowerCase() === s.quote.toLowerCase() ? "exact" : "lost", label: "Suggestion", color: "#6C6478" }));
  mountText(el, t.body || "", anchors.filter((a) => !(a.sug && a.state === "lost")), true);
}

const archiveDate = (ts) => {
  const m = /^(\d{4})(\d{2})?(\d{2})?/.exec(ts || "");
  if (!m) return "";
  return m[2] ? new Date(Date.UTC(+m[1], +m[2] - 1, +(m[3] || 1))).toLocaleDateString(undefined, { day: m[3] ? "numeric" : undefined, month: "short", year: "numeric" }) : m[1];
};

// A captured web page: its health, the archived copy, and its text.
function renderWebBody(el, t) {
  const h = D().health[t.id] || { status: "unchecked" };
  const a = h.archive || {};
  const words = { live: "Live, unchanged since capture", drifted: "Live, but the page has changed since capture", gone: "Unreachable; use the archived copy", unchecked: "Not checked yet" };
  const archived = a.state === "archived"
    ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">Archived copy${a.timestamp ? `, ${esc(archiveDate(a.timestamp))}` : ""} ↗</a>`
    : a.state === "requested" ? `<span>Archive copy being saved… <a href="${esc(a.url)}" target="_blank" rel="noopener">see existing copies ↗</a></span>`
    : `<a href="${esc(a.url || `https://web.archive.org/web/*/${t.url}`)}" target="_blank" rel="noopener">Find copies on the Wayback Machine ↗</a>`;
  el.innerHTML = `<div class="health"><span class="ring ${h.status || "unchecked"}"></span><div style="flex:1;min-width:0"><strong>${words[h.status] || h.status}</strong>
      <div class="r-meta">Last checked ${fmtDate(h.checked)}</div>
      <div class="web-links"><a href="${esc(t.url)}" target="_blank" rel="noopener">Live page ↗</a>${archived}</div></div>
    ${readonly() ? "" : `<div class="web-acts"><button class="btn" data-act="check">Check now</button><button class="btn" data-act="archive">Archive now</button></div>`}</div>
    <p class="r-meta">Infolink keeps no copy of this page. The Internet Archive's Wayback Machine holds the archived copy.</p>
    <span class="k">Your notes on this page · select to anchor</span><div id="snap" style="margin-top:8px"></div>`;
  if (t.body) mountText($("#snap", el), t.body, placeText(t.body, anchorsOn(t.id, "text")), true);
  else $("#snap", el).innerHTML = `<p class="r-meta">No notes yet.${cantEdit() ? "" : " Use Edit to write what matters about this page."}</p>`;
}

// An image, with its anchored regions drawn over it; drag on it to mark a new region.
function renderImageBody(el, t) {
  const regs = anchorsOn(t.id, "region");
  el.innerHTML = `<div class="media-wrap" id="imgwrap"><img src="${mediaURL(t.media)}" alt="${esc(t.title)}" draggable="false">
    ${regs.map((a) => `<span class="region" title="${esc(a.full)}" data-go="${a.target}" data-via="${a.inst}" style="left:${a.x}%;top:${a.y}%;width:${a.w}%;height:${a.h}%;border-color:${a.color}"><span class="lab" style="background:${a.color}">${esc(a.label)}</span></span>`).join("")}</div>
    <p class="r-meta" style="margin-top:8px">${esc(t.body || "")}</p><p class="r-meta">${cantEdit() ? "" : "Drag across the image to anchor a region."}</p>`;
  if (cantEdit()) return;
  const wrap = $("#imgwrap", el);
  let start = null, box = null;
  const pct = (e) => { const r = wrap.getBoundingClientRect(); return [Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)), Math.max(0, Math.min(100, (e.clientY - r.top) / r.height * 100))]; };
  wrap.addEventListener("mousedown", (e) => {
    if (e.target.closest(".region")) return;
    start = pct(e); box = document.createElement("span"); box.className = "region drawing"; wrap.appendChild(box); e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => {
    if (!start) return;
    const [x, y] = pct(e);
    Object.assign(box.style, { left: Math.min(x, start[0]) + "%", top: Math.min(y, start[1]) + "%", width: Math.abs(x - start[0]) + "%", height: Math.abs(y - start[1]) + "%" });
  });
  window.addEventListener("mouseup", (e) => {
    if (!start) return;
    const [x, y] = pct(e), a = { type: "region", x: +Math.min(x, start[0]).toFixed(1), y: +Math.min(y, start[1]).toFixed(1), w: +Math.abs(x - start[0]).toFixed(1), h: +Math.abs(y - start[1]).toFixed(1) };
    start = null;
    if (a.w > 2 && a.h > 2) linkDialog(a, () => box.remove()); else box.remove();
  }, { once: false });
}

document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset?.lane !== undefined) { e.preventDefault(); e.target.click(); } });
// Clicking a segment in a lane: play it, open what it links to, or unlink it.
function laneMenu(bar, a, med) {
  if (!a) return;
  const inst = D().instances[a.inst];
  showPop(bar, `<div class="k">${esc(a.label)} · ${fmtTime(a.start)}–${fmtTime(a.end)}</div><p class="r-meta" style="margin:0">${esc(a.full)}</p>
    <div class="lane-acts"><button class="btn dark" data-playfrom="${a.start}">▶ Play this excerpt</button>
    ${a.target !== a.inst ? `<button class="btn" data-go="${a.target}" data-via="${a.inst}">Open “${esc(title(a.target))}”</button>` : ""}
    <button class="btn" data-go="${a.inst}">Open the relationship</button>
    ${inst ? unlinkBtn(inst, a.role, a.fidx, a.thought, "Unlink this excerpt", "btn unlink-btn") : ""}</div>`);
  const play = $("#pop [data-playfrom]");
  if (play) play.onclick = (e) => { e.stopPropagation(); med.currentTime = +play.dataset.playfrom; med.play(); $("#pop").hidden = true; };
}

// Audio or video: the player, a waveform or filmstrip, lanes of anchored excerpts, and in/out marking.
function renderTimedBody(el, t) {
  const src = mediaURL(t.media);
  const anchors = anchorsOn(t.id, "time");
  const isV = t.kind === "video";
  el.innerHTML = `<div class="media-wrap" style="${isV ? "" : "background:none"}">${isV ? `<video id="med" controls preload="metadata" src="${src}"></video>` : `<audio id="med" controls preload="metadata" src="${src}" style="width:100%"></audio>`}</div>
    ${isV ? `<div class="filmstrip" id="strip">${Array.from({ length: 10 }, () => "<canvas width=96 height=54></canvas>").join("")}</div>` : `<div class="wave" id="wave"><canvas width="900" height="192"></canvas></div>`}
    <div class="lanes" id="lanes"></div>
    ${readonly() ? "" : `<div class="marks"><button class="btn" data-mark="in">Mark in</button><button class="btn" data-mark="out">Mark out</button><span id="markinfo">No segment marked</span><button class="btn dark" data-mark="link" disabled>Link segment</button></div>`}
    <p class="r-meta" style="margin-top:10px">${esc(t.body || "")}</p>`;
  const med = $("#med", el);
  const mark = S.marks[t.id] = S.marks[t.id] || {};
  const draw = () => {
    const dur = med.duration || 1;
    const groups = {};
    anchors.forEach((a) => (groups[a.label] = groups[a.label] || { color: a.color, list: [] }).list.push(a));
    const laneList = [];
    S.laneList = laneList;
    const lanes = Object.entries(groups).map(([lab, g]) => `<div class="lane"><span style="color:${g.color}">${esc(lab)}</span><div class="track">${g.list.map((a) =>
      `<span class="bar" title="${esc(a.full)} (${fmtTime(a.start)}–${fmtTime(a.end)})" data-lane="${laneList.push(a) - 1}" role="button" tabindex="0" style="left:${a.start / dur * 100}%;width:${Math.max(.8, (a.end - a.start) / dur * 100)}%;background:${a.color}"></span>`).join("")}<span class="playhead" style="left:${med.currentTime / dur * 100}%"></span></div></div>`);
    if (mark.in != null) lanes.push(`<div class="lane"><span>Marked</span><div class="track"><span class="bar mark" style="left:${mark.in / dur * 100}%;width:${Math.max(.8, ((mark.out ?? mark.in) - mark.in) / dur * 100)}%"></span></div></div>`);
    $("#lanes", el).innerHTML = lanes.join("") || `<div class="r-meta">No anchored segments yet.${cantEdit() ? "" : " Mark in and out points, then link the segment."}</div>`;
    const wave = $("#wave", el);
    if (wave) {
      $$(".band,.ph", wave).forEach((n) => n.remove());
      anchors.forEach((a) => wave.insertAdjacentHTML("beforeend", `<span class="band" title="${esc(a.full)}" data-seek="${a.start}" style="left:${a.start / dur * 100}%;width:${(a.end - a.start) / dur * 100}%;background:${a.color}"></span>`));
      if (mark.in != null) wave.insertAdjacentHTML("beforeend", `<span class="band" style="left:${mark.in / dur * 100}%;width:${((mark.out ?? mark.in) - mark.in) / dur * 100}%;background:#EDEAE2"></span>`);
      wave.insertAdjacentHTML("beforeend", `<span class="ph" style="left:${med.currentTime / dur * 100}%"></span>`);
    }
    const info = $("#markinfo", el), lb = $('[data-mark="link"]', el);
    if (info) info.textContent = mark.in != null ? `${fmtTime(mark.in)} – ${mark.out != null ? fmtTime(mark.out) : "…"}` : "No segment marked";
    if (lb) lb.disabled = !(mark.in != null && mark.out != null && mark.out > mark.in);
  };
  med.addEventListener("loadedmetadata", () => { draw(); if (isV) filmstrip(src, med.duration, el); });
  med.addEventListener("timeupdate", () => {
    const dur = med.duration || 1;
    $$(".playhead", el).forEach((p) => (p.style.left = `${med.currentTime / dur * 100}%`));
    const ph = $(".wave .ph", el); if (ph) ph.style.left = `${med.currentTime / dur * 100}%`;
  });
  el.addEventListener("click", (e) => {
    const s = e.target.closest("[data-seek]");
    if (s) { med.currentTime = +s.dataset.seek; med.play(); return; }
    const bar = e.target.closest("[data-lane]");
    if (bar) return togglePop(bar, () => laneMenu(bar, S.laneList[+bar.dataset.lane], med));
    const w = e.target.closest(".wave");
    if (w && med.duration) { const r = w.getBoundingClientRect(); med.currentTime = (e.clientX - r.left) / r.width * med.duration; }
    const m = e.target.closest("[data-mark]");
    if (!m) return;
    if (m.dataset.mark === "in") { mark.in = med.currentTime; if (mark.out != null && mark.out <= mark.in) mark.out = null; }
    if (m.dataset.mark === "out") { mark.out = med.currentTime; if (mark.in == null) mark.in = 0; }
    if (m.dataset.mark === "link") { linkDialog({ type: "time", start: +mark.in.toFixed(2), end: +mark.out.toFixed(2) }, () => { delete S.marks[t.id]; }); }
    draw();
  });
  if (!isV) waveform(src, $("#wave canvas", el));
  if (med.readyState >= 1) { draw(); if (isV) filmstrip(src, med.duration, el); }
}

// Draw an audio file's waveform on a canvas.
async function waveform(src, canvas) {
  const g = canvas.getContext("2d");
  const css = getComputedStyle(document.body), bg = css.getPropertyValue("--wave-bg").trim() || "#161714", fg = css.getPropertyValue("--wave-fg").trim() || "#8A9A7B";
  g.fillStyle = bg; g.fillRect(0, 0, canvas.width, canvas.height);
  try {
    const buf = await (await fetch(src)).arrayBuffer();
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const audio = await ac.decodeAudioData(buf);
    const data = audio.getChannelData(0), W = canvas.width, H = canvas.height, step = Math.floor(data.length / W);
    g.fillStyle = fg;
    for (let x = 0; x < W; x++) {
      let peak = 0;
      for (let i = 0; i < step; i += 8) peak = Math.max(peak, Math.abs(data[x * step + i] || 0));
      const h = Math.max(1, peak * H * .9);
      g.fillRect(x, (H - h) / 2, 1, h);
    }
    ac.close();
  } catch (e) {
    g.strokeStyle = fg; g.beginPath(); g.moveTo(0, canvas.height / 2); g.lineTo(canvas.width, canvas.height / 2); g.stroke();
  }
}

// A strip of frames from a video, as thumbnails along its length.
function filmstrip(src, dur, el) {
  const cvs = $$("#strip canvas", el);
  if (!cvs.length || !dur) return;
  const v = document.createElement("video");
  v.muted = true; v.preload = "auto"; v.src = src;
  let i = 0;
  const next = () => { if (i >= cvs.length) return; v.currentTime = Math.min(dur - .05, (i + .5) * dur / cvs.length); };
  v.addEventListener("seeked", () => { try { cvs[i].getContext("2d").drawImage(v, 0, 0, 96, 54); } catch (e) { /* ignore */ } i++; next(); });
  v.addEventListener("loadeddata", next, { once: true });
}

// A relationship in the reading pane: its roles and fillers, gaps to fill, and unlink buttons.
// inspecting: shown from a line on a map, with buttons back to the focused thought.
function renderInstanceReader(r, inst, inspecting) {
  const fr = frameOf(inst);
  r.innerHTML = `${inspecting ? `<div class="inspect-bar"><button class="btn" data-uninspect>← Back to ${esc(title(S.active))}</button><button class="btn" data-go="${inst.id}" title="Make this relationship the centre of the map">Open in the map</button></div>` : ""}<div class="r-kick"><span class="rd frame">F</span><span class="k">Frame instance · ${esc(fr.name)} · made by ${esc(inst.provenance)}</span></div>
    <h1 class="r-title">${esc(instTitle(inst))}</h1><div class="r-meta">${esc(fr.description || "")} · added ${fmtDate(inst.created)} · followed ${inst.uses || 0} times</div>
    <div class="r-tools">${readonly() ? "" : `<button class="btn" data-act="delete-inst" data-inst="${inst.id}">Delete relationship</button>`}</div>
    <div class="inst-roles">${fr.roles.map((role) => {
      const fs = (inst.roles[role.name] || []).filter((f) => T(f.thought));
      return `<div class="inst-role"><span class="rd" style="background:${role.color}">${esc(role.name[0])}</span><div>
        <div style="display:flex;justify-content:space-between;gap:8px"><strong>${esc(role.name)}</strong><span class="k">${role.core ? "core" : "optional"} · ${role.dir}</span></div>
        <div class="fill">${fs.map((f) => `<span class="fill-chip"><button data-go="${f.thought}" title="${esc(anchorText(f.anchor))}">${esc(T(f.thought).title)}${f.anchor ? ` <small>${esc(anchorText(f.anchor))}</small>` : ""}</button>${unlinkBtn(inst, role.name, (inst.roles[role.name] || []).indexOf(f), f.thought)}</span>`).join("")}
          ${!fs.length ? `<button class="empty" ${readonly() ? "disabled" : ""} data-fill="${inst.id}" data-role="${esc(role.name)}">${role.core ? "Empty core role: fill it" : "Optional: fill it"}</button>` : readonly() ? "" : `<button class="empty" data-fill="${inst.id}" data-role="${esc(role.name)}">+ Add</button>`}</div>
        ${fs.map((f) => `<div class="sentence">${esc(T(f.thought).title)} ${esc(fillPhrase(role.phrase, inst))}</div>`).join("")}</div></div>`;
    }).join("")}</div>`;
}
