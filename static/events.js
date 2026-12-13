// Page-wide event handling: clicks (two tables of actions), the media file picker, the pop-up, search
// and Escape.

// CLICKS. Interactive elements say what they do with a data-* attribute; CLICKS says what each attribute
// does. One listener finds the nearest element carrying any of them and runs its handler. When an element
// carries several, the first in this list wins. Handlers get the element and the event; errors become toasts.
// The data-act buttons (toolbar, reading pane) are a second table, ACTS, keyed by the action's name.

// The Unlink buttons ask for a second click within three seconds before acting.
async function unlinkClick(el) {
  if (cantEdit()) return;
  if (!el.classList.contains("confirm")) {
    el.classList.add("confirm");
    el.textContent = el.dataset.label === "×" ? "Unlink?" : "Click again to unlink";
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.classList.remove("confirm"); el.textContent = el.dataset.label; }, 3000);
    return;
  }
  const inst = el.dataset.unlink;
  const r = await api("POST", `/api/instances/${inst}/unlink`, { role: el.dataset.role, index: +el.dataset.idx, thought: el.dataset.thought });
  $("#pop").hidden = true;
  if (r.deleted) {
    S.history = S.history.filter((x) => x !== inst);
    if (S.active === inst) S.active = S.history[S.history.length - 1] || el.dataset.thought;
  }
  await load();
  toast(r.deleted ? "Unlinked. Nothing else was left in that relationship, so it was removed." : `Unlinked “${title(el.dataset.thought)}”`);
}

// A note's folded-in ("stretch") passage opens and closes in place.
function toggleStretch(el) {
  const box = $(`.stretch-body[data-for="${el.dataset.stretch}"]`, el.parentElement);
  const open = box.hidden;
  box.hidden = !open;
  el.setAttribute("aria-expanded", open);
  el.textContent = `${open ? "▾" : "▸"} ${title(el.dataset.stretch)}`;
  if (open) box.innerHTML = `<span class="k">Folded in from <a href="#" data-go="${el.dataset.stretch}">${esc(title(el.dataset.stretch))}</a></span>${esc(T(el.dataset.stretch).body || "(empty)")}`;
}

const CLICKS = [
  // focus a thought or relationship; data-via names the relationship followed, to count its use
  ["go", (el, e) => {
    if (el.closest(".textbody .seg")) return;   // anchored passages in a note open their own menu instead
    e.preventDefault();
    $("#pop").hidden = true;
    if ($("#modal").contains(el)) closeModal();
    return go(el.dataset.go, el.dataset.via);
  }],
  ["view", (el) => { S.view = el.dataset.view; return render(); }],
  ["inspect", (el) => (S.islands?.panned ? null : inspect(el.dataset.inspect))],
  ["uninspect", () => { S.inspect = null; markSel(); return renderReader(); }],
  ["mark", (el) => setMark(el.dataset.mark)],
  ["card-size", (el) => setTileScale(+el.dataset.cardSize)],
  ["byframe", (el) => { S.byFrame = el.dataset.byframe; return renderView(); }],
  ["unlink", unlinkClick],
  ["islands", (el) => islControl(el.dataset.islands)],
  // "Maybe related": link the suggestion, or dismiss it for good
  ["rlink", (el) => {
    if (cantEdit()) return;
    $("#pop").hidden = true;
    const r = relatedFor(S.active, 100).find((x) => x.tid === el.dataset.rlink);
    return linkDialog(null, null, S.active, { other: T(el.dataset.rlink).title, ...(r?.hint || { frame: "jump" }) });
  }],
  ["rdismiss", async (el) => {
    if (cantEdit()) return;
    const other = el.dataset.rdismiss;
    await api("POST", "/api/related/dismiss", { a: S.active, b: other });
    (D().dismissed = D().dismissed || []).push(pairKey(S.active, other));
    render();
    toast(`Won't suggest “${title(other)}” here again`);
  }],
  ["close", () => closeModal()],
  // an empty role: choose a thought to fill it
  ["fill", (el) => { $("#pop").hidden = true; return cantEdit() ? null : fillDialog(el.dataset.fill, el.dataset.role); }],
  // a frame suggestion found in a note's wording: accept or dismiss (data-do)
  ["sug", async (el) => {
    $("#pop").hidden = true;
    const r = await api("POST", `/api/suggestions/${el.dataset.sug}/${el.dataset.do}`);
    await load();
    if (r.instance) { toast("Frame added. Fill its empty roles from the Gaps view or here."); go(r.instance); }
  }],
  ["stretch", toggleStretch],
  // a [[link]] to a thought that doesn't exist yet: create it
  ["create", async (el) => {
    if (cantEdit()) return;
    const t = await api("POST", "/api/thoughts", { kind: "note", title: el.dataset.create, body: "" });
    await load();
    go(t.id);
  }],
  ["act", (el) => ACTS[el.dataset.act]?.(el, T(S.active))],
];
const camel = (attr) => attr.replace(/-(\w)/g, (_, ch) => ch.toUpperCase());
const CLICK_SELECTOR = CLICKS.map(([attr]) => `[data-${attr}]`).join(",");

