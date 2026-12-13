// Start: load the workspace and draw it.

window.addEventListener("load", setFavicon);
// The web clipper's window says when it has saved a clip; reload if it went into the workspace this tab shows.
try {
  new BroadcastChannel("infolink").onmessage = async (e) => {
    if (e.data?.type !== "clipped" || e.data.ws !== S.ws || S.asof) return;
    await load();
    toast(e.data.count ? `Clipped ${e.data.count} from ${e.data.title}` : `Captured ${e.data.title}`);
  };
} catch (e) { /* no BroadcastChannel: the clip shows up at the next reload */ }
load().catch((e) => { document.body.insertAdjacentHTML("beforeend", `<p class="empty-state">Couldn't load: ${esc(e.message)}</p>`); });
