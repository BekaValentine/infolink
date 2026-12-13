// Infolink — the Query view: an editor for Infolink Query Language (IQL) with syntax highlighting in the
// theme's colours and autocomplete, and a table of results. Queries run on the server (POST /api/query);
// this file only edits, highlights and shows. It shares the other files' globals (S, D, $, $$, esc, api, go).

// The tokens of IQL, for highlighting. KEEP IN STEP with TOKEN in query.py, which the server parses with:
// the same token kinds in the same order (space, comment, @thought, ~contains, "string", number, operator,
// name). This copy also accepts unfinished strings and stray characters, so text can be coloured as it's typed.
const IQL_TOKEN = /(\s+)|(--[^\n]*)|(@"(?:[^"\\\n]|\\.)*"?|@[A-Za-z0-9_-]*)|(~"(?:[^"\\\n]|\\.)*"?)|("(?:[^"\\\n]|\\.)*"?)|(\d+(?:\.\d+)?)|(:-|<=|>=|!=|[(),.:=<>])|([A-Za-z_][A-Za-z0-9_]*)|(.)/gy;
const IQL_BUILTINS = new Set(["thought", "relation", "time", "region"]);
const IQL_EXAMPLES = [
  ["Who reviewed what, and the verdict", "review(reviewer: R, submission: S, verdict: V)"],
  ["The parts of one thought", 'part_of(whole: @"The Web paper (1991)", part: P)'],
  ["Two parts in the same relationship", "part_of(whole: W, part: A, part: B)"],
  ["Causes of claims that have evidence", "causation(cause: C, effect: Claim),\nevidence(evidence: E, claim: Claim)"],
  ["Reviews missing their review text", "review(submission: S, review_text: none)"],
  ["Effects that cause nothing further", "causation(effect: E), not causation(cause: E)"],
  ["Frontier pages nothing jumps to", "thought(id: T, kind: web, zone: frontier),\nnot jump(related: T)"],
  ["Anchored passages that mention “vanish”", 'causation(cause: C at ~"vanish", effect: E)'],
  ["Every anchored excerpt, with its anchor", "relation(frame: F, role: Role, filler: X at A)"],
  ["Moments in recordings before 0:03", "relation(role: Role, filler: V at time(from: S, to: T)), S < 3"],
  ["Everything HTTP sits inside, at any depth", 'within(thing: X, whole: Y) :- part_of(part: X, whole: Y).\nwithin(thing: X, whole: Y) :- generalization(specific: X, general: Y).\nwithin(thing: X, whole: Z) :- within(thing: X, whole: Y), within(thing: Y, whole: Z).\n\nwithin(thing: @"HTTP", whole: W)'],
  ["The review of the Web paper, as a relationship", 'R = review(submission: @"The Web paper (1991)")'],
];

// Frame and role names as written in queries: KEEP IN STEP with snake() in query.py.
const iqlSnake = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
// Frames by the names queries use for them (snake_case name, or id).
function iqlFrames() {
  const out = new Map();
  for (const fr of Object.values(D().frames)) out.set(iqlSnake(fr.name), fr);
  for (const fr of Object.values(D().frames)) if (!out.has(iqlSnake(fr.id))) out.set(iqlSnake(fr.id), fr);
  return out;
}

