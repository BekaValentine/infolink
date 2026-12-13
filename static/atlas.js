// The whole-web views. atlasModel turns the web into a graph of islands (connected thoughts) and loose
// thoughts; Islands draws it as a map, Gazetteer as entries.

// Islands and Gazetteer both show the whole web at once. They share one model:
// islands (groups of thoughts joined by any relationship), loose thoughts, and a tree per island.
// The whole web as a graph, shared by Islands and Gazetteer. Built once per S.data and cached.
// Returns:
//   nb      thought id -> Set of the thoughts it is related to in any way
//   up/down thought id -> [{id, role, inst}]: broader / more specific thoughts, from hierarchical frames
//   side    [{a, b, ra, rb, inst}]: every pair of thoughts in one non-hierarchical relationship
//   deg     thought id -> how many thoughts it is related to
//   islands groups of two or more connected thoughts, biggest first: {ids, set, hub: the best-connected
//           thought, which names the island, rels: relationships touching it, changed, n: its number}
//   loose   thoughts related to nothing, alphabetical
function atlasModel() {
  if (S.atlasCache && S.atlasCache.data === S.data) return S.atlasCache;
  const ids = Object.keys(D().thoughts);
  const nb = new Map(ids.map((i) => [i, new Set()]));
  const up = new Map(), down = new Map(), side = [];
  const H = hierFrames();
  const push = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
  for (const inst of Object.values(D().instances)) {
    const fillers = Object.entries(inst.roles).flatMap(([role, fs]) => fs.filter((f) => T(f.thought)).map((f) => ({ id: f.thought, role })));
    const pair = H[inst.frame];
    if (pair) {
      for (const p of fillers.filter((f) => f.role === pair[0].name)) for (const c of fillers.filter((f) => f.role === pair[1].name)) {
        if (p.id === c.id) continue;
        push(down, p.id, { id: c.id, role: c.role, inst: inst.id });
        push(up, c.id, { id: p.id, role: p.role, inst: inst.id });
        nb.get(p.id).add(c.id); nb.get(c.id).add(p.id);
      }
    } else {
      for (let i = 0; i < fillers.length; i++) for (let j = i + 1; j < fillers.length; j++) {
        const a = fillers[i], b = fillers[j];
        if (a.id === b.id) continue;
        side.push({ a: a.id, b: b.id, ra: a.role, rb: b.role, inst: inst.id });
        nb.get(a.id).add(b.id); nb.get(b.id).add(a.id);
      }
    }
  }
  const deg = new Map(ids.map((i) => [i, nb.get(i).size]));
  // connected components by breadth-first search: each component of two or more is an island
  const seen = new Set(), comps = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const comp = [id], q = [id];
    seen.add(id);
    while (q.length) for (const n of nb.get(q.pop())) if (!seen.has(n)) { seen.add(n); comp.push(n); q.push(n); }
    comps.push(comp);
  }
  const hubOf = (c) => c.reduce((a, b) => (deg.get(b) > deg.get(a) || (deg.get(b) === deg.get(a) && T(b).title < T(a).title) ? b : a));
  const islands = comps.filter((c) => c.length > 1).map((c) => {
    const set = new Set(c);
    const rels = Object.values(D().instances).filter((i) => Object.values(i.roles).flat().some((f) => set.has(f.thought))).length;
    const changed = c.reduce((m, id) => (T(id).updated > m ? T(id).updated : m), "");
    return { ids: c, set, hub: hubOf(c), rels, changed };
  }).sort((a, b) => b.ids.length - a.ids.length || T(a.hub).title.localeCompare(T(b.hub).title));
  islands.forEach((isl, i) => (isl.n = i + 1));
  const loose = comps.filter((c) => c.length === 1).map((c) => c[0]).sort((a, b) => T(a).title.localeCompare(T(b).title));
  return (S.atlasCache = { data: S.data, nb, up, down, side, deg, islands, loose });
}

