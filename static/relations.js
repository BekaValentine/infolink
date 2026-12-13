// Relationship lines, shared by the Neighbourhood and Islands: merge markers where a bundle's lines meet,
// the badge shown when the pointer rests on a line, and inspecting a relationship in the reading pane.

// Where the lines of a relationship of three or more thoughts merge, a small marker stands for the
// relationship itself: a tilde in a dot, or a cable tie across the bundle. The tie is turned to lie
// across the bundle (unturned, it crosses a bundle running left to right); the tilde stays upright.
function markerSVG(style) {
  if (style === "tie") return `<rect class="mk-tie" x="-4.5" y="-12" width="9" height="24" rx="4.5"></rect>`;
  return `<circle class="mk-dot" r="9.5"></circle><text class="mk-tilde" text-anchor="middle" y="4.6">~</text>`;
}
// The two buttons that switch the merge marker between the tilde and the cable tie.
function markToggleHTML() {
  const b = (k, label, icon) => `<button data-mark="${k}" aria-pressed="${S.marker === k}" title="Mark where relationship lines merge with ${label}"><svg width="22" height="22" viewBox="-11 -11 22 22" aria-hidden="true"><g class="rel-mark">${icon}</g></svg><span class="sr">${label}</span></button>`;
  return `<div class="mk-toggle" role="group" aria-label="Merge marker">${b("tilde", "a tilde", markerSVG("tilde"))}${b("tie", "a cable tie", `<g transform="rotate(-28)">${markerSVG("tie")}</g>`)}</div>`;
}
// Switch the merge marker in every view, and remember the choice in config.json.
function setMark(style) {
  if (S.marker === style) return;
  S.marker = style;
  $$(".mk-toggle [data-mark]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mark === style));
  api("PUT", "/api/config", { bundleMarker: style }).catch((e) => toast(e.message));
  if (S.view === "islands") renderView(); else drawLinks($("#view"));
}
// Inspect a relationship in the reading pane, without leaving the thought you are on.
function inspect(inst) {
  if (!isInst(inst)) return;
  S.inspect = inst === S.active ? null : inst;
  hideRelBadge();
  markSel();
  renderReader();
}
// Highlight the lines of the relationship being inspected, in whichever map is showing.
function markSel() {
  $$("svg [data-bi]").forEach((el) => el.classList.toggle("sel", el.dataset.bi === S.inspect));
}
// The hover badge's contents: the frame's name, then each role with who fills it.
function relBadgeHTML(inst) {
  const fr = frameOf(inst);
  const rows = fr.roles.map((r) => {
    const fs = (inst.roles[r.name] || []).filter((f) => T(f.thought));
    if (!fs.length && !r.core) return "";
    return `<span class="rb-row"><i style="background:${fs.length ? r.color : "transparent"};border-color:${r.color}"></i><b>${esc(r.name)}</b>${fs.length ? esc(fs.map((f) => T(f.thought).title).join(", ")) : `<em>empty</em>`}</span>`;
  }).join("");
  return `<span class="rb-frame">${esc(fr.name)}</span>${rows}<span class="rb-hint">Click to inspect</span>`;
}
// Show the hover badge for a relationship near the pointer, kept inside the window.
function showRelBadge(id, x, y) {
  const inst = D().instances[id];
  if (!inst) return;
  let b = $("#relbadge");
  if (!b) { b = document.createElement("div"); b.id = "relbadge"; b.setAttribute("role", "tooltip"); document.body.appendChild(b); }
  b.innerHTML = relBadgeHTML(inst);
  b.hidden = false;
  const w = b.offsetWidth, h = b.offsetHeight;
  b.style.left = `${Math.min(window.innerWidth - w - 8, x + 14)}px`;
  b.style.top = `${y + h + 22 > window.innerHeight ? y - h - 12 : y + 16}px`;
}
// Hide the hover badge.
function hideRelBadge() { const b = $("#relbadge"); if (b) b.hidden = true; }
(() => {
  let timer = 0, cur = null;
  const hot = (id, on) => $$(`svg [data-bi="${CSS.escape(id)}"]`).forEach((el) => el.classList.toggle("hot", on));
  document.addEventListener("pointerover", (e) => {
    const h = e.target.closest?.("svg [data-inspect]");
    const id = h && !S.connecting ? h.dataset.inspect : null;
    if (id === cur) return;
    if (cur) hot(cur, false);
    clearTimeout(timer); hideRelBadge();
    cur = id;
    if (!id) return;
    hot(id, true);
    const x = e.clientX, y = e.clientY;
    timer = setTimeout(() => showRelBadge(id, x, y), 320);
  });
  document.addEventListener("pointerdown", () => { clearTimeout(timer); hideRelBadge(); }, true);
})();
