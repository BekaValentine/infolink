// "Maybe related": thoughts that look related to the focus but aren't linked to it. Every suggestion
// carries its reasons. Worked out in the browser from what Infolink already stores.

// Words so common they say nothing about what a thought is about, and so are never compared.
const STOP = new Set(("a about above after again against all almost along already also although always am among an and another any anybody anyone anything " +
  "are around as at be became because become becomes been before being below between both but by can cannot could did do does doing done down during each " +
  "either else enough even ever every few for from further get gets got had has have having he her here hers herself him himself his how however i if in into " +
  "is it its itself just least less let like made make makes many may me might mine more most much must my myself near need neither never new no nor not now of " +
  "off often on once one only onto or other others otherwise our ours ourselves out over own per perhaps quite rather really said same say says see seem seems " +
  "several shall she should since so some something sometimes still such than that the their theirs them themselves then there therefore these they thing things " +
  "this those though through thus to too toward towards under until up upon us use used uses using very via was way ways we well were what whatever when where " +
  "whether which while who whom whose why will with within without would yet you your yours yourself yourselves isn aren wasn weren doesn didn don won can't " +
  "try tries tried trying want wants wanted first second two three part parts kind kinds example examples lot lots " +
  "note notes page pages thought thoughts").split(/\s+/));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Fold simple plurals together, so "link" and "links" count as one word.
function stem(w) {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(ss|x|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}
const withoutTokens = (body) => (body || "").replace(/\{\{transclude:[^}]*\}\}|\[\[[^\]]*\]\]/g, (m) => " ".repeat(m.length));
// The words of a thought for comparing wording: lower-cased, accents removed, common words and short numbers
// dropped, plurals folded. The title is counted twice so it weighs more. Returns [stem, word as written].
function simTokens(t) {
  const text = `${t.title} ${t.title} ${withoutTokens(t.body)}`.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
  return (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) || [])
    .map((w) => w.replace(/['’]s$/, "").replace(/['’]/g, ""))
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d{1,3}$/.test(w))
    .map((w) => [stem(w), w]);
}

// Distinctive-word vectors (TF-IDF): a word counts for more the fewer thoughts use it.
// Besides the stopword list, any word found in more than 30% of thoughts is ignored once there are enough thoughts to tell.
// Word vectors for comparing every thought's wording (TF-IDF, compared by cosine similarity in relatedFor).
// A word scores (1 + log count) × log(thoughts / thoughts using it), so words a thought uses a lot, and that
// few other thoughts use, count most. Once there are 8 or more thoughts, a word used by more than 30% of them
// is ignored as too common to mean anything here. Vectors are normalised to length 1.
// Cached per S.data. Returns {vecs: thought id -> Map(stem -> weight), surface: stem -> a word as written}.
function simIndex() {
  if (S.similarityCache && S.similarityCache.data === S.data) return S.similarityCache;
  const docs = {}, df = new Map(), surface = new Map();
  for (const t of Object.values(D().thoughts)) {
    const tf = new Map();
    for (const [w, raw] of simTokens(t)) { tf.set(w, (tf.get(w) || 0) + 1); if (!surface.has(w)) surface.set(w, raw); }
    docs[t.id] = tf;
    for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
  }
  const N = Object.keys(docs).length, vecs = {};
  for (const [id, tf] of Object.entries(docs)) {
    const v = new Map();
    let norm = 0;
    for (const [w, c] of tf) {
      const d = df.get(w);
      if (N >= 8 && d / N > 0.3) continue;
      const x = (1 + Math.log(c)) * Math.log(N / d);
      if (x <= 0) continue;
      v.set(w, x); norm += x * x;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [w, x] of v) v.set(w, x / norm);
    vecs[id] = v;
  }
  return (S.similarityCache = { data: S.data, vecs, surface });
}