// An island as a tree: its broadest thoughts at the top, then everything more specific.
// Thoughts related only through other frames hang off the thought they are related to, with their role.
function islandTree(isl) {
  const m = atlasModel(), set = isl.set;
  const kidsOf = (id) => (m.down.get(id) || []).filter((c) => set.has(c.id)).sort((a, b) => T(a.id).title.localeCompare(T(b.id).title));
  const hasParent = (id) => (m.up.get(id) || []).some((p) => set.has(p.id));
  let roots = isl.ids.filter((id) => !hasParent(id) && kidsOf(id).length);
  if (!roots.length) roots = [isl.hub];
  roots.sort((a, b) => m.deg.get(b) - m.deg.get(a) || T(a).title.localeCompare(T(b).title));
  const placed = new Map();
  let depth = 0;
  const build = (id, role, d) => {
    const node = { id, role, kids: [], also: [] };
    placed.set(id, node);
    depth = Math.max(depth, d + 1);
    for (const c of kidsOf(id)) if (!placed.has(c.id)) node.kids.push(build(c.id, c.role, d + 1));
    return node;
  };
  const trees = roots.filter((r) => !placed.has(r)).map((r) => build(r, null, 0));
  const host = new Map([...placed.keys()].map((k) => [k, placed.get(k)]));
  // Attach directly to thoughts in the tree first; only then through other attached thoughts ("via").
  for (let changed = true, allowVia = false; changed || !allowVia;) {
    if (!changed) allowVia = true;
    changed = false;
    for (const e of m.side) {
      for (const [a, b, rb] of [[e.a, e.b, e.rb], [e.b, e.a, e.ra]]) {
        if (!set.has(b) || host.has(b) || !host.has(a) || (!allowVia && !placed.has(a))) continue;
        const h = host.get(a), viaAlso = !placed.has(a);
        const item = { id: b, role: rb, via: viaAlso ? a : null };
        h.also.push(item);
        host.set(b, h);
        changed = true;
      }
    }
    // a broader thought reached only from below: hang it off as "broader"
    for (const id of isl.ids) {
      if (host.has(id)) continue;
      const link = [...(m.down.get(id) || []), ...(m.up.get(id) || [])].find((x) => host.has(x.id));
      if (link) { host.get(link.id).also.push({ id, role: (m.down.get(id) || []).some((x) => x.id === link.id) ? "broader" : link.role, via: null }); host.set(id, host.get(link.id)); changed = true; }
    }
  }
  return { trees, depth, others: isl.ids.filter((id) => !host.has(id)) };
}
const kindSummary = (ids) => {
  const n = {};
  ids.forEach((id) => (n[T(id).kind] = (n[T(id).kind] || 0) + 1));
  const names = { note: ["note", "notes"], image: ["image", "images"], audio: ["audio", "audio"], video: ["video", "videos"], web: ["web page", "web pages"] };
  return ["note", "web", "image", "audio", "video"].filter((k) => n[k]).map((k) => `${n[k]} ${names[k][n[k] === 1 ? 0 : 1]}`).join(" · ");
};
const roleWord = (r) => (r || "").toLowerCase();

