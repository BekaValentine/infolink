// The list views: Gaps, Timeline, Outline, Index and By frame.

// The Gaps view: every relationship with an empty core role, to fill in.
function renderGaps(v) {
  const list = Object.values(D().instances).filter((i) => emptyCore(i).length);
  v.innerHTML = `<div class="view-pad"><h2 class="view-title">Gaps · ${list.length}</h2><p class="view-sub">Relationships with a core role nobody has filled yet. Each one is a question your research hasn't answered.</p>
    <div class="gap-list">${list.map((inst) => instCardHTML(inst, true, true)).join("") || `<p class="empty-state">No gaps. Every core role is filled.</p>`}</div></div>`;
}

// The Timeline view: thoughts newest first, grouped by month.
function renderTimeline(v) {
  const list = Object.values(D().thoughts).sort((a, b) => b.created.localeCompare(a.created));
  if (!list.length) { v.innerHTML = `<p class="empty-state">Nothing yet.</p>`; return; }
  let month = "";
  const rows = list.map((t) => {
    const m = new Date(t.created).toLocaleDateString(undefined, { month: "long", year: "numeric" });
    const head = m !== month ? `<li class="tlv-month"><span>${m}</span></li>` : "";
    month = m;
    return `${head}<li class="tlv-item ${t.id === S.active ? "cur" : ""}"><span class="tlv-date">${new Date(t.created).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
      <span class="tlv-dot ${t.zone}"></span>
      <button class="tlv-card ${t.zone}" data-go="${t.id}">${kindBadge(t.kind)}<span><b>${esc(t.title)}</b><small>${t.kind} · ${t.zone}</small></span></button></li>`;
  }).join("");
  v.innerHTML = `<div class="view-pad"><h2 class="view-title">Timeline</h2><p class="view-sub">Every thought in the order you added it, newest at the top.</p><ol class="tlv">${rows}</ol></div>`;
}

const hierPair = (fid) => { const h = hierFrames()[fid]; return h && [h[0].name, h[1].name]; };
// The more specific thoughts directly below a thought, through any hierarchical frame.
function childrenOf(id) {
  const out = [];
  for (const inst of Object.values(D().instances)) {
    const pair = hierPair(inst.frame);
    if (!pair) continue;
    if ((inst.roles[pair[0]] || []).some((f) => f.thought === id))
      (inst.roles[pair[1]] || []).forEach((f) => T(f.thought) && out.push({ id: f.thought, rel: frameOf(inst).name, via: inst.id }));
  }
  return out;
}
// A broader thought directly above this one, if any.
function parentOf(id) {
  for (const inst of Object.values(D().instances)) {
    const pair = hierPair(inst.frame);
    if (pair && (inst.roles[pair[1]] || []).some((f) => f.thought === id)) {
      const p = (inst.roles[pair[0]] || []).find((f) => T(f.thought));
      if (p) return { id: p.thought, via: inst.id };
    }
  }
  return null;
}
// The Outline view: everything below the focused thought, as an indented tree.
function renderOutline(v) {
  if (isInst(S.active)) { v.innerHTML = `<p class="empty-state">Outline works from a thought. Open a thought to see its outline.</p>`; return; }
  const chain = [];
  let p = parentOf(S.active), guard = 0;
  while (p && guard++ < 6 && !chain.some((c) => c.id === p.id)) { chain.unshift(p); p = parentOf(p.id); }
  const seen = new Set();
  const tree = (id, depth) => {
    if (depth > 3 || seen.has(id)) return "";
    seen.add(id);
    const kids = childrenOf(id);
    return kids.length ? `<ul>${kids.map((k) => `<li><button data-go="${k.id}" data-via="${k.via}">${kindBadge(T(k.id).kind, true)}${esc(T(k.id).title)}</button><span class="rel">${esc(k.rel)}</span>${tree(k.id, depth + 1)}</li>`).join("")}</ul>` : "";
  };
  const t = T(S.active);
  v.innerHTML = `<div class="view-pad outline"><h2 class="view-title">Outline</h2><p class="view-sub">Broader thoughts above, then everything below this one, from every frame whose roles point up and down.</p>
    <ul>${chain.map((c) => `<li><button data-go="${c.id}">${esc(T(c.id).title)}</button></li>`).join("")}
    <li><button class="cur" data-go="${t.id}">${kindBadge(t.kind, true)}${esc(t.title)}</button>${tree(t.id, 0) || `<p class="view-sub" style="margin:8px 0 0 22px">Nothing below this thought yet.</p>`}</li></ul></div>`;
}