// Split the source into [start, end, class] pieces for highlighting.
function iqlTokens(src) {
  const frames = iqlFrames(), titles = new Set(Object.values(D().thoughts).map((t) => (t.title || "").trim().toLowerCase()));
  const rules = new Set([...src.matchAll(/^\s*([a-z_][A-Za-z0-9_]*)\s*\([^\n]*\)\s*:-/gm)].map((m) => m[1]));
  const out = [];
  IQL_TOKEN.lastIndex = 0;
  let m;
  while (IQL_TOKEN.lastIndex < src.length && (m = IQL_TOKEN.exec(src))) {
    const s = m.index, e = IQL_TOKEN.lastIndex, text = m[0];
    let cls = "";
    if (m[1]) cls = "";
    else if (m[2]) cls = "q-com";
    else if (m[3]) {
      cls = "q-thought";
      if (text.startsWith('@"')) { const t = text.slice(2, text.endsWith('"') && text.length > 2 ? -1 : undefined).replace(/\\(.)/g, "$1"); if (!titles.has(t.trim().toLowerCase())) cls += " q-unknown"; }
      else if (text.length > 1 && !D().thoughts[text.slice(1)]) cls += " q-unknown";
    } else if (m[4] || m[5]) cls = "q-str";
    else if (m[6]) cls = "q-num";
    else if (m[7]) cls = text === ":-" ? "q-kw" : "q-punct";
    else if (m[8]) {
      const rest = src.slice(e).match(/^\s*([(:])(-?)/);
      if (["not", "at", "none"].includes(text)) cls = "q-kw";
      else if (text === "_" || /^[A-Z_]/.test(text)) cls = "q-var";
      else if (rest && rest[1] === "(") cls = IQL_BUILTINS.has(text) ? "q-builtin" : frames.has(iqlSnake(text)) ? "q-pred" : rules.has(text) ? "q-rule" : "q-pred q-unknown";
      else if (rest && rest[1] === ":" && !rest[2]) cls = "q-role";
      else cls = "q-word";
    } else cls = "q-bad";
    out.push([s, e, cls]);
  }
  return out;
}

// Highlighted HTML for the source, with the error range marked and, if asked, a caret marker to measure.
function iqlHighlight(src, err, caret) {
  const cuts = new Set([0, src.length]);
  if (err) { cuts.add(err.pos); cuts.add(Math.min(src.length, err.pos + err.length)); }
  if (caret != null) cuts.add(caret);
  const pieces = [];
  for (const [s, e, cls] of iqlTokens(src)) {
    const inner = [...cuts].filter((c) => c > s && c < e).sort((a, b) => a - b);
    let a = s;
    for (const c of [...inner, e]) { pieces.push([a, c, cls]); a = c; }
  }
  let html = "";
  for (const [s, e, cls] of pieces) {
    if (caret === s) html += '<span class="q-caret"></span>';
    const inErr = err && s >= err.pos && e <= err.pos + Math.max(1, err.length);
    const c = (cls + (inErr ? " q-errmark" : "")).trim();
    html += c ? `<span class="${c}">${esc(src.slice(s, e))}</span>` : esc(src.slice(s, e));
  }
  if (caret === src.length) html += '<span class="q-caret"></span>';
  // an error at the very end (such as a missing ")") gets a visible mark
  if (err && err.pos >= src.length) html += '<span class="q-errmark q-errend"> </span>';
  return html + "\n";
}

// The Query view. The editor is built once and kept, so its text, caret and undo history survive renders.
function renderQuery(v) {
  S.query = S.query || { src: IQL_EXAMPLES[0][1], result: null, err: null, side: "examples" };
  let root = $(".qv", v);
  if (!root) {
    v.innerHTML = `<div class="view-pad qv">
      <div class="atlas-bar flat"><h2 class="view-title">Query</h2><span class="atlas-sub">Ask the web a question in Infolink Query Language</span></div>
      <div class="q-main">
        <div class="q-left">
          <div class="q-ed"><pre class="q-hl" aria-hidden="true"></pre><textarea class="q-ta" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Query" aria-describedby="q-err"></textarea><div class="q-ac" role="listbox" hidden></div></div>
          <div class="q-bar"><button class="btn dark" data-q="run">Run</button><span class="q-hint">Ctrl+Enter</span><span class="q-status" aria-live="polite"></span></div>
          <div class="q-err" id="q-err" role="alert" hidden></div>
        </div>
        <aside class="q-side">
          <div class="q-tabs" role="tablist"><button role="tab" data-qside="examples">Examples</button><button role="tab" data-qside="recent">Recent</button><button role="tab" data-qside="help">Help</button></div>
          <div class="q-sidebody"></div>
        </aside>
      </div>
      <div class="q-results"></div></div>`;
    root = $(".qv", v);
    const ta = $(".q-ta", root);
    ta.value = S.query.src;
    iqlBind(root);
  }
  iqlPaint(root);
  iqlSide(root);
  iqlResults(root);
}

// Redraw the highlighting under the editor (and the error message), and size the editor to its text.
function iqlPaint(root, caret) {
  const ta = $(".q-ta", root);
  $(".q-hl", root).innerHTML = iqlHighlight(ta.value, S.query.err && S.query.err.pos != null ? S.query.err : null, caret);
  ta.style.height = `${$(".q-hl", root).offsetHeight}px`;
  const box = $(".q-err", root);
  if (S.query.err) {
    box.hidden = false;
    box.innerHTML = `${S.query.err.line ? `<span class="q-where">Line ${S.query.err.line}, column ${S.query.err.col}</span>` : ""}${esc(S.query.err.error)}`;
  } else box.hidden = true;
}

// The side panel: Examples, Recent or Help.
function iqlSide(root) {
  $$(".q-tabs [data-qside]", root).forEach((b) => b.setAttribute("aria-selected", b.dataset.qside === S.query.side));
  const body = $(".q-sidebody", root);
  if (S.query.side === "examples") {
    body.innerHTML = `<ul class="q-list">${IQL_EXAMPLES.map(([label, src], i) => `<li><button data-qex="${i}"><b>${esc(label)}</b><code>${esc(src.split("\n").slice(-1)[0])}</code></button></li>`).join("")}</ul>`;
  } else if (S.query.side === "recent") {
    const recent = D().queries || [];
    body.innerHTML = recent.length ? `<ul class="q-list">${recent.map((r, i) => `<li><button data-qrecent="${i}"><code>${esc(r.source.trim().split("\n").slice(-1)[0])}</code><small>${r.count} result${r.count === 1 ? "" : "s"} · ${esc(iqlWhen(r.at))}</small></button></li>`).join("")}</ul>`
      : `<p class="view-sub">Queries you run in this workspace are kept here.</p>`;
  } else {
    body.innerHTML = `<div class="q-help">
      <p><b>Predicates are frames</b>, named in snake_case: <code>review</code>, <code>part_of</code>. Arguments are role names: <code>review(reviewer: R, verdict: V)</code>. Leave out roles you don't care about.</p>
      <p><b>Repeat a role</b> to match several fillers of one relationship; each repeat is a different filler: <code>part_of(part: A, part: B)</code>.</p>
      <p><b>Values:</b> <code>R</code> a variable (capitalised) · <code>_</code> anything · <code>@"Title"</code> a thought (type <code>@</code> to pick one) · <code>"text"</code> · <code>~"text"</code> contains · numbers · <code>none</code> an empty role.</p>
      <p><b>Combine</b> with commas (and), <code>not …</code>, and comparisons <code>= != &lt; &gt; &lt;= &gt;=</code>.</p>
      <p><b>Anchors:</b> <code>role: X at A</code> binds the anchor; <code>at ~"word"</code> matches a quoted passage; <code>at none</code> means unanchored; <code>at time(from: S, to: T)</code> and <code>at region(x:, y:, w:, h:)</code> for media.</p>
      <p><b>Built-ins:</b> <code>thought(id:, kind:, zone:, title:, body:, created:, url:)</code> and <code>relation(frame:, role:, filler:)</code>. <code>R = review(…)</code> gives the relationship itself.</p>
      <p><b>Rules</b> come before the query and end with a full stop: <code>up(of: X, is: Y) :- generalization(specific: X, general: Y).</code> They can be recursive.</p>
      <p><b>Comments</b> start with <code>--</code>.</p></div>`;
  }
}

// A date and time, briefly, for the Recent list.
function iqlWhen(iso) {
  try { return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch { return iso; }
}

// One cell of the results: a thought, relationship or anchor (all clickable), a frame, text or a number.
function iqlCell(c) {
  if (!c) return `<span class="q-none">—</span>`;
  if (c.t === "thought") return `<button class="q-cell" data-go="${esc(c.id)}">${kindBadge(c.kind)}${esc(c.title)}</button>`;
  if (c.t === "rel") return `<button class="q-cell" data-inspect="${esc(c.id)}" title="${esc(c.label)}"><span class="rd frame">F</span><span><b>${esc(c.frame)}</b><small>${esc(c.label)}</small></span></button>`;
  if (c.t === "anchor") {
    const what = c.type === "text" ? `“${esc(c.quote || "")}”` : c.type === "time" ? `${fmtTime(c.start)}–${fmtTime(c.end)}` : c.type === "region" ? `region ${Math.round(c.x)}, ${Math.round(c.y)} · ${Math.round(c.w)}×${Math.round(c.h)}` : "anchor";
    return `<button class="q-cell q-anchor" data-qanchor='${esc(JSON.stringify(c))}'><span><b>${what}</b><small>in ${esc(c.title || "")}</small></span></button>`;
  }
  if (c.t === "frame") return `<span class="q-frame">${esc(c.name)}</span>`;
  if (c.t === "num") return `<span class="q-numv">${esc(String(c.v))}</span>`;
  return `<span class="q-text">${esc(String(c.v))}</span>`;
}

// The results table.
function iqlResults(root) {
  const box = $(".q-results", root), r = S.query.result;
  if (!r) { box.innerHTML = ""; return; }
  if (!r.columns.length) { box.innerHTML = `<p class="view-sub">${r.count ? "Yes: the query holds." : "No: nothing matches."}</p>`; return; }
  if (!r.rows.length) { box.innerHTML = `<p class="view-sub">No results.</p>`; return; }
  box.innerHTML = `<table class="q-table"><thead><tr>${r.columns.map((c) => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${r.rows.map((row) => `<tr>${row.map((c) => `<td>${iqlCell(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>
    ${r.truncated ? `<p class="view-sub">Showing the first ${r.count} results.</p>` : ""}`;
}

// Send the query to the server and show its answer, or mark the error in the editor.
async function iqlRun(root) {
  const ta = $(".q-ta", root), status = $(".q-status", root);
  S.query.src = ta.value;
  status.textContent = "Running…";
  try {
    const r = await api("POST", "/api/query", { source: ta.value, asof: S.asof || undefined });
    S.query.result = r; S.query.err = null;
    status.textContent = `${r.count}${r.truncated ? "+" : ""} result${r.count === 1 ? "" : "s"} · ${r.ms} ms`;
    const recent = (D().queries || []).filter((x) => x.source !== ta.value);
    D().queries = [{ source: ta.value, at: new Date().toISOString(), count: r.count }, ...recent].slice(0, 30);
  } catch (e) {
    S.query.err = e.detail || { error: e.message };
    S.query.result = null;
    status.textContent = "";
  }
  iqlPaint(root); iqlResults(root); if (S.query.side === "recent") iqlSide(root);
}

// ---- autocomplete
function iqlContext(src, at) {
  const before = src.slice(0, at);
  // after @ (with or without the opening quote), up to the caret: the start of a thought's title
  let m = before.match(/@"((?:[^"\\\n]|\\.)*)$/) || before.match(/@([^"\n,()@]*)$/);
  if (m) return { kind: "thought", from: at - m[0].length, partial: m[1] };
  m = before.match(/[A-Za-z_][A-Za-z0-9_]*$/);
  const word = m ? m[0] : "";
  if (!word || /^[A-Z]/.test(word)) return null;
  const start = at - word.length, prev = before.slice(0, start).replace(/\s+$/, "");
  // inside an unclosed "(" of a predicate, after "(" or "," → a role
  let depth = 0, open = -1;
  for (let i = prev.length - 1; i >= 0; i--) {
    const ch = prev[i];
    if (ch === ")") depth++;
    else if (ch === "(") { if (depth === 0) { open = i; break; } depth--; }
    else if (ch === "\n" && depth === 0 && /[.]\s*$/.test(prev.slice(0, i))) break;
  }
  if (open >= 0 && /[(,]$/.test(prev)) {
    const pred = (prev.slice(0, open).match(/([A-Za-z_][A-Za-z0-9_]*)\s*$/) || [])[1];
    return { kind: "role", from: start, partial: word, pred };
  }
  if (prev === "" || /(,|:-|\.|\bnot|=)$/.test(prev)) return { kind: "pred", from: start, partial: word };
  return null;
}

// Autocomplete suggestions for a context (see iqlContext), best matches first.
function iqlSuggest(ctx, src) {
  const p = (ctx.partial || "").toLowerCase();
  const rank = (label) => { const l = label.toLowerCase(); return l.startsWith(p) ? 0 : l.includes(p) ? 1 : 2; };
  let items = [];
  if (ctx.kind === "thought") {
    const words = p.split(/\s+/).filter(Boolean);
    items = Object.values(D().thoughts).filter((t) => t.title && words.every((w) => t.title.toLowerCase().includes(w)))
      .map((t) => ({ label: t.title, insert: `@"${t.title.replace(/(["\\])/g, "\\$1")}"`, kind: t.kind, note: t.kind }));
  } else if (ctx.kind === "pred") {
    const rules = new Set([...src.matchAll(/^\s*([a-z_][A-Za-z0-9_]*)\s*\([^\n]*\)\s*:-/gm)].map((m) => m[1]));
    items = [...[...iqlFrames()].filter(([k, fr]) => k === iqlSnake(fr.name)).map(([k, fr]) => ({ label: k, insert: `${k}(`, note: fr.roles.map((r) => iqlSnake(r.name)).join(", ") })),
      { label: "thought", insert: "thought(", note: "id, kind, zone, title, body, created, url" },
      { label: "relation", insert: "relation(", note: "frame, role, filler" },
      { label: "not", insert: "not ", note: "negation" },
      ...[...rules].map((r) => ({ label: r, insert: `${r}(`, note: "rule" }))].filter((x) => x.label.toLowerCase().includes(p));
  } else if (ctx.kind === "role") {
    const name = ctx.pred;
    let roles = [];
    if (name === "thought") roles = ["id", "kind", "zone", "title", "body", "created", "url"];
    else if (name === "relation") roles = ["frame", "role", "filler"];
    else if (name === "time") roles = ["from", "to"];
    else if (name === "region") roles = ["x", "y", "w", "h"];
    else { const fr = iqlFrames().get(iqlSnake(name || "")); if (fr) roles = fr.roles.map((r) => iqlSnake(r.name)); }
    items = roles.filter((r) => r.includes(p)).map((r) => ({ label: r, insert: `${r}: `, note: "role" }));
  }
  return items.sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label)).slice(0, 8);
}

// Show the autocomplete list under the caret, or hide it if there's nothing to suggest.
function iqlShowAC(root) {
  const ta = $(".q-ta", root), ac = $(".q-ac", root);
  const ctx = ta.selectionStart === ta.selectionEnd ? iqlContext(ta.value, ta.selectionStart) : null;
  const items = ctx ? iqlSuggest(ctx, ta.value) : [];
  if (!items.length || (items.length === 1 && ctx.kind !== "thought" && items[0].label === ctx.partial)) { ac.hidden = true; S.query.ac = null; return; }
  S.query.ac = { ctx, items, sel: 0 };
  ac.innerHTML = items.map((it, i) => `<div role="option" class="q-opt" data-qi="${i}" aria-selected="${i === 0}">${it.kind ? `${kindBadge(it.kind)}` : ""}<b>${esc(it.label)}</b><small>${esc(it.note || "")}</small></div>`).join("");
  // place the list under the caret, measured from a marker in the highlighted copy
  $(".q-hl", root).innerHTML = iqlHighlight(ta.value, null, ta.selectionStart);
  const mark = $(".q-caret", root), ed = $(".q-ed", root);
  const mr = mark.getBoundingClientRect(), er = ed.getBoundingClientRect();
  ac.style.left = `${Math.min(mr.left - er.left, er.width - 280)}px`;
  ac.style.top = `${mr.bottom - er.top + 4}px`;
  ac.hidden = false;
}

// Insert the chosen suggestion.
function iqlAccept(root, i) {
  const ta = $(".q-ta", root), st = S.query.ac;
  if (!st) return;
  const it = st.items[i ?? st.sel];
  let end = ta.selectionStart;
  if (st.ctx.kind === "thought") while (end < ta.value.length && /[^\s,)]/.test(ta.value[end])) end++;
  ta.setRangeText(it.insert, st.ctx.from, end, "end");
  $(".q-ac", root).hidden = true;
  S.query.ac = null;
  S.query.err = null;
  iqlPaint(root);
  ta.focus();
}

// The editor's keys and clicks: typing, autocomplete, Ctrl+Enter, Tab, and the side panel.
function iqlBind(root) {
  const ta = $(".q-ta", root), ac = $(".q-ac", root);
  ta.addEventListener("input", () => {
    S.query.src = ta.value;
    S.query.err = null;
    iqlPaint(root);
    iqlShowAC(root);
  });
  ta.addEventListener("keydown", (e) => {
    const st = S.query.ac;
    if (st && !ac.hidden) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        st.sel = (st.sel + (e.key === "ArrowDown" ? 1 : st.items.length - 1)) % st.items.length;
        $$(".q-opt", ac).forEach((o, i) => o.setAttribute("aria-selected", i === st.sel));
        return;
      }
      if ((e.key === "Enter" && !e.ctrlKey && !e.metaKey) || e.key === "Tab") { e.preventDefault(); return iqlAccept(root); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ac.hidden = true; S.query.ac = null; return; }
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); return iqlRun(root); }
    if (e.key === "Tab") { e.preventDefault(); ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input")); }
  });
  ta.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== ta) { ac.hidden = true; S.query.ac = null; } }, 120));
  ta.addEventListener("click", () => { if (!ac.hidden) iqlShowAC(root); });
  ac.addEventListener("mousedown", (e) => { const o = e.target.closest("[data-qi]"); if (o) { e.preventDefault(); iqlAccept(root, +o.dataset.qi); } });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-q],[data-qside],[data-qex],[data-qrecent],[data-qanchor]");
    if (!b) return;
    if (b.dataset.q === "run") return iqlRun(root);
    if (b.dataset.qside) { S.query.side = b.dataset.qside; return iqlSide(root); }
    if (b.dataset.qex || b.dataset.qrecent) {
      ta.value = b.dataset.qex ? IQL_EXAMPLES[+b.dataset.qex][1] : D().queries[+b.dataset.qrecent].source;
      S.query.src = ta.value; S.query.err = null;
      iqlPaint(root);
      return iqlRun(root);
    }
    if (b.dataset.qanchor) {
      const c = JSON.parse(b.dataset.qanchor);
      go(c.thought);
      setTimeout(() => {
        if (c.type === "text") showQuoted(c.quote);
        else if (c.type === "time") { const m = $("#reader video, #reader audio"); if (m) { m.currentTime = c.start; m.scrollIntoView({ block: "center", behavior: "smooth" }); } }
      }, 80);
    }
  });
}