// ------------------------------------------------------------- Islands
// Each island is laid out by a simple force simulation (broader thoughts drift upward), then the islands are packed together.
// Positions for one island's thoughts: a force-directed layout (after Fruchterman and Reingold).
// Every pair of thoughts pushes apart (k²/d) and every related pair pulls together (d²/k), where k (96) is the
// ideal distance between neighbours. Broader thoughts are nudged above the thoughts below them, and a weak
// pull toward the middle keeps the island compact. Each step moves a thought at most `temp`, which cools
// to nothing, so the layout settles. Thoughts start on a sunflower spiral (2.39996 is the golden angle, in
// radians), best-connected first, so hubs begin in the middle. Pushing is only computed between thoughts in
// nearby grid cells (3k wide), which keeps large islands fast; big islands also get fewer steps.
// Returns thought id -> [x, y], centred near 0.
function forceLayout(ids) {
  const m = atlasModel(), n = ids.length, k = 96, idx = new Map(ids.map((id, i) => [id, i]));
  const order = [...ids].sort((a, b) => m.deg.get(b) - m.deg.get(a));
  const P = new Float64Array(n * 2), Dp = new Float64Array(n * 2);
  order.forEach((id, i) => { const j = idx.get(id), a = i * 2.39996, r = k * 0.6 * Math.sqrt(i); P[2 * j] = Math.cos(a) * r; P[2 * j + 1] = Math.sin(a) * r; });
  const edges = [], vert = [];
  for (const id of ids) for (const o of m.nb.get(id)) if (idx.get(o) > idx.get(id)) edges.push([idx.get(id), idx.get(o)]);
  for (const id of ids) for (const c of m.down.get(id) || []) if (idx.has(c.id)) vert.push([idx.get(id), idx.get(c.id)]);
  const iters = n > 600 ? 90 : n > 150 ? 160 : 260, cell = k * 3;
  for (let it = 0; it < iters; it++) {
    const temp = k * 1.6 * (1 - it / iters) + 1;
    Dp.fill(0);
    const grid = new Map();
    for (let i = 0; i < n; i++) {
      const key = `${Math.floor(P[2 * i] / cell)},${Math.floor(P[2 * i + 1] / cell)}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(i);
    }
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(P[2 * i] / cell), cy = Math.floor(P[2 * i + 1] / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (const j of grid.get(`${gx},${gy}`) || []) {
          if (j <= i) continue;
          let dx = P[2 * i] - P[2 * j], dy = P[2 * i + 1] - P[2 * j + 1], d2 = dx * dx + dy * dy;
          if (d2 < 0.01) { dx = 0.1 * (i - j); dy = 0.1; d2 = dx * dx + dy * dy; }
          if (d2 > cell * cell) continue;
          const d = Math.sqrt(d2), f = (k * k) / d;
          Dp[2 * i] += (dx / d) * f; Dp[2 * i + 1] += (dy / d) * f; Dp[2 * j] -= (dx / d) * f; Dp[2 * j + 1] -= (dy / d) * f;
        }
      }
    }
    for (const [a, b] of edges) {
      const dx = P[2 * a] - P[2 * b], dy = P[2 * a + 1] - P[2 * b + 1], d = Math.sqrt(dx * dx + dy * dy) || 0.01, f = (d * d) / k;
      Dp[2 * a] -= (dx / d) * f; Dp[2 * a + 1] -= (dy / d) * f; Dp[2 * b] += (dx / d) * f; Dp[2 * b + 1] += (dy / d) * f;
    }
    // a more specific thought should sit at least 0.7k below its broader one
    for (const [p, c] of vert) { const gap = P[2 * c + 1] - P[2 * p + 1] - k * 0.7; if (gap < 0) { Dp[2 * p + 1] += gap * 0.6; Dp[2 * c + 1] -= gap * 0.6; } }
    for (let i = 0; i < n; i++) {
      Dp[2 * i] -= P[2 * i] * 0.03; Dp[2 * i + 1] -= P[2 * i + 1] * 0.03;
      const dx = Dp[2 * i], dy = Dp[2 * i + 1], d = Math.sqrt(dx * dx + dy * dy) || 1, s = Math.min(d, temp) / d;
      P[2 * i] += dx * s; P[2 * i + 1] += dy * s;
    }
  }
  const pos = new Map();
  ids.forEach((id, i) => pos.set(id, [P[2 * i], P[2 * i + 1]]));
  return pos;
}

// Which thoughts belong to which island, and which are loose. When this changes, the map is laid out again.
function islSig() {
  const m = atlasModel();
  return m.islands.map((i) => [...i.ids].sort().join(",")).sort().join("|") + "#" + m.loose.join(",");
}
// The Islands map: each island laid out by forceLayout inside a box with margins (M) and room for its
// name (TOP), the boxes packed in rows biggest first ("shelf packing"), and the loose thoughts in a grid on
// a shore below. Cached; kept as it is when only links change (see below).
// Returns {pos: thought id -> [x, y], boxes, shore, bounds: the area to fit in view, sig, relaid}.
function islandsLayout() {
  if (S.islandsCache && S.islandsCache.data === S.data) return S.islandsCache;
  // Only links changed (every thought already has a place)? Keep the map as it is, so it doesn't jump
  // while you connect things. The Re-arrange button lays it out afresh.
  if (S.islandsCache && !S.islandsRelaid && islSig() === S.islandsCache.sig && Object.keys(D().thoughts).every((id) => S.islandsCache.pos.has(id))) {
    const keepPos = new Map([...S.islandsCache.pos].filter(([id]) => T(id)));
    return (S.islandsCache = { ...S.islandsCache, data: S.data, pos: keepPos, stale: true });
  }
  const relaid = !!S.islandsCache;
  S.islandsRelaid = false;
  const m = atlasModel(), pos = new Map(), boxes = [];
  const M = 110, TOP = 70;
  for (const isl of m.islands) {
    const p = forceLayout(isl.ids);
    const xs = [...p.values()].map((v) => v[0]), ys = [...p.values()].map((v) => v[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    boxes.push({ isl, p, w: Math.max(...xs) - x0 + 2 * M + 120, h: Math.max(...ys) - y0 + 2 * M + TOP, x0, y0 });
  }
  // shelf packing, biggest first
  const area = boxes.reduce((s, b) => s + b.w * b.h, 0);
  const rowW = Math.max(boxes[0]?.w || 600, Math.sqrt(area) * 1.5);
  let x = 0, y = 0, rowH = 0;
  for (const b of boxes) {
    if (x > 0 && x + b.w > rowW) { x = 0; y += rowH; rowH = 0; }
    b.x = x; b.y = y;
    for (const [id, [px, py]] of b.p) pos.set(id, [x + M + (px - b.x0), y + M + TOP + (py - b.y0)]);
    x += b.w; rowH = Math.max(rowH, b.h);
  }
  y += rowH;
  const width = Math.max(rowW, x);
  let shore = null;
  if (m.loose.length) {
    const per = Math.max(2, Math.floor((width - 80) / 190)), rows = Math.ceil(m.loose.length / per);
    shore = { x: 40, y: y + 20, w: Math.min(Math.max(width - 80, 400), Math.min(per, m.loose.length) * 190 + 60), h: 52 + rows * 40 };
    m.loose.forEach((id, i) => pos.set(id, [shore.x + 30 + (i % per) * 190, shore.y + 56 + Math.floor(i / per) * 40]));
    y = shore.y + shore.h + 30;
  }
  // fit to what is drawn, not to the packing grid
  const all = [...pos.values()], bx0 = Math.min(...all.map((p) => p[0])) - 90, by0 = Math.min(0, ...boxes.map((b) => b.y)), bx1 = Math.max(...all.map((p) => p[0])) + 260;
  const bounds = all.length ? { x: bx0, y: by0, w: Math.max(bx1 - bx0, 400), h: Math.max(y - by0, 300) } : { x: 0, y: 0, w: 800, h: 600 };
  return (S.islandsCache = { data: S.data, pos, boxes, shore, bounds, stale: false, sig: islSig(), relaid });
}

// Draw the Islands map: land under each island, relationship lines and bundles, thoughts, names,
// and the + handles. Keeps the zoom and position between renders.
function renderIslands(v) {
  const m = atlasModel(), L = islandsLayout();
  S.islands = S.islands || { vb: null };
  const total = Object.keys(D().thoughts).length;
  const P = (id) => L.pos.get(id);
  const r = (id) => 4 + Math.min(8, m.deg.get(id) * 0.8);
  const svg = [];
  const B = L.bounds;
  svg.push(`<rect class="isl-sea" x="${B.x - 4000}" y="${B.y - 4000}" width="${B.w + 8000}" height="${B.h + 8000}"></rect>`);
  // land: rings of ground around every thought; higher ground where links are dense
  const layers = [[() => 64, "land0"], [() => 50, "land1"], [(id) => 20 + Math.min(28, m.deg.get(id) * 2.6), "land2"], [(id) => (m.deg.get(id) >= 3 ? 8 + Math.min(24, m.deg.get(id) * 1.9) : 0), "land3"]];
  for (const [rad, cls] of layers) {
    svg.push(`<g class="${cls}">`);
    for (const isl of m.islands) for (const id of isl.ids) { const rr = rad(id); if (rr) svg.push(`<circle cx="${P(id)[0].toFixed(1)}" cy="${P(id)[1].toFixed(1)}" r="${rr}"></circle>`); }
    svg.push("</g>");
  }
  if (L.shore) svg.push(`<rect class="land0" x="${L.shore.x}" y="${L.shore.y}" width="${L.shore.w}" height="${L.shore.h}" rx="26"></rect>
    <text class="isl-name" x="${L.shore.x + 24}" y="${L.shore.y + 26}">LOOSE THOUGHTS · ${m.loose.length}</text>`);
  // Every relationship is drawn from its own instance: two thoughts get one line; three or more get a
  // bundle of curves meeting at a merge marker. Each can be hovered and clicked to inspect it.
  const H = hierFrames(), f1 = (n) => n.toFixed(1), hitsOut = [], marks = [], bundles = [];
  svg.push(`<g class="isl-edges">`);
  const pairDrawn = new Set();
  for (const inst of Object.values(D().instances)) {
    const fr = frameOf(inst), hier = !!H[inst.frame];
    const mem = [], seen = new Set();
    for (const r of fr.roles) for (const f of inst.roles[r.name] || []) {
      if (!T(f.thought) || seen.has(f.thought) || !P(f.thought)) continue;
      seen.add(f.thought); mem.push({ id: f.thought, role: r });
    }
    if (mem.length < 2) continue;
    const sel = inst.id === S.inspect ? " sel" : "";
    if (mem.length === 2) {
      const [a, b] = mem.map((x) => P(x.id)), d = `M${f1(a[0])} ${f1(a[1])} L${f1(b[0])} ${f1(b[1])}`;
      const key = pairKey(mem[0].id, mem[1].id) + (hier ? "v" : "s");
      if (!pairDrawn.has(key)) { pairDrawn.add(key); svg.push(`<path class="${hier ? "ev" : "es"}${sel}" data-bi="${inst.id}" d="${d}"></path>`); }
      hitsOut.push(`<path class="rel-hit" data-inspect="${inst.id}" data-bi="${inst.id}" d="${d}"></path>`);
      continue;
    }
    const pts = mem.map((x) => P(x.id));
    let jx = pts.reduce((a, p) => a + p[0], 0) / pts.length, jy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    // the merge marker sits at the middle of its thoughts, nudged off any thought it would cover
    for (let k = 0, clear = 40; k < 24; k++) {
      let near = null, nd = Infinity;
      for (const [id, q] of L.pos) { const dd = Math.hypot(q[0] - jx, q[1] - jy); if (dd < nd) { nd = dd; near = q; } }
      if (!near || nd >= clear) break;
      const a = nd > .01 ? Math.atan2(jy - near[1], jx - near[0]) : k;
      jx = near[0] + Math.cos(a) * (clear + 1); jy = near[1] + Math.sin(a) * (clear + 1);
    }
    for (const [i, x] of mem.entries()) {
      const [tx, ty] = pts[i], dx = tx - jx, dy = ty - jy;
      // a gentle bow, so the curves fan out of the marker instead of meeting it as a star
      const qx = jx + dx * .5 - dy * .14, qy = jy + dy * .5 + dx * .14;
      const d = `M${f1(jx)} ${f1(jy)} Q ${f1(qx)} ${f1(qy)}, ${f1(tx)} ${f1(ty)}`;
      bundles.push(`<path class="eb${sel}" data-bi="${inst.id}" style="stroke:${x.role.color}" d="${d}"></path>`);
      hitsOut.push(`<path class="rel-hit" data-inspect="${inst.id}" data-bi="${inst.id}" d="${d}"></path>`);
    }
    marks.push(`<g class="rel-mark${sel}" data-inspect="${inst.id}" data-bi="${inst.id}" style="transform: translate(${f1(jx)}px, ${f1(jy)}px) scale(var(--lz, 1))"><title>${esc(fr.name)}: ${esc(mem.map((x) => T(x.id).title).join(", "))}</title>${S.marker === "tie" ? `<g transform="rotate(-28)">${markerSVG("tie")}</g>` : markerSVG("tilde")}</g>`);
  }
  svg.push(`<g class="isl-bundles">${bundles.join("")}</g>`, "</g>");
  // island names above each island
  for (const isl of m.islands) {
    const nx = Math.min(...isl.ids.map((id) => P(id)[0])) - 40, ny = Math.min(...isl.ids.map((id) => P(id)[1])) - 92;
    svg.push(`<text class="isl-name lbl-name" data-rank="${1e7 - isl.n}" x="${nx.toFixed(1)}" y="${ny.toFixed(1)}">${esc(T(isl.hub).title.toUpperCase())}<tspan class="isl-count" x="${nx.toFixed(1)}" dy="1.7em">ISLAND ${isl.n} · ${isl.ids.length} THOUGHTS</tspan></text>`);
  }
  svg.push(`<g class="isl-hits">${hitsOut.join("")}</g>`);
  // thoughts
  const big = new Set(m.islands.map((i) => i.hub));
  const showAll = total <= 45;
  for (const id of Object.keys(D().thoughts)) {
    const t = T(id), [x, y] = P(id), rr = r(id), cur = id === S.active;
    const major = cur || big.has(id) || m.deg.get(id) >= 4 || showAll;
    svg.push(`<g class="isl-node ${t.zone} ${cur ? "cur" : ""}" data-go="${id}" tabindex="0" role="button" aria-label="${esc(t.title)}">
      <title>${esc(t.title)}</title><circle class="k-${t.kind}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rr}"></circle>
      ${cur ? `<circle class="ring" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rr + 5}"></circle>` : ""}
      <text class="lbl ${major ? "" : "minor"} ${big.has(id) || cur ? "hub" : ""}" data-rank="${cur ? 1e6 : (big.has(id) ? 1e5 : 0) + m.deg.get(id)}" x="${(x + rr + 6).toFixed(1)}" y="${(y + 4).toFixed(1)}">${esc(t.title)}</text>
      ${cur ? `<text class="here" x="${x.toFixed(1)}" y="${(y + rr + 20).toFixed(1)}" text-anchor="middle">YOU ARE HERE</text>` : ""}</g>`);
  }
  svg.push(`<g class="isl-marks">${marks.join("")}</g>`);
  // the + handles beside each thought; they show only when zoomed in close enough (see islSetView)
  if (!cantEdit()) {
    svg.push(`<g class="isl-adds">`);
    for (const id of Object.keys(D().thoughts)) {
      const [x, y] = P(id), off = r(id) * 0.7;
      svg.push(`<g class="isl-add" data-conn="${id}" tabindex="0" role="button" aria-label="Connect ${esc(T(id).title)} to another thought" style="transform: translate(${(x - off).toFixed(1)}px, ${(y - off).toFixed(1)}px) scale(var(--lz, 1))">
        <title>Connect “${esc(T(id).title)}” to another thought</title><circle cx="-11" cy="-11" r="9"></circle><path d="M-15 -11 H-7 M-11 -15 V-7"></path></g>`);
    }
    svg.push(`</g>`);
  }
  S.connecting = null;
  let keep = S.islands.vb;
  // Laid out again because islands changed? Keep the zoom, and centre on the focused thought in its new place.
  if (L.relaid && keep) {
    const p = P(S.islands.centerOn && T(S.islands.centerOn) ? S.islands.centerOn : S.active);
    keep = p ? { x: p[0] - keep.w / 2, y: p[1] - keep.h / 2, w: keep.w, h: keep.h } : null;
  }
  L.relaid = false;
  S.islands.centerOn = null;
  v.innerHTML = `<div class="isl"><div class="atlas-bar"><h2 class="view-title">Islands</h2><span class="atlas-sub">${total} thoughts · ${m.islands.length} island${m.islands.length === 1 ? "" : "s"} · ${m.loose.length} loose</span>
      <span class="atlas-hint">Drag to pan, scroll to zoom. Click a thought to focus it; double-click to open its Neighbourhood.</span></div>
    <div class="isl-stage"><svg class="isl-svg" aria-label="Map of every thought" preserveAspectRatio="xMidYMid meet">${svg.join("")}</svg>
      <div class="isl-ctl"><button data-islands="in" aria-label="Zoom in" title="Zoom in">+</button><button data-islands="out" aria-label="Zoom out" title="Zoom out">−</button><button data-islands="fit" aria-label="Fit everything" title="Fit everything">⤢</button><button data-islands="here" aria-label="Centre on the focused thought" title="Centre on the focused thought">◎</button><button data-islands="relayout" aria-label="Re-arrange the map" title="Re-arrange the map${L.stale ? ": links have changed since it was laid out" : ""}" class="${L.stale ? "stale" : ""}">⟳</button></div>
      <div class="isl-conn-tip" hidden></div>
      <div class="isl-key ${S.islands.keyClosed ? "closed" : ""}"><button class="k" data-islands="key" aria-expanded="${!S.islands.keyClosed}" title="Show or hide the key">Key ${S.islands.keyClosed ? "▸" : "▾"}</button><span><i class="ln ev"></i>Broader and more specific</span><span><i class="ln es"></i>Other frames</span><span><i class="dots"></i>Bigger dot, more connections</span><span><i class="hill"></i>Higher ground, denser links</span><span><svg class="mk-key" width="24" height="16" viewBox="-12 -8 24 16" aria-hidden="true"><path class="mk-key-ln" d="M-12 -7 Q-4 -2 0 0 M-12 7 Q-4 2 0 0 M0 0 L12 0"></path><g class="rel-mark" transform="scale(.62)">${S.marker === "tie" ? `<g transform="rotate(-28)">${markerSVG("tie")}</g>` : markerSVG("tilde")}</g></svg>Three or more in one relationship</span></div>
      ${markToggleHTML()}</div></div>`;
  const svgEl = $(".isl-svg", v);
  islSetView(svgEl, keep || islFit(), false);
  islBind(svgEl);
}
// The view box that fits the whole map.
function islFit() {
  const B = islandsLayout().bounds, pad = 30;
  return { x: B.x - pad, y: B.y - pad, w: B.w + 2 * pad, h: B.h + 2 * pad };
}
// The view box always keeps the screen's shape, so zoom maths stays simple.
function islSetView(svg, vb, save = true) {
  const W = svg.clientWidth || 800, H = svg.clientHeight || 600;
  let { x, y, w, h } = vb;
  if (w / h > W / H) { const nh = (w * H) / W; y -= (nh - h) / 2; h = nh; } else { const nw = (h * W) / H; x -= (nw - w) / 2; w = nw; }
  S.islands.vb = { x, y, w, h };
  svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
  // labels stay the same size on screen at any zoom; when zoomed far out on a big web, only the main ones show
  svg.style.setProperty("--lz", (w / W).toFixed(4));
  svg.classList.toggle("far", W / w < 0.6 && islandsLayout().pos.size > 45);
  svg.classList.toggle("near", W / w >= 0.9);
  clearTimeout(S.declutterTimer); S.declutterTimer = setTimeout(() => islDeclutter(svg), 60);
}
// Hide labels that would overlap a more important one; they come back on hover or when you zoom in.
function islDeclutter(svg) {
  if (!svg.isConnected) return;
  const view = svg.getBoundingClientRect();
  const lbls = $$(".lbl, .lbl-name", svg).sort((a, b) => b.dataset.rank - a.dataset.rank), kept = [];
  for (const el of lbls) {
    el.classList.remove("crowded");
    if (getComputedStyle(el).display === "none") continue;
    const r = el.getBoundingClientRect();
    if (r.right < view.left || r.left > view.right || r.bottom < view.top || r.top > view.bottom) continue;
    if (kept.some((k) => r.left < k.right + 2 && r.right > k.left - 2 && r.top < k.bottom && r.bottom > k.top)) el.classList.add("crowded");
    else kept.push(r);
  }
}
// Zoom by factor f, keeping the point under the pointer (cx, cy) where it is.
function islZoom(svg, f, cx, cy) {
  const vb = S.islands.vb, r = svg.getBoundingClientRect();
  const px = cx == null ? 0.5 : (cx - r.left) / r.width, py = cy == null ? 0.5 : (cy - r.top) / r.height;
  const wx = vb.x + px * vb.w, wy = vb.y + py * vb.h, w = Math.min(Math.max(vb.w / f, 120), 40000), h = (w * vb.h) / vb.w;
  islSetView(svg, { x: wx - px * w, y: wy - py * h, w, h });
}
// Pointer handling for the Islands map: drag to pan, wheel to zoom, the + handles, double-click.
function islBind(svg) {
  svg.addEventListener("wheel", (e) => { e.preventDefault(); islZoom(svg, Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
  let drag = null;
  svg.addEventListener("pointerdown", (e) => { if (e.button !== 0) return; drag = { x: e.clientX, y: e.clientY, vb: { ...S.islands.vb }, moved: false }; });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) { drag.moved = true; svg.setPointerCapture(e.pointerId); svg.classList.add("panning"); }
    const s = drag.vb.w / svg.clientWidth;
    islSetView(svg, { x: drag.vb.x - dx * s, y: drag.vb.y - dy * s, w: drag.vb.w, h: drag.vb.h });
  });
  const end = (e) => {
    if (drag?.moved) { svg.classList.remove("panning"); e.stopPropagation(); S.islands.panned = true; }
    drag = null;
  };
  // While connecting, the line follows the pointer.
  svg.addEventListener("pointermove", (e) => { if (S.connecting) islConnMove(svg, e.clientX, e.clientY); });
  // Clicks in the map: start a connection from a + handle, finish it on another thought, or cancel it on the water.
  svg.addEventListener("click", (e) => {
    if (S.islands.panned) { S.islands.panned = false; e.stopPropagation(); return; }
    const add = e.target.closest(".isl-add");
    if (add && !S.connecting) { e.stopPropagation(); return islConnStart(svg, add.dataset.conn, e.clientX, e.clientY); }
    // Double-click opens a thought's Neighbourhood. The first click focuses the thought, which redraws the map, so
    // the second click lands on a new element and browsers don't reliably report a double-click. Count it here
    // instead: a second click on the same thought, in the same spot, within half a second.
    const node = e.target.closest(".isl-node");
    if (node && !S.connecting) {
      const t = performance.now(), last = S.lastIslandClick, id = node.dataset.go;
      S.lastIslandClick = { id, t, x: e.clientX, y: e.clientY };
      if (last && last.id === id && t - last.t < 500 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 8) {
        e.stopPropagation();
        S.lastIslandClick = null;
        S.view = "neighbourhood";
        return go(id);
      }
    }
    if (!S.connecting) return;
    e.stopPropagation();
    const n = e.target.closest(".isl-node, .isl-add");
    const target = n && (n.dataset.go || n.dataset.conn);
    if (target && target !== S.connecting.from) return islConnFinish(svg, target);
    islConnCancel(svg);
  }, true);
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", () => { drag = null; svg.classList.remove("panning"); });
  svg.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const add = e.target.closest?.(".isl-add"), n = e.target.closest?.(".isl-node");
    if (!add && !n) return;
    e.preventDefault();
    const id = add ? add.dataset.conn : n.dataset.go;
    if (S.connecting) return id !== S.connecting.from ? islConnFinish(svg, id) : islConnCancel(svg);
    if (add) { const r = add.getBoundingClientRect(); return islConnStart(svg, id, r.left + r.width / 2, r.top + r.height / 2); }
    go(id);
  });
}
const islWorld = (svg, cx, cy) => { const vb = S.islands.vb, r = svg.getBoundingClientRect(); return [vb.x + ((cx - r.left) / r.width) * vb.w, vb.y + ((cy - r.top) / r.height) * vb.h]; };
// Begin connecting: a line follows the pointer from the thought whose + was clicked.
function islConnStart(svg, from, cx, cy) {
  const p = islandsLayout().pos.get(from);
  if (!p) return;
  S.connecting = { from };
  svg.classList.add("connecting");
  $(`.isl-node[data-go="${CSS.escape(from)}"]`, svg)?.classList.add("conn-src");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("class", "conn-line");
  line.setAttribute("x1", p[0]); line.setAttribute("y1", p[1]);
  svg.appendChild(line);
  islConnMove(svg, cx, cy);
  const tip = $(".isl-conn-tip");
  tip.innerHTML = `Connecting <b>${esc(title(from))}</b>. Click another thought to link them, or click the water (or press Escape) to cancel.`;
  tip.hidden = false;
}
// Move the connecting line's free end to the pointer.
function islConnMove(svg, cx, cy) {
  const line = $(".conn-line", svg);
  if (!line) return;
  const [x, y] = islWorld(svg, cx, cy);
  line.setAttribute("x2", x); line.setAttribute("y2", y);
}
// Stop connecting and clear the line and highlight.
function islConnEnd(svg) {
  S.connecting = null;
  svg?.classList.remove("connecting");
  svg && $$(".conn-src", svg).forEach((n) => n.classList.remove("conn-src"));
  svg && $(".conn-line", svg)?.remove();
  const tip = $(".isl-conn-tip");
  if (tip) tip.hidden = true;
}
// Give up connecting (Escape, or a click on the water).
function islConnCancel(svg) {
  islConnEnd(svg);
  toast("Connection cancelled");
}
// Finish: ask which frame relates the two, using the link dialog. A suggested frame is filled in when Infolink has one.
function islConnFinish(svg, to) {
  const from = S.connecting.from;
  const line = $(".conn-line", svg), p = islandsLayout().pos.get(to);
  if (line && p) { line.setAttribute("x2", p[0]); line.setAttribute("y2", p[1]); line.classList.add("done"); }
  $(".isl-conn-tip").hidden = true;
  const hint = relatedFor(from, 100).find((r) => r.tid === to)?.hint;
  S.islands.centerOn = from;
  linkDialog(null, () => islConnEnd(svg), from, { other: T(to).title, ...(hint || {}) });
}
// The Islands buttons: zoom in and out, fit, centre on the focus, re-arrange, show or hide the key.
function islControl(act) {
  const svg = $(".isl-svg");
  if (!svg) return;
  if (act === "in") islZoom(svg, 1.4);
  else if (act === "out") islZoom(svg, 1 / 1.4);
  else if (act === "fit") islSetView(svg, islFit());
  else if (act === "key") {
    S.islands.keyClosed = !S.islands.keyClosed;
    const k = $(".isl-key"), b = $(".isl-key [data-islands=key]");
    k.classList.toggle("closed", S.islands.keyClosed); b.setAttribute("aria-expanded", !S.islands.keyClosed); b.textContent = `Key ${S.islands.keyClosed ? "▸" : "▾"}`;
  }
  else if (act === "relayout") { S.islandsCache = null; S.islandsRelaid = true; S.islands.vb = null; renderView(); toast("Map re-arranged"); }
  else if (act === "here") {
    const p = islandsLayout().pos.get(S.active);
    if (!p) return;
    const w = Math.min(S.islands.vb.w, 900), h = (w * S.islands.vb.h) / S.islands.vb.w;
    islSetView(svg, { x: p[0] - w / 2, y: p[1] - h / 2, w, h });
  }
}

// ----------------------------------------------------------- Gazetteer
// One card per island: its shape, its counts, and a readable tree from the broadest thoughts down.
function silhouetteSVG(isl, W = 120, Hh = 84) {
  const L = islandsLayout(), pts = isl.ids.map((id) => L.pos.get(id));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), pad = 64;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, s = Math.min(W / (Math.max(...xs) + pad - x0), Hh / (Math.max(...ys) + pad - y0));
  const c = (p, rr) => `<circle cx="${((p[0] - x0) * s).toFixed(1)}" cy="${((p[1] - y0) * s).toFixed(1)}" r="${Math.max(0.8, rr * s).toFixed(1)}"></circle>`;
  const m = atlasModel();
  return `<svg class="gz-sil" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}" aria-hidden="true"><g class="land1">${pts.map((p) => c(p, 64)).join("")}</g><g class="land2">${pts.map((p) => c(p, 44)).join("")}</g>
    <g class="gz-dots">${isl.ids.map((id) => c(L.pos.get(id), 5 + Math.min(10, m.deg.get(id)))).join("")}</g></svg>`;
}
// A thought in the Gazetteer, as a button.
function gzChip(id, extra = "") {
  const t = T(id), cur = id === S.active;
  return `<button class="gz-node ${t.zone} ${cur ? "cur" : ""}" data-go="${id}">${kindBadge(t.kind)}${esc(t.title)}${extra}${cur ? `<span class="here">You are here</span>` : ""}</button>`;
}
// The Gazetteer's "also" line: thoughts related through other frames, with their roles.
function gzAlso(items, brief) {
  if (!items.length) return "";
  if (brief) return `<div class="gz-also"><span class="k">Also</span><span class="gz-more">${items.length} related through other frames</span></div>`;
  return `<div class="gz-also"><span class="k">Also</span>${items.map((a) => `<button class="gz-tag" data-go="${a.id}">${esc(T(a.id).title)} <span>· ${esc(roleWord(a.role))}${a.via ? `, via ${esc(T(a.via).title)}` : ""}</span></button>`).join("")}</div>`;
}
// One island's tree in the Gazetteer, broadest thoughts first.
function gzTree(node, depth, brief) {
  const role = depth && node.role && !/^(specific|part)$/i.test(node.role) ? ` <span class="gz-role">· ${esc(roleWord(node.role))}</span>` : "";
  const kids = node.kids.length ? (brief && depth >= 1
    ? `<p class="gz-more" style="margin:6px 0 0 22px">${node.kids.length} more specific</p>`
    : `<ul class="gz-kids">${node.kids.map((k) => `<li>${gzTree(k, depth + 1, brief)}</li>`).join("")}</ul>`) : "";
  return `${gzChip(node.id, role)}${kids}${gzAlso(node.also, brief)}`;
}
// The Gazetteer view: every island as an entry, with its silhouette, size and tree of thoughts.
function renderGazetteer(v) {
  const m = atlasModel();
  S.gazetteer = S.gazetteer || { order: "size", detail: "all" };
  const brief = S.gazetteer.detail === "brief";
  const list = [...m.islands];
  if (S.gazetteer.order === "recent") list.sort((a, b) => b.changed.localeCompare(a.changed));
  if (S.gazetteer.order === "az") list.sort((a, b) => T(a.hub).title.localeCompare(T(b.hub).title));
  const cards = list.map((isl) => {
    const tr = islandTree(isl);
    const others = tr.others.length ? `<p class="gz-more">Not linked to the rest of this tree: ${tr.others.map((id) => `<button class="link-btn" data-go="${id}">${esc(T(id).title)}</button>`).join(", ")}</p>` : "";
    return `<article class="gz-card"><header><div><p class="k">Island ${isl.n}${isl.n === 1 && m.islands.length > 1 ? " · largest" : ""}</p><h3>${esc(T(isl.hub).title)}</h3>
      <p class="gz-stats">${isl.ids.length} thoughts · ${isl.rels} relationship${isl.rels === 1 ? "" : "s"} · ${tr.depth} level${tr.depth === 1 ? "" : "s"} deep<br>${kindSummary(isl.ids)}</p></div>${silhouetteSVG(isl)}</header>
      <div class="gz-tree">${tr.trees.length > 1 || tr.depth > 1 ? `<p class="k">Broadest</p>` : ""}${tr.trees.map((n) => `<div class="gz-root">${gzTree(n, 0, brief)}</div>`).join("")}${others}</div></article>`;
  });
  const loose = m.loose.length ? `<article class="gz-card gz-loose"><p class="k">Loose thoughts · ${m.loose.length}</p><p class="gz-stats">Not connected to anything yet.</p>
    ${m.loose.map((id) => { const s = relatedFor(id, 2); return `<div class="gz-loose-row">${gzChip(id)}${s.length ? `<span class="gz-more">Maybe related: ${s.map((r) => esc(T(r.tid).title)).join(", ")}</span>` : ""}</div>`; }).join("")}</article>` : "";
  const sel = (name, opts, label) => `<label class="atlas-sel">${label}<select data-gz="${name}">${opts.map(([val, lab]) => `<option value="${val}" ${S.gazetteer[name] === val ? "selected" : ""}>${lab}</option>`).join("")}</select></label>`;
  const keep = $(".gz-pad", v)?.scrollTop;
  v.innerHTML = `<div class="view-pad gz-pad"><div class="atlas-bar flat"><h2 class="view-title">Gazetteer</h2><span class="atlas-sub">${Object.keys(D().thoughts).length} thoughts · ${m.islands.length} island${m.islands.length === 1 ? "" : "s"} · ${m.loose.length} loose</span>
      <span class="atlas-tools">${sel("order", [["size", "Largest first"], ["recent", "Most recently changed"], ["az", "A to Z"]], "Order")}${sel("detail", [["all", "Show everything"], ["brief", "Show broadest thoughts"]], "Detail")}</span></div>
    <div class="gz-grid">${cards.join("")}${loose}</div>${!cards.length && !loose ? `<p class="empty-state">Nothing yet.</p>` : ""}</div>`;
  if (keep) $(".gz-pad", v).scrollTop = keep;
}
document.addEventListener("change", (e) => {
  const k = e.target.dataset?.gz;
  if (!k || !S.gazetteer) return;
  S.gazetteer[k] = e.target.value;
  renderView();
});
