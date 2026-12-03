/* Lumina AI — Settings as a floating panel over the app, the way desktop
   chat apps show it. The panel holds settings.html?embed=1 in an iframe,
   so the Settings page stays one page; on phones it still opens full
   screen.
   The iframe writes localStorage; this page keeps settings in memory, so
   it re-reads them while the panel is open (storage events) and when it
   closes. If conversations or the interface language changed in there,
   this page reloads instead, so it can't write stale chats back.     */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const WATCH = ["lumina.conversations.v1", "lumina.code.sessions.v1", "lumina.lang"];
  /* below this the panel would be narrower than the Settings desktop layout */
  const phone = window.matchMedia("(max-width: 940px)");
  let open = null;   /* { root, frame, snap, lastFocus } */

  function snapshot() {
    const o = {};
    WATCH.forEach(function (k) { try { o[k] = localStorage.getItem(k); } catch (e) { o[k] = null; } });
    return o;
  }

  function refreshFromStorage() {
    if (LM.storage && LM.storage.reloadSettings) LM.storage.reloadSettings();
    if (LM.themes) LM.themes.apply();
    if (LM.skills) LM.skills.apply();
    else if (LM.chat && LM.chat.refreshSkills) LM.chat.refreshSkills();
  }

  function onStorage(e) {
    if (!open) return;
    if (e.key === "lumina.settings.v1") refreshFromStorage();
    else if (e.key === "lumina.skills.v1" && LM.skills) LM.skills.apply();
  }

  function close(goTo) {
    if (!open) return;
    const o = open;
    open = null;
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("storage", onStorage);
    const now = snapshot();
    const stale = WATCH.some(function (k) { return now[k] !== o.snap[k]; });
    o.root.classList.add("closing");
    setTimeout(function () { o.root.remove(); }, 140);
    document.documentElement.classList.remove("sf-open");
    if (goTo) { location.href = goTo; return; }
    if (stale) { location.reload(); return; }
    refreshFromStorage();
    if (o.lastFocus && o.lastFocus.focus) o.lastFocus.focus();
  }

  function onKey(e) {
    if (e.key === "Escape" && open) { e.preventDefault(); close(); }
  }

  /* links inside the panel that leave Settings close it; a link back to
     the app just closes, anything else (changelog, sign-out) opens here */
  function onFrameLoad() {
    if (!open) return;
    let loc;
    try { loc = open.frame.contentWindow.location; } catch (e) { close(); return; }
    if (/\/settings\.html$/.test(loc.pathname)) {
      try { open.frame.contentWindow.focus(); } catch (e) { /* ignore */ }
      return;
    }
    if (/\/(index\.html)?$/.test(loc.pathname)) close();
    else close(loc.href);
  }

  function openSettings(section) {
    const hash = section ? "#" + String(section).replace(/^#/, "") : "";
    if (phone.matches) { location.href = "settings.html" + hash; return; }
    if (open) {
      if (hash) open.frame.contentWindow.location.hash = hash;
      return;
    }
    const root = document.createElement("div");
    root.className = "sf-backdrop";
    root.innerHTML = '<div class="sf-panel" role="dialog" aria-modal="true" aria-label="Settings"><iframe title="Settings"></iframe></div>';
    const frame = root.querySelector("iframe");
    open = { root: root, frame: frame, snap: snapshot(), lastFocus: document.activeElement };
    frame.addEventListener("load", onFrameLoad);
    frame.src = "settings.html?embed=1" + (hash || "#sec-general");
    root.addEventListener("mousedown", function (e) { if (e.target === root) close(); });
    document.body.appendChild(root);
    document.documentElement.classList.add("sf-open");
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("storage", onStorage);
  }

  /* messages from the embedded page: close (its X button or Escape) */
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || !open || e.source !== open.frame.contentWindow) return;
    if (e.data && e.data.lumina === "settings-close") close();
  });

  /* every plain link to settings.html opens the panel */
  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href^="settings.html"]');
    if (!a || phone.matches) return;
    e.preventDefault();
    const h = a.getAttribute("href").split("#")[1];
    openSettings(h || "");
  });

  LM.openSettings = openSettings;
  LM.closeSettings = function () { close(); };
})();