const editable = (then) => () => (locked() ? toast("Infolink is locked, so nothing can be added") : readonly() ? toast("Return to now to edit") : then());
// The data-act buttons. t is the focused thought, where the action applies to it.
const ACTS = {
  // toolbar
  note: editable(() => noteDialog()),
  web: editable(() => webDialog()),
  media: editable(() => $("#file").click()),
  frames: () => framesDialog(),
  theme: (el) => togglePop(el, () => themePicker(el)),
  guide: () => window.open("/guide", "_blank", "noopener"),
  workspaces: (el) => togglePop(el, () => workspacesPop(el)),
  export: () => modal(`<h2>Export</h2><p class="sub">Exports are plain HTML in the exports folder, readable without Infolink.</p><div class="form">
      <button class="btn dark" data-act="export-site" style="align-self:flex-start">Export the whole web as a static site</button>
      <div class="actions-row"><button class="btn" data-close>Close</button></div></div>`),
  "export-site": async () => { const r = await api("POST", "/api/export/site"); window.open(r.path, "_blank"); closeModal(); },
  // the time scrubber
  now: () => { S.asof = null; return load(); },
  // the reading pane
  edit: (el, t) => editNote(t),
  cancel: () => render(),
  save: async (el, t) => { await api("PUT", `/api/thoughts/${t.id}`, { title: $("#et").value, body: $("#eb").value }); await load(); toast("Saved"); },
  rename: (el, t) => modal(`<h2>Rename</h2><form class="form" id="rf"><label>Title<input name="title" value="${esc(t.title)}" required></label><label>Caption<textarea name="body">${esc(t.body || "")}</textarea></label>
      <div class="actions-row"><button type="button" class="btn" data-close>Cancel</button><button class="btn dark">Save</button></div></form>`, (c) => {
    $("#rf", c).onsubmit = async (ev) => {
      ev.preventDefault();
      await api("PUT", `/api/thoughts/${t.id}`, t.kind === "web" ? { title: ev.target.title.value } : { title: ev.target.title.value, body: ev.target.body.value });
      closeModal();
      await load();
    };
  }),
  link: () => linkDialog(null),
  transclude: async (el, t) => {
    const sel = window.getSelection().toString().trim();
    await navigator.clipboard.writeText(`{{transclude:${t.id}${sel ? "|" + sel : ""}}}`).catch(() => {});
    toast(sel ? "Copied a transclusion of your selection" : "Copied a transclusion of this whole note");
  },
  naturalize: async (el, t) => { await api("POST", `/api/naturalize/${t.id}`); await load(); toast("Moved to the Vault"); },
  versions: (el, t) => versionsDialog(t.id),
  delete: async (el, t) => {
    if (!confirm(`Delete “${t.title}”?`)) return;
    await api("DELETE", `/api/thoughts/${t.id}`);
    S.history = S.history.filter((x) => x !== t.id);
    S.active = null;
    return load();
  },
  // a relationship: the one shown in the pane (data-inst), or the focused one
  "delete-inst": async (el) => {
    const id = el.dataset.inst || S.active;
    await api("DELETE", `/api/instances/${id}`);
    S.history = S.history.filter((x) => x !== id);
    if (S.inspect === id) S.inspect = null;
    if (S.active === id) S.active = S.history[S.history.length - 1] || null;
    return load();
  },
  // web pages: check the page is still there and unchanged; ask the Wayback Machine to keep a copy
  check: async (el, t) => {
    el.disabled = true;
    el.textContent = "Checking…";
    const r = await api("POST", `/api/health/${t.id}`);
    await load();
    toast({ live: "The page is live and unchanged", drifted: "The page has changed since you captured it", gone: "The page can't be reached; the archived copy is linked" }[r.status] || "Checked");
  },
  archive: async (el, t) => {
    await api("POST", `/api/archive/${t.id}`);
    await load();
    toast("Asked the Wayback Machine to save a copy. This can take a minute.");
    setTimeout(() => load().catch(() => {}), 45000);
  },
};

document.addEventListener("click", async (e) => {
  // the + on a card opens the "add a related thought" picker, without also focusing the card
  const addb = e.target.closest("[data-add]");
  if (addb) { e.stopPropagation(); return togglePop(addb, () => addPicker(addb, addb.dataset.add)); }
  const el = e.target.closest(CLICK_SELECTOR);
  if (!el) {
    // a click on nothing in particular closes the pop-up, unless it was inside it or on something that opens one
    if (!e.target.closest("#pop,[data-more],.seg[data-a],[data-lane]")) $("#pop").hidden = true;
    return;
  }
  const [, handler] = CLICKS.find(([attr]) => el.dataset[camel(attr)] !== undefined);
  try { await handler(el, e); } catch (err) { toast(err.message); }
});

