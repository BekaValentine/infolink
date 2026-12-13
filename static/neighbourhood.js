// The Neighbourhood view: the focused thought in the middle of a fixed-size stage (scaled to fit), with
// regions of cards around it (see neighbours), lines routed to each card's facing side (see drawLinks), and
// cards flying to their new places when the focus changes (see transition).

// The Neighbourhood's tools, floating in the bottom-left corner of the map: the line key, with card size and the
// merge marker below it. Stacked, they stay narrow enough to clear the Specific region. They sit outside the scaled
// stage so they stay the same size however small the map gets.
function renderNeighbourhoodTools() {
  const box = $("#neighbourhood-tools");
  if (!box) return;
  box.innerHTML = `${lineKeyHTML()}<div class="nt-row"><div class="ts-ctl" role="group" aria-label="Card size"><button data-card-size="-1" aria-label="Smaller cards" title="Smaller cards: fit more on the map" ${S.tileScale <= TS_MIN ? "disabled" : ""}>−</button>
    <output title="Card size">${Math.round(S.tileScale * 100)}%</output><button data-card-size="1" aria-label="Bigger cards" title="Bigger cards" ${S.tileScale >= TS_MAX ? "disabled" : ""}>+</button></div>${markToggleHTML()}</div>`;
}
// What the lines' styles mean: one entry per zone, and gaps. Rest the pointer on one for an explanation.
const lineKeyHTML = () => `<div class="legend" aria-label="Line key"><span tabindex="0" data-tip="vault"><i class="lg solid" aria-hidden="true"></i>Vault</span><span tabindex="0" data-tip="frontier"><i class="lg dashed" aria-hidden="true"></i>Frontier</span><span tabindex="0" data-tip="gap"><i class="lg gap" aria-hidden="true"></i>Gap</span></div>`;
const TS_MIN = .6, TS_MAX = 1.4;
// Make the Neighbourhood's cards bigger or smaller by one step (10%), and remember it.
function setTileScale(step) {
  const ts = Math.round(Math.min(TS_MAX, Math.max(TS_MIN, S.tileScale + step * .1)) * 10) / 10;
  if (ts === S.tileScale) return;
  S.tileScale = ts;
  renderNeighbourhoodTools();
  const stage = $(".neighbourhood-stage");
  if (stage) { stage.style.setProperty("--ts", ts); $$(".mregion", stage).forEach(masks); pumpLinks(300); }
  clearTimeout(S.tileScaleTimer);
  S.tileScaleTimer = setTimeout(() => api("PUT", "/api/config", { tileScale: S.tileScale }).catch((e) => toast(e.message)), 400);
}


// What goes where on the Neighbourhood map around X. Each item is a card:
//   {slot: up | down | left | right, type: thought | gap | sibling, tid, role, inst, frame, hint}
// - up / down: X's broader and more specific thoughts, from hierarchical frames (a frame with one role
//   pointing up and one down, such as Generalization or Part of)
// - right: every other relationship X is in. A relationship of three or more thoughts gives each of the
//   others a card (drawn as a bundle), plus a "gap" card for each empty core role
// - left: siblings, which share a broader thought with X; one card each, listing every way (sibling.ways)
// (A thought with no relationships at all gets "Maybe related" suggestions instead; renderNeighbourhood
// asks relatedFor for those, as sugg cards.)
// When X is itself a relationship, its fillers are shown around it by their roles' directions instead.
function neighbours(X) {
  const items = [];
  if (isInst(X)) {
    const inst = D().instances[X], fr = frameOf(inst);
    for (const r of fr.roles) {
      const slot = r.dir === "up" ? "up" : r.dir === "down" ? "down" : "right";
      const fs = (inst.roles[r.name] || []).filter((f) => T(f.thought));
      fs.forEach((f) => items.push({ slot, type: "thought", tid: f.thought, role: r, inst, frame: fr, hint: `${T(f.thought).title} ${fillPhrase(r.phrase, inst)}` }));
      if (!fs.length && r.core) items.push({ slot, type: "gap", role: r, inst, frame: fr });
    }
    return items;
  }
  const H = hierFrames(), parents = [];
  for (const p of participations(X)) {
    const roles = p.frame.roles, vert = !!H[p.inst.frame];
    if (roles.length <= 2) {
      const others = roles.length === 1 ? [p.role] : roles.filter((r) => r.name !== p.role.name);
      for (const r of others) {
        const slot = vert ? (r.dir === "up" ? "up" : "down") : "right";
        const fs = (p.inst.roles[r.name] || []).filter((f) => f.thought !== X && T(f.thought));
        if (!fs.length && r.core && roles.length > 1) items.push({ slot, type: "gap", role: r, inst: p.inst, frame: p.frame });
        fs.forEach((f) => {
          items.push({ slot, type: "thought", tid: f.thought, role: r, inst: p.inst, frame: p.frame, hint: `${T(X).title} ${fillPhrase(p.role.phrase, p.inst, X)}` });
          if (slot === "up") parents.push(f.thought);
        });
      }
    } else {
      // A relationship of three or more: each other thought in it gets its own card on the right,
      // and their lines are drawn as one bundle (see drawLinks).
      for (const r of roles) {
        const fs = (p.inst.roles[r.name] || []).filter((f) => f.thought !== X && T(f.thought));
        fs.forEach((f) => items.push({ slot: "right", type: "thought", tid: f.thought, role: r, inst: p.inst, frame: p.frame,
          hint: `${T(f.thought).title} ${fillPhrase(r.phrase, p.inst, f.thought)}` }));
        if (!fs.length && r.core && !(p.inst.roles[r.name] || []).length) items.push({ slot: "right", type: "gap", role: r, inst: p.inst, frame: p.frame });
      }
    }
  }
  // Left: siblings, the other thoughts under the same broader thoughts. Not related to X directly.
  // A thought can be a sibling in several ways: under more than one broader thought, or under the same one
  // through more than one frame. It gets one card, with a line for every way.
  const seen = new Set([X, ...items.map((i) => i.tid).filter(Boolean)]);
  const sibs = new Map();
  for (const par of new Set(parents)) {
    for (const inst of Object.values(D().instances)) {
      const pair = H[inst.frame];
      if (!pair || !(inst.roles[pair[0].name] || []).some((f) => f.thought === par)) continue;
      for (const f of inst.roles[pair[1].name] || []) {
        if (seen.has(f.thought) || !T(f.thought)) continue;
        if (!sibs.has(f.thought)) sibs.set(f.thought, []);
        const ways = sibs.get(f.thought);
        if (!ways.some((w) => w.parent === par && w.inst.id === inst.id)) ways.push({ parent: par, inst, role: pair[1] });
      }
    }
  }
  for (const [tid, ways] of sibs) {
    const w0 = ways[0];
    const say = (w) => (w.role.phrase ? fillPhrase(w.role.phrase, w.inst).replace(/^is /, "") : `under ${T(w.parent).title}`);
    items.push({ slot: "left", type: "sibling", tid, parent: w0.parent, ways, role: w0.role, inst: w0.inst, frame: frameOf(w0.inst),
      hint: `${T(tid).title} is also ${ways.map(say).join("; and ")}` });
  }
  const order = { up: 0, down: 1, left: 2, right: 3 };
  // keep the cards of one relationship together, in the frame's role order, so its bundle stays compact
  const ri = (it) => it.frame.roles.indexOf(it.role);
  // bigger relationships first on the right, as their cards used to be, so their bundles are in view
  const big = (it) => (it.slot === "right" && it.frame.roles.length > 2 ? 1 : 0);
  return items.sort((a, b) => order[a.slot] - order[b.slot] || big(b) - big(a) || a.frame.name.localeCompare(b.frame.name) || a.inst.id.localeCompare(b.inst.id) || ri(a) - ri(b));
}

