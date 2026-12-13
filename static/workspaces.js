// Workspaces: the header button and its menu. Each workspace has its own thoughts, relationships,
// frames and media; this tab shows one (S.ws) and sends it with every request, so tabs can differ.

// Each workspace has its own thoughts, relationships, frames and media. This tab shows one at a time and tells the
// server which with every request, so other tabs can show other workspaces.
const mediaURL = (name) => `/media/${encodeURIComponent(name)}?ws=${encodeURIComponent(S.ws || "")}`;
// Show the workspace's name on the header button and in the window title.
function renderWorkspace() {
  const w = D()?.workspace;
  if (!w) return;
  $("#ws-btn .ws-name").textContent = w.name;
  document.title = `${w.name} · Infolink`;
}
// forget everything about the workspace we were in: focus, history, caches, scroll and zoom
function resetForWorkspace() {
  Object.assign(S, { active: null, inspect: null, history: [], asof: null, range: null, atlasCache: null, islandsCache: null, similarityCache: null,
    islandsRelaid: false, islands: null, neighbourhoodFocus: null, index: null, byFrame: null, connecting: null, lastIslandClick: null });
  history.replaceState(null, "", location.pathname);
  $("#view").innerHTML = "";
}
// Open another workspace in this tab, forgetting everything about the one we were in.
async function switchWorkspace(wid) {
  $("#pop").hidden = true;
  if (wid === S.ws) return;
  await api("POST", `/api/workspaces/${encodeURIComponent(wid)}/open`);
  resetForWorkspace();
  S.ws = wid;
  await load();
  toast(`Opened ${D().workspace.name}`);
}
// The workspace menu: the list (click to switch, × to delete), and New or Rename (mode shows that form).
async function workspacesPop(anchor, mode) {
  const r = await api("GET", "/api/workspaces");
  const cur = S.ws;
  const rows = r.workspaces.map((w) => `<div class="ws-row ${w.id === cur ? "cur" : ""}">
      <button class="ws-open" data-ws-open="${esc(w.id)}" ${w.id === cur ? 'aria-current="true"' : ""}><b>${esc(w.name)}</b><small>${w.thoughts} thought${w.thoughts === 1 ? "" : "s"}${w.id === cur ? " · open" : ""}</small></button>
      ${w.id === cur || r.workspaces.length < 2 ? "" : `<button class="ws-del" data-ws-del="${esc(w.id)}" data-name="${esc(w.name)}" title="Delete ${esc(w.name)}" aria-label="Delete ${esc(w.name)}">×</button>`}</div>`).join("");
  const curName = r.workspaces.find((w) => w.id === cur)?.name || "";
  const form = mode === "new" ? `<form class="ws-form" data-ws-form="new"><label class="k" for="wsname">New workspace</label><input id="wsname" placeholder="Name" required maxlength="80" autocomplete="off"><div class="actions-row"><button type="button" class="btn" data-ws-cancel>Cancel</button><button class="btn dark">Create and open</button></div></form>`
    : mode === "rename" ? `<form class="ws-form" data-ws-form="rename"><label class="k" for="wsname">Rename this workspace</label><input id="wsname" value="${esc(curName)}" required maxlength="80" autocomplete="off"><div class="actions-row"><button type="button" class="btn" data-ws-cancel>Cancel</button><button class="btn dark">Rename</button></div></form>`
    : `<div class="ws-acts"><button class="btn" data-ws-new>New workspace…</button><button class="btn" data-ws-rename>Rename…</button></div>`;
  showPop(anchor, `<div class="k">Workspaces</div><div class="ws-list">${rows}</div>${form}<p class="r-meta ws-note">Each workspace keeps its own thoughts, relationships, frames and media. Settings and the exports folder are shared.</p>`, "ws-pop");
  $("#wsname", $("#pop"))?.focus();
}
