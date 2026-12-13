// Dialogs and pop-ups: linking, filling roles, new notes, capturing pages, frames and versions.

function modal(html, onMount) {
  const m = $("#modal"), c = $(".modal-card", m);
  S.cleanup = null;
  c.innerHTML = html; m.hidden = false;
  onMount && onMount(c);
  const f = c.querySelector("input,select,textarea,button"); f && f.focus();
}
// Close the dialog and run any cleanup it registered.
function closeModal() {
  $("#modal").hidden = true;
  if (S.cleanup) { const f = S.cleanup; S.cleanup = null; f(); }
}

// A small pop-up anchored to an element (menus, the workspace list, lanes).
function showPop(anchorEl, html, cls) {
  const p = $("#pop"), r = anchorEl.getBoundingClientRect();
  p._anchor = anchorEl;
  p.className = "pop" + (cls ? " " + cls : "");
  delete p.dataset.src;
  p.innerHTML = html; p.hidden = false;
  p.style.left = `${Math.min(window.innerWidth - p.offsetWidth - 8, Math.max(8, r.left))}px`;
  p.style.top = `${Math.min(window.innerHeight - p.offsetHeight - 8, r.bottom + 8)}px`;
}

// Drop-down menus open on a click and close again on a second click of the same control, like any
// drop-down. Openers call this with the control and a function that opens the menu.
function togglePop(anchorEl, open) {
  const p = $("#pop");
  if (!p.hidden && p._anchor === anchorEl) { p.hidden = true; return; }
  return open();
}

// Every thought's title, for autocomplete in dialog fields.
function titleOptions() {
  return `<datalist id="titles">${Object.values(D().thoughts).map((t) => `<option value="${esc(t.title)}">`).join("")}</datalist>`;
}

// The thought with this title, made as a new note if there isn't one.
async function resolveThought(name) {
  const hit = findByTitle(name);
  if (hit) return hit.id;
  const t = await api("POST", "/api/thoughts", { kind: "note", title: name.trim(), body: "" });
  return t.id;
}

// Link the focused thought to another: choose the frame and both roles. anchor is the selected passage,
// time range or region (or null); preset fills in fields (from a suggestion or an Islands connection).
function linkDialog(anchor, onDone, fromId, preset) {
  const X = fromId || S.active;
  const pre = typeof preset === "string" ? { other: preset } : (preset || {});
  const frames = Object.values(D().frames);
  const desc = anchor ? { text: `the words “${anchor.quote}”`, region: "the region you drew", time: `${fmtTime(anchor.start)}–${fmtTime(anchor.end)}` }[anchor.type] : null;
  modal(`<h2>Link ${esc(title(X))}</h2><p class="sub">${desc ? `Anchored on ${esc(desc)}. ` : ""}Pick the frame, the role this thought plays, and who fills the other role.</p>
    <form class="form" id="lf">${titleOptions()}
      <label>Frame<select name="frame">${frames.map((f) => `<option value="${f.id}" ${f.id === (pre.frame && D().frames[pre.frame] ? pre.frame : "evidence") ? "selected" : ""}>${esc(f.name)}</option>`).join("")}</select></label>
      <div class="row"><label>This thought is the<select name="mine"></select></label><label>Other thought is the<select name="theirs"></select></label></div>
      <label>Other thought<input name="other" list="titles" placeholder="Type a title; a new note is made if none matches"></label>
      <span class="note" id="lnote"></span><span class="err" id="lerr"></span>
      <div class="actions-row"><button type="button" class="btn" data-close>Cancel</button><button class="btn dark">Create link</button></div></form>`, (c) => {
    const f = $("#lf", c);
    const sync = () => {
      const fr = D().frames[f.frame.value];
      const opts = fr.roles.map((r) => `<option>${esc(r.name)}</option>`).join("");
      f.mine.innerHTML = opts; f.theirs.innerHTML = opts;
      if (pre.other && !f.other.value) f.other.value = pre.other;
      if (fr.roles[1]) f.theirs.value = fr.roles[0].name, f.mine.value = fr.roles[1].name;
      if (pre.frame === f.frame.value) { if (pre.mine) f.mine.value = pre.mine; if (pre.theirs) f.theirs.value = pre.theirs; }
      $("#lnote", c).textContent = fr.roles.length > 2 ? `${fr.name} has ${fr.roles.length} roles. Roles you leave empty show up as gaps to fill later.` : (fr.description || "");
    };
    f.frame.onchange = sync; sync();
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const roles = { [f.mine.value]: [{ thought: X, anchor: anchor || null }] };
        if (f.other.value.trim()) {
          const oid = await resolveThought(f.other.value);
          (roles[f.theirs.value] = roles[f.theirs.value] || []).push({ thought: oid, anchor: null });
        } else if (D().frames[f.frame.value].roles.length <= 2) throw new Error("Name the other thought.");
        await api("POST", "/api/instances", { frame: f.frame.value, roles });
        closeModal(); window.getSelection().removeAllRanges();
        await load();
        if (X !== S.active) go(X);
        toast("Linked");
      } catch (err) { $("#lerr", c).textContent = err.message; }
    };
  });
  S.cleanup = onDone || null;
}