// One card on the Neighbourhood map (see neighbours for the kinds of item).
function tileHTML(it, attrs) {
  if (it.type === "sugg") return suggTileHTML(it, attrs);
  if (it.type === "gap") {
    return `<button class="tile gap" ${attrs} data-color="${it.role.color}" data-bi="${it.inst.id}" data-fill="${it.inst.id}" data-role="${esc(it.role.name)}" title="Fill this role">
      <span class="kick" style="color:${it.role.color}"><i style="background:transparent;border:1.5px dashed ${it.role.color}"></i>${esc(it.role.name)} · empty</span>
      <span class="name">Add a ${esc(it.role.name.toLowerCase())}</span></button>`;
  }

  const t = T(it.tid);
  const sib = it.type === "sibling";
  const kick = sib ? `<span class="kick sib"><i></i>Sibling${it.ways.length > 1 ? ` · ${it.ways.length} ways` : ""}</span>`
    : `<span class="kick" style="color:${it.role.color}"><i style="background:${it.role.color}"></i>${esc(it.role.name)}${it.slot === "right" && it.frame.name !== it.role.name ? ` · ${esc(it.frame.name)}` : ""}</span>`;
  return `<div class="tile ${t.zone} ${sib ? "sibling" : ""} ${!sib && (it.inst.uses || 0) === 0 ? "faded" : ""}" ${attrs} data-tid="${it.tid}" ${sib ? `data-parent="${it.parent}" data-ways="${esc(it.ways.map((w) => `${w.parent}|${w.inst.id}|${w.role.color}`).join(" "))}"` : ""}
    data-color="${it.role.color}" ${sib ? "" : `data-bi="${it.inst.id}"`} data-w="${it.inst.uses || 0}" data-zone="${t.zone}">
    <button class="tile-main" data-go="${it.tid}" ${sib ? "" : `data-via="${it.inst.id}"`} title="${esc(it.hint)}">${kick}
    <span class="name">${kindBadge(t.kind)}${esc(t.title)}</span></button></div>`;
}

const addBtn = (id) => readonly() ? "" : `<button class="tile-add" data-add="${esc(id)}" aria-label="Add a thought related to ${esc(title(id))}" title="Add a related thought">+</button>`;

// ------------------------------------------------- creating related thoughts
const phraseFrom = (role, srcName) => (role.phrase || "").replace(/\{([^}]+)\}/g, (_, r) => (r === srcName ? "this" : `[${r}]`)).replace(/^is /, "");

