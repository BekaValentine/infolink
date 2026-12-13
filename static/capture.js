// Infolink: Capture page. A bookmarklet that saves the page you're on to Infolink, with no toolbar. The Guide
// builds this file into a javascript: link (see clip.py, bookmarklet()), filling in the address and token below.
// Lines starting with // are dropped from the bookmark.
//
// It opens the clip window with the page's address and title in the window's #fragment (never sent to a server;
// the window reads it, wipes it from its address and saves the page). That needs no link back to this page, so it
// works even on sites that cut new windows off. Nothing is added to the page unless the window can't open (a
// pop-up blocker, or a page that isn't on the web); then a small notice says why and removes itself.
(() => {
const BASE = "__INFOLINK_BASE__", TOKEN = "__INFOLINK_TOKEN__";
function notice(msg) {
const host = document.createElement("infolink-notice");
const root = host.attachShadow({ mode: "closed" });
const box = document.createElement("div");
const text = document.createElement("span");
const x = document.createElement("button");
text.textContent = msg;
x.textContent = "×";
x.setAttribute("aria-label", "Close");
box.setAttribute("role", "alert");
box.append(text, x);
const style = `:host { all: initial !important; position: fixed !important; right: 16px !important; bottom: 16px !important; z-index: 2147483647 !important; display: block !important; }
div { display: flex; gap: 10px; align-items: flex-start; max-width: 360px; padding: 12px 12px 12px 14px; background: #1E1F1C; color: #F6F3EC; border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.3); font: 13.5px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
button { flex: none; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: inherit; font: 16px/1 system-ui, sans-serif; cursor: pointer; }
button:hover { background: rgba(255,255,255,.15); }`;
try { const s = new CSSStyleSheet(); s.replaceSync(style); root.adoptedStyleSheets = [s]; } catch (e) { const s = document.createElement("style"); s.textContent = style; root.append(s); }
root.append(box);
host.setAttribute("popover", "manual");
document.documentElement.append(host);
try { host.showPopover(); } catch (e) { }
const gone = () => host.remove();
x.addEventListener("click", gone);
setTimeout(gone, 9000);
}
if (!/^https?:/.test(location.href)) return notice("Infolink can only capture web pages (http:// or https:// addresses).");
const q = new URLSearchParams({ capture: "1", url: location.href, title: document.title, token: TOKEN });
const w = window.open(BASE + "/clip#" + q, "_blank", "popup,width=480,height=640");
if (!w) notice("Your browser blocked Infolink's window. Allow pop-ups for this site, then click Capture page again.");
})();