// Fill an empty role of a relationship with a thought.
function fillDialog(instId, role) {
  const inst = D().instances[instId];
  modal(`<h2>Fill “${esc(role)}”</h2><p class="sub">${esc(instTitle(inst))}</p><form class="form" id="ff">${titleOptions()}
    <label>Thought<input name="other" list="titles" required placeholder="Type a title; a new note is made if none matches"></label><span class="err" id="ferr"></span>
    <div class="actions-row"><button type="button" class="btn" data-close>Cancel</button><button class="btn dark">Fill role</button></div></form>`, (c) => {
    $("#ff", c).onsubmit = async (e) => {
      e.preventDefault();
      try { const id = await resolveThought(e.target.other.value); await api("POST", `/api/instances/${instId}/fill`, { role, thought: id }); closeModal(); await load(); toast(`${role} filled`); }
      catch (err) { $("#ferr", c).textContent = err.message; }
    };
  });
}

// A new note, in the Vault.
function noteDialog() {
  modal(`<h2>New note</h2><p class="sub">Write [[Another title]] to fold a thought in inline, and words like “because” or “rejected” to get frame suggestions.</p>
    <form class="form" id="nf"><label>Title<input name="title" required></label><label>Body<textarea name="body"></textarea></label>
    <div class="actions-row"><button type="button" class="btn" data-close>Cancel</button><button class="btn dark">Create</button></div></form>`, (c) => {
    $("#nf", c).onsubmit = async (e) => {
      e.preventDefault();
      const t = await api("POST", "/api/thoughts", { kind: "note", title: e.target.title.value, body: e.target.body.value, zone: "vault" });
      closeModal(); await load(); go(t.id);
    };
  });
}

// Capture a web page by its address.
function webDialog() {
  modal(`<h2>Capture a page</h2><p class="sub">Infolink records the address and title, asks the Internet Archive's Wayback Machine to save a copy, and links to it. It notices later if the live page changes or disappears.</p>
    <form class="form" id="wf"><label>Address<input name="url" type="url" required placeholder="https://"></label><span class="err" id="werr"></span>
    <div class="actions-row"><button type="button" class="btn" data-close>Cancel</button><button class="btn dark">Capture</button></div></form>`, (c) => {
    $("#wf", c).onsubmit = async (e) => {
      e.preventDefault();
      const b = e.target.querySelector(".dark"); b.disabled = true; b.textContent = "Fetching…";
      try { const t = await api("POST", "/api/capture", { url: e.target.url.value }); closeModal(); await load(); go(t.id); }
      catch (err) { $("#werr", c).textContent = `Couldn't capture it: ${err.message}`; b.disabled = false; b.textContent = "Capture"; }
    };
  });
}