// The + menu on a card: choose a kind of relationship, then name the new related thought.
function addPicker(anchorEl, src) {
  if (isInst(src)) {
    const inst = D().instances[src], fr = frameOf(inst);
    showPop(anchorEl, `<div class="k">Add to ${esc(instTitle(inst))}</div><div class="add-roles">${fr.roles.map((r) => {
      const n = (inst.roles[r.name] || []).length;
      return `<button class="btn ${!n && r.core ? "pend" : ""}" data-fillrole="${esc(r.name)}" data-inst="${src}"><i style="background:${r.color}"></i>${n ? "Another" : "A"} ${esc(r.name.toLowerCase())}${!n && r.core ? " (empty)" : ""}</button>`;
    }).join("")}</div>`, "wide");
    return;
  }
  const H = hierFrames();
  const opt = (spec, label, sub, color) => `<button class="add-opt" data-spec="${esc(JSON.stringify(spec))}" style="--c:${color}" title="${esc(label)}: ${esc(sub)}"><i></i><b>${esc(label)}</b><small>${esc(sub)}</small></button>`;
  const above = Object.entries(H).map(([fid, [up, down]]) => opt({ frame: fid, newRole: up.name, srcRole: down.name }, up.name, phraseFrom(up, down.name), up.color)).join("");
  const below = Object.entries(H).map(([fid, [up, down]]) => opt({ frame: fid, newRole: down.name, srcRole: up.name }, down.name, phraseFrom(down, up.name), down.color)).join("");
  const parents = neighbours(src).filter((i) => i.slot === "up" && i.type === "thought");
  const sibs = parents.map((p) => {
    const [up, down] = H[p.inst.frame];
    return opt({ frame: p.inst.frame, newRole: down.name, parentRole: up.name, parent: p.tid }, `Under ${T(p.tid).title}`, `${down.name.toLowerCase()}, beside this`, down.color);
  }).join("") || `<span class="r-meta">Add a broader thought first; siblings share it.</span>`;
  const right = Object.entries(D().frames).filter(([fid, fr]) => !H[fid] && fr.roles.length <= 2).flatMap(([fid, fr]) =>
    fr.roles.map((r) => {
      const other = fr.roles.length === 1 ? r : fr.roles.find((x) => x !== r);
      return opt({ frame: fid, newRole: r.name, srcRole: other.name }, r.name, phraseFrom(r, other.name) || fr.name.toLowerCase(), r.color);
    })).join("");
  showPop(anchorEl, `${titleOptions()}<div class="k">Add a thought related to</div><strong style="margin-top:-4px">${esc(title(src))}</strong>
    <input class="add-title" id="addtitle" list="titles" placeholder="Title: a new thought, or one you have" autocomplete="off">
    <div class="add-compass">
      <div class="ac-up"><span class="k">Above · broader</span><div class="opts">${above}</div></div>
      <div class="ac-left"><span class="k">Left · sibling</span><div class="opts col">${sibs}</div></div>
      <div class="ac-mid"><button class="ac-close" data-popclose title="Close" aria-label="Close">${kindBadge(kindOf(src))}</button></div>
      <div class="ac-right"><span class="k">Right · related</span><div class="opts col">${right}<button class="btn" data-addother>Other frame…</button></div></div>
      <div class="ac-down"><span class="k">Below · specific</span><div class="opts">${below}</div></div>
    </div>`, "compass");
  const pop = $("#pop");
  pop.dataset.src = src;
  $("#addtitle", pop).focus();
}

// Make a new thought and relate it to src as the picker's choice says, then focus it.
async function createRelated(src, spec) {
  const pop = $("#pop"), inp = $("#addtitle", pop), name = inp.value.trim();
  if (!name) { inp.classList.add("need"); inp.placeholder = "Type a title first"; inp.focus(); return; }
  try {
    const existing = findByTitle(name);
    if (existing && (existing.id === src || existing.id === spec.parent)) throw new Error("Pick a different thought for that.");
    const anchorId = spec.parent || src, anchorRole = spec.parent ? spec.parentRole : spec.srcRole;
    if (existing && Object.values(D().instances).some((i) => i.frame === spec.frame
        && (i.roles[anchorRole] || []).some((f) => f.thought === anchorId) && (i.roles[spec.newRole] || []).some((f) => f.thought === existing.id))) {
      throw new Error(`“${existing.title}” is already linked that way.`);
    }
    const oid = existing ? existing.id : await resolveThought(name);
    let roles;
    if (spec.parent) roles = { [spec.parentRole]: [{ thought: spec.parent, anchor: null }], [spec.newRole]: [{ thought: oid, anchor: null }] };
    else if (spec.newRole === spec.srcRole) roles = { [spec.newRole]: [{ thought: src, anchor: null }, { thought: oid, anchor: null }] };
    else roles = { [spec.srcRole]: [{ thought: src, anchor: null }], [spec.newRole]: [{ thought: oid, anchor: null }] };
    await api("POST", "/api/instances", { frame: spec.frame, roles });
    pop.hidden = true;
    await load();
    toast(spec.parent ? `Added “${name}” beside this, under ${T(spec.parent).title}` : `Added “${name}” as ${spec.newRole.toLowerCase()}`);
  } catch (err) { toast(err.message); }
}

// ---------------------------------------------------------- the map stage
// The neighbourhood is laid out once on a fixed design-size stage, then scaled to fit the window,
// so resizing changes only scale, never arrangement. Each region scrolls on its own.
const STAGE = { w: 1000, h: 720 };
// General and Specific keep to the middle, between the side columns, and reach to the top and bottom edges;
// they stop short of the focused card to leave room for their lines. The side columns run almost the full height;
// Siblings stops higher to leave the bottom-left corner for the tools (see renderNeighbourhoodTools).
const REGIONS = {
  up: { x: 256, y: 30, w: 488, h: 196, flow: "grid up", label: "General" },
  down: { x: 256, y: 482, w: 488, h: 206, flow: "grid", label: "Specific" },
  left: { x: 14, y: 40, w: 232, h: 516, flow: "col", label: "Siblings" }, // shorter: the tools sit below it
  right: { x: 754, y: 40, w: 232, h: 648, flow: "col", label: "Related by frames" },
};
const CENTER = { x: 500, y: 352 };
const LinkLoop = { until: 0, raf: 0 };

// Give each card a stable key (t:id, or g:relationship:role for gaps), so transitions can follow it.
function keyed(items) {
  const seen = {};
  return items.map((it) => {
    const base = it.type === "gap" ? `g:${it.inst.id}:${it.role.name}` : `t:${it.tid}`;
    seen[base] = (seen[base] || 0) + 1;
    return { ...it, key: seen[base] > 1 ? `${base}#${seen[base]}` : base };
  });
}