// Adding media: the hidden file picker behind "Add media"
$("#file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const kind = f.type.startsWith("image") ? "image" : f.type.startsWith("video") ? "video" : f.type.startsWith("audio") ? "audio" : null;
  if (!kind) return toast("Pick an image, audio or video file");
  toast("Uploading…");
  try {
    const up = await api("POST", "/api/upload", undefined, { body: f, name: f.name });
    const t = await api("POST", "/api/thoughts", { kind, title: f.name.replace(/\.[^.]+$/, ""), media: up.media, body: "" });
    e.target.value = ""; await load(); go(t.id);
  } catch (err) { toast(err.message); }
});


$("#back").onclick = () => back();


$("#pop").addEventListener("click", async (e) => {
  // the + menu's centre closes it: the menu often opens over its own + button, so this is the second click
  if (e.target.closest("[data-popclose]")) { $("#pop").hidden = true; return; }
  const pop = $("#pop");
  const wb = e.target.closest("[data-ws-open],[data-ws-del],[data-ws-new],[data-ws-rename],[data-ws-cancel]");
  if (wb) {
    e.stopPropagation();
    try {
      if (wb.dataset.wsOpen) return await switchWorkspace(wb.dataset.wsOpen);
      if (wb.dataset.wsDel) {
        if (!confirm(`Delete the workspace “${wb.dataset.name}”? Its folder is moved to workspaces/.deleted, so it can be recovered by hand.`)) return;
        await api("DELETE", `/api/workspaces/${encodeURIComponent(wb.dataset.wsDel)}`);
        toast(`Deleted ${wb.dataset.name}`);
        return workspacesPop($("#ws-btn"));
      }
      return workspacesPop($("#ws-btn"), wb.dataset.wsNew !== undefined ? "new" : wb.dataset.wsRename !== undefined ? "rename" : null);
    } catch (err) { return toast(err.message); }
  }
  const d = e.target.closest("[data-spec]");
  if (d) return createRelated(pop.dataset.src, JSON.parse(d.dataset.spec));
  const o = e.target.closest("[data-addother]");
  if (o) { const name = $("#addtitle", pop).value.trim(); pop.hidden = true; return linkDialog(null, null, pop.dataset.src, name); }
  const th = e.target.closest("[data-theme]");
  if (th) { $$(".theme-opt", pop).forEach((b) => b.setAttribute("aria-current", b === th)); return applyTheme(th.dataset.theme); }
  const fr = e.target.closest("[data-fillrole]");
  if (fr) { pop.hidden = true; return fillDialog(fr.dataset.inst, fr.dataset.fillrole); }
});
$("#pop").addEventListener("submit", async (e) => {
  const f = e.target.closest("[data-ws-form]");
  if (!f) return;
  e.preventDefault();
  const name = $("#wsname", f).value.trim();
  if (!name) return;
  try {
    if (f.dataset.wsForm === "new") {
      const w = await api("POST", "/api/workspaces", { name });
      $("#pop").hidden = true;
      resetForWorkspace();
      S.ws = w.id;
      await load();
      toast(`Created and opened ${w.name}`);
    } else {
      await api("PUT", `/api/workspaces/${encodeURIComponent(S.ws)}`, { name });
      $("#pop").hidden = true;
      await load();
      toast("Renamed");
    }
  } catch (err) { toast(err.message); }
});
$("#pop").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "addtitle") { e.preventDefault(); const b = $(".add-opt", $("#pop")); b && b.focus(); }
});


document.addEventListener("click", (e) => { if (!e.target.closest(".search")) results.hidden = true; });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (S.connecting && $("#modal").hidden) islConnCancel($(".isl-svg")); closeModal(); $("#pop").hidden = true; $("#link-sel").hidden = true; } });
// the map rescales whenever its box changes size: window resizes, the reading pane, banners
new ResizeObserver(() => {
  if (S.view === "islands") { const svg = $(".isl-svg"); if (svg && S.islands?.vb) islSetView(svg, S.islands.vb); return; }
  if (S.view !== "neighbourhood" || !$(".neighbourhood-stage")) return;
  fitStage($("#view"));
  $$(".mregion").forEach(masks);
  drawLinks($("#view"));
}).observe($("#view"));
document.addEventListener("selectionchange", () => { if (window.getSelection().isCollapsed) setTimeout(() => { if (window.getSelection().isCollapsed) $("#link-sel").hidden = true; }, 150); });