// The Frames dialog: edit frames and their roles, or add new ones.
function framesDialog(selected) {
  const fr = Object.values(S.rawFrames);
  const cur = selected ? JSON.parse(JSON.stringify(S.rawFrames[selected] || selected)) : JSON.parse(JSON.stringify(fr[0]));
  S.frameEdit = cur;
  const dirs = ["up", "down", "side"];
  const dirOf = (r) => (r.dir === "up" || r.dir === "down" ? r.dir : "side");
  modal(`<h2>Frames</h2><p class="sub">A frame is a kind of scene. Each role has a position, a colour, and a phrase saying how the relationship reads from that role's side. A two-role frame with one role up and one down forms the vertical axis: broader above, more specific below. Everything else is shown on the right.</p>
    <div class="frames-grid"><div class="frames-list">${fr.map((f) => `<button class="${f.id === cur.id ? "on" : ""}" data-frame="${f.id}">${esc(f.name)}</button>`).join("")}
      <button data-frame="__new">+ New frame</button></div>
    <form class="form" id="frm"><label>Name<input name="name" value="${esc(cur.name)}" required></label>
      <label>Description<input name="description" value="${esc(cur.description || "")}"></label>
      <span class="k">Roles · name, position, colour, core, phrase from this role's side ({Role} fills in)</span>
      <div id="roles" style="display:flex;flex-direction:column;gap:6px">${cur.roles.map((r, i) => `<div class="role-row" data-i="${i}">
        <input data-k="name" value="${esc(r.name)}" aria-label="Role name"><select data-k="dir" aria-label="Position">${dirs.map((d) => `<option ${d === dirOf(r) ? "selected" : ""}>${d}</option>`).join("")}</select>
        <input type="color" data-k="color" value="${esc(r.color)}" aria-label="Colour"><label style="flex-direction:row;align-items:center;gap:4px"><input type="checkbox" data-k="core" ${r.core ? "checked" : ""}>core</label>
        <input data-k="phrase" value="${esc(r.phrase || "")}" aria-label="Phrase"><button type="button" class="x" data-rm="${i}" aria-label="Remove role">×</button></div>`).join("")}</div>
      <button type="button" class="btn" id="addrole" style="align-self:flex-start">+ Add role</button><span class="err" id="frerr"></span>
      <div class="actions-row">${cur.id && !cur.builtin ? `<button type="button" class="btn" id="delframe">Delete frame</button>` : ""}<button type="button" class="btn" data-close>Close</button><button class="btn dark">Save frame</button></div></form></div>`, (c) => {
    const collect = () => {
      $$(".role-row", c).forEach((row) => {
        const r = cur.roles[+row.dataset.i];
        $$("[data-k]", row).forEach((inp) => (r[inp.dataset.k] = inp.type === "checkbox" ? inp.checked : inp.value));
      });
      const f = $("#frm", c); cur.name = f.name.value; cur.description = f.description.value;
    };
    $$("[data-frame]", c).forEach((b) => (b.onclick = () => framesDialog(b.dataset.frame === "__new" ? { id: null, name: "New frame", description: "", roles: [{ name: "Role A", dir: "side", color: "#5E6B4E", core: true, phrase: "relates to {Role B}" }, { name: "Role B", dir: "side", color: "#A07F5B", core: true, phrase: "relates to {Role A}" }] } : b.dataset.frame)));
    $("#addrole", c).onclick = () => { collect(); cur.roles.push({ name: "New role", dir: "side", color: "#7D8A93", core: false, phrase: "" }); framesDialog(cur); };
    $$("[data-rm]", c).forEach((b) => (b.onclick = () => { collect(); cur.roles.splice(+b.dataset.rm, 1); framesDialog(cur); }));
    const del = $("#delframe", c);
    if (del) del.onclick = async () => { await api("DELETE", `/api/frames/${cur.id}`); await load(); framesDialog(); };
    $("#frm", c).onsubmit = async (e) => {
      e.preventDefault(); collect();
      try {
        if (!cur.roles.length) throw new Error("A frame needs at least one role.");
        const saved = cur.id ? await api("PUT", `/api/frames/${cur.id}`, cur) : await api("POST", "/api/frames", cur);
        await load(); framesDialog(saved.id); toast("Frame saved");
      } catch (err) { $("#frerr", c).textContent = err.message; }
    };
  });
}

// A thought's saved versions, newest first.
async function versionsDialog(id) {
  const vs = await api("GET", `/api/history/${id}`);
  modal(`<h2>Versions</h2><p class="sub">${vs.length} saved states of “${esc(title(id))}”. </p>
    ${vs.slice().reverse().map((v) => `<div class="version-item"><div class="grow"><strong>${esc(v.title)}</strong> <span class="k">${fmtDate(v.at)} · ${new Date(v.at).toLocaleTimeString()}</span>
      <div class="r-meta">${esc((v.body || "").slice(0, 180))}${(v.body || "").length > 180 ? "…" : ""}</div></div></div>`).join("")}
    <div class="form"><div class="actions-row"><button class="btn" data-close>Close</button></div></div>`);
}

// Edit a note in place in the reading pane.
function editNote(t) {
  const body = $("#r-body");
  $(".r-title").outerHTML = `<input class="title-edit" id="et" value="${esc(t.title)}" aria-label="Title">`;
  body.innerHTML = `<textarea class="edit" id="eb" aria-label="Body">${esc(t.body)}</textarea>
    <div class="r-tools"><button class="btn dark" data-act="save">Save</button><button class="btn" data-act="cancel">Cancel</button></div>
    <p class="r-meta">[[Title]] folds another thought in inline. {{transclude:ID|exact words}} quotes another note live. Anchors move with their words when you edit.</p>`;
  $("#eb").focus();
}