// One region of cards (General, Specific, Siblings or Related), with its label and count.
function regionHTML(slot, list) {
  const r = REGIONS[slot];
  const maybe = list.length && list.every((i) => i.type === "sugg") ? { up: "Maybe broader", down: "Maybe more specific", left: "Maybe related", right: "Maybe related" }[slot] : null;
  const label = `<span class="region-label ${slot}" style="${slot === "left" || slot === "right" ? `left:${r.x}px;top:${r.y - 26}px;width:${r.w}px` : `left:${r.x}px;top:${slot === "up" ? r.y - 22 : r.y + r.h + 4}px;width:${r.w}px`}">${maybe || r.label}${list.length ? ` · ${list.length}` : ""}</span>`;
  return `${label}<div class="mregion ${r.flow}" data-slot="${slot}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px">
    <div class="region-inner">${list.map((it) => tileHTML(it, `data-key="${esc(it.key)}" data-slot="${slot}"`)).join("")}</div></div>`;
}

// The focused thought's card in the middle.
function centerHTML(X, items) {
  if (isInst(X)) {
    const inst = D().instances[X], fr = frameOf(inst), gaps = emptyCore(inst).length;
    return `<div class="tile center" data-key="i:${X}" style="left:${CENTER.x}px;top:${CENTER.y}px"><span class="kick">Frame instance · ${esc(fr.name)}</span><span class="name">${esc(instTitle(inst))}</span>
      <span class="sub">${fr.roles.length} roles${gaps ? ` · ${gaps} empty` : ""}</span>${addBtn(X)}</div>`;
  }
  const t = T(X);
  const direct = items.filter((i) => i.type !== "sibling" && i.type !== "gap" && i.type !== "sugg").length;
  return `<div class="tile center" data-key="t:${X}" style="left:${CENTER.x}px;top:${CENTER.y}px"><span class="kick">Focused thought · ${t.kind} · ${t.zone}</span>
    <span class="name">${esc(t.title)}</span><span class="sub">${direct} connection${direct === 1 ? "" : "s"}</span>${addBtn(X)}</div>`;
}

// Draw the Neighbourhood around S.active. The first time, it builds the stage; after that it
// replaces the cards and animates them from where they were (transition), keeping the stage.
function renderNeighbourhood(v) {
  const X = S.active;
  let items = keyed(neighbours(X));
  // An unconnected thought gets suggestions instead of an empty map.
  const loose = !isInst(X) && !items.length;
  if (loose) items = keyed(relatedFor(X, 6).map(suggItem));
  let stage = $(".neighbourhood-stage", v);
  const fresh = !stage;
  if (fresh) {
    v.innerHTML = `<div class="neighbourhood"><div class="neighbourhood-stage" style="width:${STAGE.w}px;height:${STAGE.h}px">
      <svg class="rings" aria-hidden="true" width="${STAGE.w}" height="${STAGE.h}"><circle cx="${CENTER.x}" cy="${CENTER.y}" r="140" fill="none" stroke="#CFC9BC"/>
        <circle cx="${CENTER.x}" cy="${CENTER.y}" r="250" fill="none" stroke="#DAD4C8" stroke-dasharray="2 6"/><line x1="${CENTER.x}" y1="150" x2="${CENTER.x}" y2="555" stroke="#DAD4C8"/></svg>
      <svg class="links" aria-hidden="true" width="${STAGE.w}" height="${STAGE.h}"></svg><div class="layer"></div><div class="fly"></div>
      <svg class="hits" width="${STAGE.w}" height="${STAGE.h}"></svg></div>
      <div id="neighbourhood-tools" class="neighbourhood-tools"></div></div>`;
    stage = $(".neighbourhood-stage", v);
    renderNeighbourhoodTools();
    stage.addEventListener("scroll", (e) => { if (e.target.classList?.contains("mregion")) { masks(e.target); pumpLinks(60); } }, true);
    stage.addEventListener("wheel", (e) => {
      const reg = e.target.closest(".mregion.row");
      if (reg && Math.abs(e.deltaY) > Math.abs(e.deltaX) && reg.scrollWidth > reg.clientWidth) { reg.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });
  }
  stage.style.setProperty("--ts", S.tileScale || 1);
  fitStage(v);
  const before = fresh ? null : snapshot(stage);
  const keepScroll = !fresh && S.neighbourhoodFocus === X ? Object.fromEntries($$(".mregion", stage).map((r) => [r.dataset.slot, [r.scrollLeft, r.scrollTop]])) : null;
  const bySlot = { up: [], down: [], left: [], right: [] };
  items.forEach((it) => bySlot[it.slot].push(it));
  $(".layer", stage).innerHTML = Object.entries(bySlot).map(([slot, list]) => regionHTML(slot, list)).join("") + centerHTML(X, items)
    + (!loose ? "" : `<div class="empty-state" style="position:absolute;left:${CENTER.x}px;top:${CENTER.y + 90}px;transform:translateX(-50%);text-align:center;width:420px">${items.length
      ? "Nothing linked yet. The dotted cards might be related: open one, or choose Link on it to connect them."
      : "Nothing linked yet, and nothing looks related. Use + on the card to add a related thought, or select text in the reading pane."}</div>`);
  $$(".mregion", stage).forEach((r) => {
    if (keepScroll?.[r.dataset.slot]) [r.scrollLeft, r.scrollTop] = keepScroll[r.dataset.slot];
    masks(r);
  });
  S.neighbourhoodFocus = X;
  if (fresh) $$(".layer [data-key]", stage).forEach((el, i) => { el.style.animationDelay = `${Math.min(i, 12) * 25}ms`; el.classList.add("appear"); });
  else transition(stage, before);
  pumpLinks(fresh ? 700 : 900);
}

// Scale the fixed-size stage (STAGE) to fit the view, keeping its proportions.
function fitStage(v) {
  const neighbourhood = $(".neighbourhood", v), stage = $(".neighbourhood-stage", v);
  if (!neighbourhood || !stage) return;
  const W = neighbourhood.clientWidth, H = neighbourhood.clientHeight;
  const s = Math.min(W / STAGE.w, H / STAGE.h);
  stage._s = s;
  stage.style.transform = `translate(${(W - STAGE.w * s) / 2}px, ${(H - STAGE.h * s) / 2}px) scale(${s})`;
}

// An element's rectangle in stage units (the stage is scaled to fit the window).
function stageRect(stage, el) {
  const s = stage._s || 1, sr = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
  return { x: (r.left - sr.left) / s, y: (r.top - sr.top) / s, w: r.width / s, h: r.height / s };
}

// how much of a tile is visible inside its scrolling region (0..1), and that visible rectangle
function visibleRect(stage, el) {
  const r = stageRect(stage, el), reg = el.closest(".mregion");
  if (!reg) return { r, frac: 1, vis: r };
  const g = stageRect(stage, reg);
  const x1 = Math.max(r.x, g.x), y1 = Math.max(r.y, g.y), x2 = Math.min(r.x + r.w, g.x + g.w), y2 = Math.min(r.y + r.h, g.y + g.h);
  if (x2 <= x1 || y2 <= y1) return { r, frac: 0, vis: null };
  return { r, frac: ((x2 - x1) * (y2 - y1)) / Math.max(1, r.w * r.h), vis: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } };
}