// A title, and the same title without a trailing "(1991)"-style note, if long enough to be a real mention.
function titleAliases(t) {
  const out = [t.title.trim()];
  const m = t.title.match(/^(.*?)\s*\([^)]*\)\s*$/);
  if (m) out.push(m[1].trim());
  return out.filter((s) => s.length >= 3 && !STOP.has(s.toLowerCase()));
}
// Where in body another thought is named by its title (as a whole word), or -1.
function mentionAt(body, other) {
  if (!body) return -1;
  const clean = withoutTokens(body);
  for (const a of titleAliases(other)) {
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${escRe(a)}(?![\\p{L}\\p{N}])`, "iu").exec(clean);
    if (m) return m.index;
  }
  return -1;
}
// A frame word (from the lexicon) in the same sentence as a mention suggests which frame and roles.
// The thought whose text holds the word plays the lexicon's role; the mentioned thought plays the other one.
function frameNear(body, pos, writerIsFocus) {
  const before = body.slice(0, pos), after = body.slice(pos);
  const start = Math.max(...[".", "!", "?", "\n"].map((c) => before.lastIndexOf(c))) + 1;
  const stop = after.search(/[.!?\n]/);
  const sentence = body.slice(start, stop < 0 ? body.length : pos + stop);
  for (const [word, spec] of Object.entries(D().config.lexicon || {})) {
    if (!new RegExp(`\\b${escRe(word)}\\b`, "i").test(sentence)) continue;
    const fr = D().frames[spec.frame];
    if (!fr || !fr.roles.some((r) => r.name === spec.role)) continue;
    const other = fr.roles.length === 2 ? fr.roles.find((r) => r.name !== spec.role).name : null;
    return writerIsFocus ? { frame: spec.frame, mine: spec.role, theirs: other, word } : { frame: spec.frame, mine: other, theirs: spec.role, word };
  }
  return null;
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const pairKey = (a, b) => [a, b].sort().join("|");

// "Maybe related": thoughts that look related to X but aren't linked to it, best first. Evidence adds up:
//   3    one names the other in its text (with a frame suggested by nearby words, such as "because")
//   4    a [[link]] or a transclusion between them
//   0-4  similar wording (cosine similarity of their word vectors × 10, if at least 0.1)
//   1.5  two web pages from the same site;  1  added within 15 minutes of each other
// Thoughts already related to X, and pairs dismissed with "not related", are left out. A suggestion needs a
// score of at least 1. Returns [{tid, score, reasons: [why, in words], hint: a frame to suggest}].
function relatedFor(X, limit) {
  const t = T(X);
  if (!t) return [];
  const skip = new Set([X]);
  participations(X).forEach((p) => Object.values(p.inst.roles).flat().forEach((f) => skip.add(f.thought)));
  neighbours(X).forEach((i) => i.tid && skip.add(i.tid));
  const dismissed = new Set(D().dismissed || []);
  const found = new Map();
  const add = (id, pts, reason, hint) => {
    if (skip.has(id) || dismissed.has(pairKey(X, id))) return;
    const r = found.get(id) || { tid: id, score: 0, reasons: [], hint: null };
    r.score += pts;
    if (!r.reasons.includes(reason)) r.reasons.push(reason);
    if (hint && !r.hint) r.hint = hint;
    found.set(id, r);
  };
  const others = Object.values(D().thoughts).filter((o) => o.id !== X && !skip.has(o.id));
  const linked = (body, o) => (body || "").toLowerCase().includes(`[[${o.title.toLowerCase()}]]`);
  for (const o of others) {
    const mine = mentionAt(t.body, o), theirs = mentionAt(o.body, t);
    if (mine >= 0) add(o.id, 3, "named in this thought", frameNear(t.body, mine, true));
    if (theirs >= 0) add(o.id, 3, "mentions this thought", frameNear(o.body, theirs, false));
    if (linked(t.body, o)) add(o.id, 4, "linked in this thought's text");
    if (linked(o.body, t)) add(o.id, 4, "links here in its text");
    if ((t.body || "").includes(`{{transclude:${o.id}`)) add(o.id, 4, "quoted in this thought");
    if ((o.body || "").includes(`{{transclude:${X}`)) add(o.id, 4, "quotes this thought");
    if (Math.abs(Date.parse(o.created) - Date.parse(t.created)) <= 15 * 60e3) add(o.id, 1, "added around the same time");
    if (t.kind === "web" && o.kind === "web" && hostOf(t.url) && hostOf(t.url) === hostOf(o.url)) add(o.id, 1.5, `same website (${hostOf(t.url)})`);
  }
  const ix = simIndex(), mv = ix.vecs[X];
  if (mv && mv.size) for (const o of others) {
    const ov = ix.vecs[o.id];
    if (!ov) continue;
    let cos = 0;
    const shared = [];
    for (const [w, x] of mv) { const y = ov.get(w); if (y) { cos += x * y; shared.push([w, x * y]); } }
    if (cos < 0.1) continue;
    const words = shared.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => ix.surface.get(w));
    add(o.id, Math.min(4, cos * 10), `similar wording: ${words.join(", ")}`);
  }
  return [...found.values()].filter((r) => r.score >= 1)
    .sort((a, b) => b.score - a.score || title(a.tid).localeCompare(title(b.tid))).slice(0, limit);
}

// A suggestion's colour: its suggested frame's role colour, or neutral.
function suggColor(r) {
  const fr = r.hint && D().frames[r.hint.frame];
  return fr && r.hint.theirs ? roleDef(fr, r.hint.theirs).color : "#9C988C";
}
// Where a suggestion sits on the empty map: by its suggested role if the frame is up-and-down, otherwise on the right.
function suggItem(r) {
  const H = hierFrames(), fr = r.hint && D().frames[r.hint.frame];
  let slot = "right";
  if (fr && H[r.hint.frame] && r.hint.theirs) slot = roleDef(fr, r.hint.theirs).dir === "up" ? "up" : "down";
  return { slot, type: "sugg", tid: r.tid, rel: r, role: { color: suggColor(r) }, frame: { name: "" } };
}
// A "Maybe related" card on the Neighbourhood map, with Link and Not related buttons.
function suggTileHTML(it, attrs) {
  const o = T(it.tid), r = it.rel, fr = r.hint && D().frames[r.hint.frame];
  const kick = fr && r.hint.theirs ? `Maybe ${r.hint.theirs}` : fr ? `Maybe ${fr.name}` : "Maybe related";
  return `<div class="tile sugg" ${attrs} data-tid="${it.tid}" data-color="${it.role.color}" data-w="0">
    <button class="tile-main" data-go="${it.tid}" title="${esc(r.reasons.join(" · "))}"><span class="kick"><i></i>${esc(kick)}</span>
    <span class="name">${kindBadge(o.kind)}${esc(o.title)}</span>
    <span class="why">${esc(r.reasons[0])}${r.reasons.length > 1 ? ` · +${r.reasons.length - 1} more` : ""}</span></button>
    ${readonly() ? "" : `<span class="sugg-acts"><button data-rlink="${it.tid}" title="Link these two thoughts">Link</button><button data-rdismiss="${it.tid}" title="Not related: don't suggest it again" aria-label="Not related">×</button></span>`}</div>`;
}

// The "Maybe related" list in the reading pane, with each suggestion's reasons.
function maybeRelatedHTML(t) {
  const list = relatedFor(t.id, 5);
  if (!list.length) return "";
  return `<div class="section-h"><span class="k">Maybe related</span></div><ul class="maybe">${list.map((r) => {
    const o = T(r.tid), fr = r.hint && D().frames[r.hint.frame];
    return `<li><button class="mb-go" data-go="${r.tid}">${kindBadge(o.kind)}<span><b>${esc(o.title)}</b>
      <small>${esc(r.reasons.join(" · "))}${fr ? ` · suggests ${esc(fr.name)}` : ""}</small></span></button>
      ${readonly() ? "" : `<span class="mb-acts"><button class="btn" data-rlink="${r.tid}">Link</button><button class="mb-x" data-rdismiss="${r.tid}" title="Not related: don't suggest it again" aria-label="Not related">×</button></span>`}</li>`;
  }).join("")}</ul>`;
}