// ------------------------------------------------------------- index view
// Every thought in one list, to filter and sort. The way in when you don't know where to start.
const IDX_SORTS = [["title", "Sort by title"], ["added", "Newest first"], ["connections", "Most connected first"], ["kind", "Sort by kind"]];
const relCount = (id) => new Set(participations(id).map((p) => p.inst.id)).size;

// The Index's thoughts after its filters (search text, kind, zone, frame, loose only), sorted.
function indexRows() {
  const f = S.index, q = f.q.trim().toLowerCase();
  const rows = Object.values(D().thoughts).map((t) => ({ t, n: relCount(t.id), ps: participations(t.id) }))
    .filter(({ t, n, ps }) => (!q || t.title.toLowerCase().includes(q) || (t.body || "").toLowerCase().includes(q))
      && (!f.kind || t.kind === f.kind) && (!f.zone || t.zone === f.zone)
      && (!f.frame || ps.some((p) => p.inst.frame === f.frame)) && (!f.loose || n === 0));
  const byTitle = (a, b) => a.t.title.localeCompare(b.t.title);
  const sorts = {
    title: byTitle,
    added: (a, b) => b.t.created.localeCompare(a.t.created),
    connections: (a, b) => b.n - a.n || byTitle(a, b),
    kind: (a, b) => a.t.kind.localeCompare(b.t.kind) || byTitle(a, b),
  };
  return rows.sort(sorts[f.sort] || byTitle);
}

// The Index's list of thoughts.
function indexListHTML() {
  const rows = indexRows(), total = Object.keys(D().thoughts).length;
  const items = rows.map(({ t, n, ps }) => {
    const frames = [...new Map(ps.map((p) => [p.inst.frame, p.frame.name])).values()].sort();
    const health = t.kind === "web" && D().health[t.id]?.status;
    return `<li><button class="idx-row ${t.id === S.active ? "cur" : ""}" data-go="${t.id}">
      ${kindBadge(t.kind)}
      <span class="idx-title"><b>${esc(t.title)}</b><small>${t.kind} · ${t.zone}${health ? ` · ${esc(health)}` : ""}</small></span>
      <span class="idx-frames">${frames.map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</span>
      <span class="idx-n ${n ? "" : "none"}">${n ? `${n} relationship${n === 1 ? "" : "s"}` : "Unconnected"}</span>
      <span class="idx-date">${fmtDate(t.created)}</span></button></li>`;
  }).join("");
  return `<p class="idx-count">${rows.length === total ? `${total} thoughts` : `${rows.length} of ${total} thoughts`}</p>
    ${rows.length ? `<ul class="idx-list">${items}</ul>` : `<p class="empty-state">No thoughts match these filters.</p>`}`;
}

// The Index view: every thought in a filterable, sortable list.
function renderIndex(v) {
  S.index = S.index || { q: "", kind: "", zone: "", frame: "", loose: false, sort: "title" };
  const f = S.index;
  const sel = (name, opts, label) => `<select data-idx="${name}" aria-label="${label}">${opts.map(([val, lab]) => `<option value="${esc(val)}" ${f[name] === val ? "selected" : ""}>${esc(lab)}</option>`).join("")}</select>`;
  const kinds = [["", "All kinds"], ["note", "Notes"], ["image", "Images"], ["audio", "Audio"], ["video", "Video"], ["web", "Web pages"]];
  const zones = [["", "All zones"], ["vault", "Vault"], ["frontier", "Frontier"]];
  const frames = [["", "Any frame"], ...Object.values(D().frames).sort((a, b) => a.name.localeCompare(b.name)).map((fr) => [fr.id, fr.name])];
  const keep = $(".view-pad.idx", v)?.scrollTop;
  v.innerHTML = `<div class="view-pad idx"><h2 class="view-title">Index</h2>
    <p class="view-sub">Every thought in your Infolink, including the ones not connected to anything yet. Filter and sort to find what you have.</p>
    <div class="idx-bar"><input type="search" data-idx="q" placeholder="Filter by words in the title or text" value="${esc(f.q)}" aria-label="Filter">
      ${sel("kind", kinds, "Kind")}${sel("zone", zones, "Zone")}${sel("frame", frames, "Frame")}
      <label class="idx-check"><input type="checkbox" data-idx="loose" ${f.loose ? "checked" : ""}>Unconnected only</label>
      ${sel("sort", IDX_SORTS, "Sort")}</div>
    <div id="idx-out">${indexListHTML()}</div></div>`;
  if (keep) $(".view-pad.idx", v).scrollTop = keep;
}
document.addEventListener("input", (e) => {
  const k = e.target.dataset?.idx;
  if (!k || !S.index) return;
  S.index[k] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
  $("#idx-out").innerHTML = indexListHTML();
});