// Where every visible card is now, and a copy of it, before the map changes.
function snapshot(stage) {
  const m = new Map();
  $$(".layer [data-key]", stage).forEach((el) => {
    const v = visibleRect(stage, el);
    if (v.frac > 0) m.set(el.dataset.key, { rect: v.r, frac: v.frac, clone: el.cloneNode(true) });
  });
  return m;
}

// FLIP: tiles present before and after fly from their old place to their new one;
// new tiles fade in, departed tiles fade out where they were.
function transition(stage, before) {
  const fly = $(".fly", stage);
  fly.innerHTML = "";
  // Cards in the regions are zoomed by the card size (--ts); copies in the fly layer are not, so they are laid out at
  // their unzoomed size and scaled with a transform from their top-left corner. That keeps every movement in plain
  // stage units, exactly as at 100%. The focused card is never zoomed.
  const zoomOf = (el) => (el.classList.contains("center") ? 1 : S.tileScale || 1);
  for (const [key, el] of new Map($$(".layer [data-key]", stage).map((e) => [e.dataset.key, e]))) {
    const old = before.get(key);
    const v = visibleRect(stage, el);
    if (!old || v.frac < .3) { el.classList.add("appear"); el.style.animationDelay = "160ms"; continue; }
    const to = v.r, from = old.rect;
    if (Math.abs(to.x - from.x) < 1 && Math.abs(to.y - from.y) < 1 && Math.abs(to.w - from.w) < 1) continue;
    const z = zoomOf(el), s0 = from.w / to.w;
    const f = el.cloneNode(true);
    f.classList.add("flyer");
    f.removeAttribute("id");
    // start: the new card's box, shrunk or grown to the old card's width and centred on where the old card was
    const tx = from.x + from.w / 2 - (to.w * s0) / 2 - to.x, ty = from.y + from.h / 2 - (to.h * s0) / 2 - to.y;
    Object.assign(f.style, { left: `${to.x}px`, top: `${to.y}px`, width: `${to.w / z}px`, height: `${to.h / z}px`, animation: "none",
      transformOrigin: "0 0", transform: `translate(${tx}px, ${ty}px) scale(${z * s0})` });
    fly.appendChild(f);
    el.dataset.hidden = "1";
    el.style.visibility = "hidden";
    requestAnimationFrame(() => requestAnimationFrame(() => { f.style.transition = "transform .55s cubic-bezier(.22,.8,.24,1)"; f.style.transform = `translate(0px, 0px) scale(${z})`; }));
    setTimeout(() => { f.remove(); delete el.dataset.hidden; el.style.visibility = ""; pumpLinks(40); }, 600);
    before.delete(key);
  }
  const now = new Set($$(".layer [data-key]", stage).map((e) => e.dataset.key));
  for (const [key, old] of before) {
    if (now.has(key)) continue;
    const g = old.clone, r = old.rect, z = zoomOf(g);
    g.classList.add("fading");
    Object.assign(g.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w / z}px`, height: `${r.h / z}px`, animation: "none",
      transformOrigin: "0 0", transform: `translate(0px, 0px) scale(${z})`, opacity: String(Math.min(1, old.frac * 1.2)) });
    fly.appendChild(g);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      g.style.transition = "opacity .32s ease, transform .32s ease"; g.style.opacity = "0";
      g.style.transform = `translate(${r.w * .03}px, ${r.h * .03}px) scale(${z * .94})`;
    }));
    setTimeout(() => g.remove(), 360);
  }
}

// Fade the ends of a scrolling region where more cards are hidden.
function masks(reg) {
  const row = reg.classList.contains("row");
  const start = row ? reg.scrollLeft > 2 : reg.scrollTop > 2;
  const end = row ? reg.scrollLeft + reg.clientWidth < reg.scrollWidth - 2 : reg.scrollTop + reg.clientHeight < reg.scrollHeight - 2;
  reg.style.setProperty("--ms", start ? "34px" : "0px");
  reg.style.setProperty("--me", end ? "34px" : "0px");
  reg.classList.toggle("scrolls", start || end);
}

// Redraw the lines every frame for the next `ms` milliseconds, while cards move or scroll.
function pumpLinks(ms) {
  LinkLoop.until = Math.max(LinkLoop.until, performance.now() + ms);
  if (LinkLoop.raf) return;
  const tick = () => {
    drawLinks($("#view"));
    if (performance.now() < LinkLoop.until) LinkLoop.raf = requestAnimationFrame(tick);
    else LinkLoop.raf = 0;
  };
  LinkLoop.raf = requestAnimationFrame(tick);
}

// where a line from a box's centre toward (x, y) crosses the box's edge

// Lines meet cards on the side that faces the focus. Up and down: from the middle of the focus's top or
// bottom side to the middle of the card's facing side, as curves that leave and arrive vertically; where two
// would lie on top of each other (cards stacked in one column), their ends move apart on the cards.
// Right (and left): from points spread along the focus's side, ordered by where each line lands, as curves that
// leave and arrive horizontally. Such a curve stays inside the box between its ends, so on the right it keeps to
// the gap between the focus and the column and never passes behind a card.
// ---------------------------------------------------------- drawing the lines
// drawLinks runs on every animation frame while cards move or regions scroll (see pumpLinks), so lines are
// kept between frames in a LinePool and only their geometry and opacity change. It works in steps:
//   1. measure every card on screen (measureCard)
//   2. siblings: dashed curves to their broader thought (drawSiblingLines)
//   3. where each line meets its card: the middle of the side facing the focus (cardEnds)
//   4. bundles: two or more cards on one side sharing a relationship (findBundles)
//   5. ports: points spread down the focus's left and right sides, one per line or bundle (assignPorts)
//   6. the lines themselves, then the bundles with their merge markers (drawSingleLines, drawBundles)
// Lines leave and arrive square to the side they touch (horizontal at the sides, vertical above and below).
// Such a curve stays inside the box between its two ends, so a line to the right column can't run behind
// another card in it.

const f1 = (n) => n.toFixed(1);
// curves that leave and arrive vertically (above and below the focus) or horizontally (to the sides)
const vcurve = (a, b) => { const k = (b[1] - a[1]) * .5; return `M${f1(a[0])} ${f1(a[1])} C ${f1(a[0])} ${f1(a[1] + k)}, ${f1(b[0])} ${f1(b[1] - k)}, ${f1(b[0])} ${f1(b[1])}`; };
const hcurve = (a, b) => { const k = (b[0] - a[0]) * .5; return `M${f1(a[0])} ${f1(a[1])} C ${f1(a[0] + k)} ${f1(a[1])}, ${f1(b[0] - k)} ${f1(b[1])}, ${f1(b[0])} ${f1(b[1])}`; };
const curveFor = (slot, a, b) => (slot === "up" || slot === "down" ? vcurve(a, b) : hcurve(a, b));

// How a card's line looks: thicker for relationships followed more often, dashed for the Frontier, dotted
// for suggestions, faint for empty roles. Fades with the card as it scrolls out of sight.
function lineLook(m) {
  const el = m.el, w = +(el.dataset.w || 0), gap = el.classList.contains("gap"), sugg = el.classList.contains("sugg");
  if (sugg) return { width: 1.2, dash: "1 5", op: .5 * m.frac * m.op0 };
  return {
    width: gap ? 1.2 : 1.2 + Math.min(4, Math.log2(w + 1)),
    dash: gap || el.dataset.zone === "frontier" ? "6 5" : "",
    op: (gap ? .45 : Math.min(1, .45 + w / 10)) * m.frac * m.op0,
  };
}

// SVG lines and markers kept from frame to frame, keyed by the card they belong to. Rebuilding them every
// frame made them flicker while a region scrolled. Lines go in svg.links (under the cards); invisible wide
// hit paths and merge markers go in svg.hits (over the cards) so they can be hovered and clicked.
class LinePool {
  constructor(svg, hits, interactive) { this.svg = svg; this.hits = hits; this.interactive = interactive; this.keep = new Set(); }
  get(key, tag, host = this.svg) {
    this.keep.add(key);
    let el = host.querySelector(`[data-k="${CSS.escape(key)}"]`);
    if (!el || el.tagName.toLowerCase() !== tag) {
      el?.remove();
      el = document.createElementNS("http://www.w3.org/2000/svg", tag);
      el.setAttribute("data-k", key);
      if (tag === "path") { el.setAttribute("fill", "none"); el.setAttribute("stroke-linecap", "round"); }
      host.appendChild(el);
    }
    return el;
  }
  // a visible line; inst (if any) is the relationship it belongs to, for hover highlighting and selection
  line(key, d, inst, colour, width, dash, op) {
    const el = this.get(key, "path");
    el.setAttribute("d", d);
    el.setAttribute("stroke", colour);
    el.setAttribute("stroke-width", width.toFixed(2));
    if (dash) el.setAttribute("stroke-dasharray", dash); else el.removeAttribute("stroke-dasharray");
    el.setAttribute("stroke-opacity", op.toFixed(3));
    if (inst) { el.dataset.bi = inst; el.classList.toggle("sel", inst === S.inspect); }
    return el;
  }
  // the invisible, wider path over a line that catches hover and clicks
  hit(key, d, inst) {
    if (!this.interactive) return;
    const h = this.get("h:" + key, "path", this.hits);
    h.setAttribute("d", d);
    h.setAttribute("class", "rel-hit");
    h.dataset.inspect = h.dataset.bi = inst;
  }
  // remove whatever wasn't drawn this frame
  sweep() { for (const host of [this.svg, this.hits]) if (host) for (const el of [...host.children]) if (!this.keep.has(el.dataset.k)) el.remove(); }
}

function drawLinks(v) {
  const stage = v && $(".neighbourhood-stage", v);
  if (!stage) return;
  const centerEl = $(".fly .center.flyer", stage) || $(".layer .center", stage);
  if (!centerEl) return;
  const c = stageRect(stage, centerEl);
  // cards on the map: those in the regions, plus the copies flying or fading in the transition layer
  const els = [...$$(".layer [data-key]:not(.center)", stage).filter((el) => !el.dataset.hidden), ...$$(".fly [data-key]:not(.center)", stage)];
  // Lines can be hovered and clicked to inspect their relationship, except when the focus is itself one.
  const hits = $("svg.hits", stage);
  const ctx = { stage, c, cx: c.x + c.w / 2, cy: c.y + c.h / 2, els, pool: new LinePool($("svg.links", stage), hits, hits && !isInst(S.active)) };
  const cards = [];
  for (const el of els) {
    if (el.classList.contains("sibling")) continue;
    const m = measureCard(ctx, el);
    if (m) cards.push(m);
  }
  drawSiblingLines(ctx);
  cardEnds(ctx, cards);
  const bundles = findBundles(ctx, cards);
  const ports = assignPorts(ctx, cards, bundles);
  drawSingleLines(ctx, cards, ports);
  drawBundles(ctx, bundles, ports);
  ctx.pool.sweep();
}

// Where a card is and how visible: null if it can't be seen. frac is how much of it shows in its scrolling
// region; op0 its current opacity (cards fade in and out during transitions).
function measureCard(ctx, el) {
  const { stage, c } = ctx;
  const vr = visibleRect(stage, el), op0 = parseFloat(getComputedStyle(el).opacity) || 0;
  const frac = el.closest(".mregion") ? Math.min(1, vr.frac * 1.6) : 1;
  if (!vr.vis || frac <= 0 || op0 <= 0.01) return null;
  const r = vr.r;
  const slot = el.dataset.slot || (r.y + r.h <= c.y ? "up" : r.y >= c.y + c.h ? "down" : r.x >= c.x + c.w ? "right" : "left");
  return { el, vr, v: vr.vis, op0, frac, slot, fading: el.classList.contains("fading") };
}

// Siblings: dashed curves from a sibling's right side to the middle of its broader thought's bottom edge,
// one for every way it is a sibling (data-ways lists "parent|relationship|colour" for each). A sibling's
// several lines leave a little apart, so two ways to the same broader thought both stay visible.
function drawSiblingLines(ctx) {
  const { stage, c, els, pool } = ctx;
  const find = (tid) => els.find((e) => e.dataset.tid === tid && !e.classList.contains("fading"));
  for (const el of els) {
    if (!el.classList.contains("sibling")) continue;
    const m = measureCard(ctx, el);
    if (!m) continue;
    const ways = (el.dataset.ways || "").split(" ").filter(Boolean);
    ways.forEach((w, i) => {
      const [par, , col] = w.split("|"), p = find(par);
      const pv = p && visibleRect(stage, p);
      if (!pv?.vis) return;
      const px = Math.min(Math.max(pv.r.x + pv.r.w / 2, pv.vis.x), pv.vis.x + pv.vis.w), py = pv.vis.y + pv.vis.h;
      const sx = m.v.x + m.v.w, sy = m.v.y + m.v.h / 2 + (i - (ways.length - 1) / 2) * 8;
      // the curve's last stretch rises into the gap above the focus, not through the focused card
      const lift = Math.max(16, Math.min(80, (c.y - py) * .5));
      const d = `M${f1(sx)} ${f1(sy)} C ${f1(sx + 70)} ${f1(sy)}, ${f1(px)} ${f1(py + lift)}, ${f1(px)} ${f1(py)}`;
      pool.line((m.fading ? "x:" : "") + el.dataset.key + "~" + i, d, null, col || el.dataset.color || "#9C988C", 1.2, "3 5", .34 * m.frac * m.op0 * Math.min(1, pv.frac * 1.6));
    });
  }
}

// Each line meets its card at the middle of the side facing the focus. Cards stacked in one column above
// or below would get lines lying exactly on top of each other, so their ends spread apart on the cards;
// the nearest card's end moves toward the focus's middle, farther ones outward.
function cardEnds(ctx, cards) {
  const { cx, cy } = ctx;
  for (const m of cards) {
    m.end = m.slot === "up" ? [m.v.x + m.v.w / 2, m.v.y + m.v.h] : m.slot === "down" ? [m.v.x + m.v.w / 2, m.v.y]
      : m.slot === "right" ? [m.v.x, m.v.y + m.v.h / 2] : [m.v.x + m.v.w, m.v.y + m.v.h / 2];
  }
  for (const slot of ["up", "down"]) {
    const cols = new Map();
    for (const m of cards) if (m.slot === slot && !m.fading) {
      const k = Math.round(m.end[0] / 12);
      if (!cols.has(k)) cols.set(k, []);
      cols.get(k).push(m);
    }
    for (const list of cols.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => Math.abs(a.end[1] - cy) - Math.abs(b.end[1] - cy));
      const away = list[0].end[0] < cx - 1 ? -1 : 1, n = list.length, step = Math.min(44, (list[0].v.w - 24) / (n - 1));
      list.forEach((m, i) => (m.end = [m.end[0] + away * (i - (n - 1) / 2) * step, m.end[1]]));
    }
  }
}

// Bundles: two or more cards on the same side that share a relationship (data-bi). Their lines leave the
// focus as one trunk to a merge point halfway across the gap, then branch to each card. Marks each bundled
// card with m.bundled. Returns [{ inst, slot, mem: the cards, j: the merge point }].
function findBundles(ctx, cards) {
  const { c, pool } = ctx;
  if (!pool.interactive) return [];
  // group every card on the map, seen or scrolled out of sight, so a bundle keeps its marker while some of
  // its cards are scrolled away
  const key = (el) => `${el.dataset.bi}|${el.dataset.slot || ""}`;
  const size = new Map();
  for (const el of ctx.els) {
    if (!el.dataset.bi || el.classList.contains("fading") || el.classList.contains("sibling")) continue;
    size.set(key(el), (size.get(key(el)) || 0) + 1);
  }
  const groups = new Map();
  for (const m of cards) {
    if (m.fading || !m.el.dataset.bi || size.get(key(m.el)) < 2) continue;
    if (!groups.has(key(m.el))) groups.set(key(m.el), []);
    groups.get(key(m.el)).push(m);
  }
  const bundles = [];
  for (const [k, mem] of groups) {
    mem.forEach((m) => (m.bundled = true));
    const slot = mem[0].slot, horiz = slot === "left" || slot === "right";
    const mean = (i) => mem.reduce((a, m) => a + m.end[i], 0) / mem.length;
    let j;
    if (horiz) {
      const xe = slot === "right" ? c.x + c.w : c.x;
      const col = slot === "right" ? Math.min(...mem.map((m) => m.end[0])) : Math.max(...mem.map((m) => m.end[0]));
      j = [xe + (col - xe) * .5, mean(1)];
    } else {
      const ye = slot === "down" ? c.y + c.h : c.y;
      const row = slot === "down" ? Math.min(...mem.map((m) => m.end[1])) : Math.max(...mem.map((m) => m.end[1]));
      j = [mean(0), ye + (row - ye) * .5];
    }
    bundles.push({ inst: k.split("|")[0], slot, mem, j });
  }
  return bundles;
}

// Where each line leaves the focus. Above and below: the middle of the top or bottom edge. Left and right:
// points spread down the side, one per line or bundle, ordered by where each lands so lines don't cross.
// Returns a Map from card or bundle to its starting point.
function assignPorts(ctx, cards, bundles) {
  const { c, cx } = ctx, ports = new Map();
  for (const m of cards) if (!m.bundled && (m.slot === "up" || m.slot === "down")) ports.set(m, [cx, m.slot === "up" ? c.y : c.y + c.h]);
  for (const b of bundles) if (b.slot === "up" || b.slot === "down") ports.set(b, [cx, b.slot === "up" ? c.y : c.y + c.h]);
  for (const slot of ["left", "right"]) {
    const users = [...cards.filter((m) => m.slot === slot && !m.bundled).map((m) => ({ key: m, land: m.end[1] })),
      ...bundles.filter((b) => b.slot === slot).map((b) => ({ key: b, land: b.j[1] }))].sort((a, b) => a.land - b.land);
    const lo = c.y + Math.min(18, c.h / 4), hi = c.y + c.h - Math.min(18, c.h / 4), x = slot === "right" ? c.x + c.w : c.x;
    users.forEach((u, i) => ports.set(u.key, [x, users.length === 1 ? ctx.cy : lo + ((hi - lo) * i) / (users.length - 1)]));
  }
  return ports;
}

function drawSingleLines(ctx, cards, ports) {
  const { pool } = ctx;
  for (const m of cards) {
    if (m.bundled) continue;
    const d = curveFor(m.slot, ports.get(m), m.end);
    const key = (m.fading ? "x:" : "") + m.el.dataset.key;
    const look = lineLook(m), sugg = m.el.classList.contains("sugg"), inst = sugg ? null : m.el.dataset.bi;
    pool.line(key, d, inst, m.el.dataset.color || "#9C988C", look.width, look.dash, look.op);
    if (inst && !m.fading) pool.hit(key, d, inst);
  }
}

// A bundle: the trunk in the focus's own role colour, a branch per card, and the merge marker (in svg.hits,
// so it can be clicked). The tie lies across the bundle; the tilde stays upright.
function drawBundles(ctx, bundles, ports) {
  const { pool } = ctx;
  for (const b of bundles) {
    const { inst, slot, mem, j } = b;
    const dTrunk = curveFor(slot, ports.get(b), j);
    const mine = participations(S.active).find((p) => p.inst.id === inst);
    const best = mem.reduce((a, m) => Math.max(a, m.frac * m.op0), 0), look0 = lineLook({ el: mem[0].el, frac: 1, op0: 1 });
    pool.line("b:" + inst + slot, dTrunk, inst, mine ? mine.role.color : "#6B6A62", look0.width + .6, "", Math.min(1, look0.op + .1) * best);
    pool.hit("b:" + inst + slot, dTrunk, inst);
    for (const m of mem) {
      const d = curveFor(slot, j, m.end), look = lineLook(m);
      pool.line(m.el.dataset.key, d, inst, m.el.dataset.color || "#9C988C", look.width, look.dash, look.op);
      pool.hit(m.el.dataset.key, d, inst);
    }
    const mk = pool.get("m:" + inst + slot, "g", pool.hits);
    if (mk.dataset.style !== S.marker) { mk.innerHTML = markerSVG(S.marker); mk.dataset.style = S.marker; }
    mk.setAttribute("class", `rel-mark ${inst === S.inspect ? "sel" : ""}`);
    mk.dataset.inspect = mk.dataset.bi = inst;
    const across = slot === "up" || slot === "down" ? 90 : 0;
    mk.setAttribute("transform", `translate(${f1(j[0])} ${f1(j[1])})${S.marker === "tie" && across ? ` rotate(${across})` : ""}`);
    mk.style.opacity = best.toFixed(3);
  }
}