// ---------------------------------------------------------- browse by frame
// Start from a kind of relationship instead of a thought: every instance of it, and who fills each role.
// showFrame adds the frame's name beside the title: Gaps mixes frames, By frame shows one at a time.
function instCardHTML(inst, alphabetical, showFrame) {
  const fr = frameOf(inst);
  const roles = alphabetical ? [...fr.roles].sort((a, b) => a.name.localeCompare(b.name)) : fr.roles;
  return `<div class="gap-card"><div class="gap-head"><button class="btn" data-go="${inst.id}" title="${esc(instTitle(inst))}"><strong>${esc(instTitle(inst))}</strong></button>${showFrame ? `<span class="k">${esc(fr.name)}</span>` : ""}</div>
    <div class="gap-roles">${roles.map((r) => {
      const fs = (inst.roles[r.name] || []).filter((f) => T(f.thought));
      const dot = `<span class="rd" style="background:${fs.length ? r.color : "transparent"};${fs.length ? "" : `border:1.5px dashed ${r.color}`}"></span>`;
      if (fs.length) return `<div class="slot">${dot}<span class="role">${esc(r.name)}</span><span class="who">${fs.map((f) => `<button class="link-btn" data-go="${f.thought}">${esc(T(f.thought).title)}</button>`).join(", ")}</span></div>`;
      return `<div class="slot ${r.core ? "empty" : "optional"}">${dot}<span class="role">${esc(r.name)}</span><span class="who">${r.core ? "Empty core role" : "Optional, empty"}</span>${readonly() ? "" : `<button class="fill" data-fill="${inst.id}" data-role="${esc(r.name)}">Fill</button>`}</div>`;
    }).join("")}</div></div>`;
}

// The By frame view: pick a frame, see all its relationships.
function renderByFrame(v) {
  const frames = Object.values(D().frames).sort((a, b) => a.name.localeCompare(b.name));
  const insts = Object.values(D().instances);
  const count = (fid) => insts.filter((i) => i.frame === fid).length;
  if (!S.byFrame || !D().frames[S.byFrame]) S.byFrame = (frames.find((f) => count(f.id)) || frames[0])?.id;
  const fr = D().frames[S.byFrame];
  const list = insts.filter((i) => i.frame === S.byFrame).sort((a, b) => instTitle(a).localeCompare(instTitle(b)));
  const keep = $(".view-pad.bfp", v)?.scrollTop;
  v.innerHTML = `<div class="view-pad bfp"><h2 class="view-title">By frame</h2>
    <p class="view-sub">Start from a kind of relationship and see every instance of it, with who fills each role.</p>
    <div class="bf"><nav class="bf-frames" aria-label="Frames">${frames.map((f) => `<button data-byframe="${f.id}" class="${f.id === S.byFrame ? "on" : ""}" aria-pressed="${f.id === S.byFrame}"><span>${esc(f.name)}</span><span class="n">${count(f.id)}</span></button>`).join("")}</nav>
    <div class="bf-main">${fr ? `<div class="bf-head"><h3>${esc(fr.name)}</h3>${fr.description ? `<p class="view-sub">${esc(fr.description)}</p>` : ""}
      <div class="bf-roles">${fr.roles.map((r) => `<span class="chip"><i style="background:${r.color}"></i>${esc(r.name)}${r.core ? "" : " · optional"}</span>`).join("")}</div></div>
      ${list.length ? `<div class="gap-list">${list.map((i) => instCardHTML(i, false)).join("")}</div>`
        : `<p class="empty-state">No ${esc(fr.name)} relationships yet. Use Link in the reading pane, or + on a thought, to make one.</p>`}` : ""}</div></div></div>`;
  if (keep) $(".view-pad.bfp", v).scrollTop = keep;
}
