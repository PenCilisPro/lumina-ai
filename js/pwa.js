/* Lumina AI — installable app: registers the service worker and drives the
   "Install app" buttons ([data-install-app]). Chrome/Edge/Android use the
   browser's install prompt; iPhone/iPad Safari has none, so we explain
   Share → Add to Home Screen instead. Buttons stay hidden when the app is
   already installed or the browser can't install it. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) ||
    window.navigator.standalone === true ||
    /LuminaApp\//.test(navigator.userAgent) ||   /* the iPhone app (ios/) shows the site full screen */
    !!window.luminaDesktop;                       /* the desktop app (desktop/) */
  const ua = navigator.userAgent || "";
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  let deferred = null;

  function buttons() { return Array.prototype.slice.call(document.querySelectorAll("[data-install-app]")); }
  function show(on) { buttons().forEach(function (b) { b.hidden = !on; }); }

  /* the desktop app (desktop/) ships its files; no service worker there */
  if ("serviceWorker" in navigator && location.protocol !== "file:" && !window.luminaDesktop) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js").catch(function () { /* offline support is optional */ });
    });
  }

  if (standalone) document.documentElement.classList.add("is-standalone");

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferred = e;
    show(true);
  });

  window.addEventListener("appinstalled", function () {
    deferred = null;
    show(false);
    if (LM.ui) LM.ui.toast("Lumina is installed. Open it from your home screen or apps.", "ok");
  });

  function iosHelp() {
    const msg = "On iPhone or iPad: tap the Share button in Safari, then “Add to Home Screen”.";
    if (LM.ui && LM.ui.modal && LM.ui.modal.confirm) {
      LM.ui.modal.confirm({ title: "Install Lumina", body: msg, confirmLabel: "Got it" });
    } else {
      alert(msg);
    }
  }

  document.addEventListener("click", function (e) {
    const btn = e.target.closest("[data-install-app]");
    if (!btn) return;
    e.preventDefault();
    if (deferred) {
      deferred.prompt();
      deferred.userChoice.finally(function () { deferred = null; show(false); });
    } else if (isIOS) {
      iosHelp();
    }
  });

  document.addEventListener("DOMContentLoaded", function () {
    /* iOS Safari can install but never fires the prompt event */
    show(!standalone && isIOS);

    /* home-screen shortcuts: /index.html?view=code */
    try {
      const v = new URLSearchParams(location.search).get("view");
      if (v && LM.app && LM.app.switchView && v !== "chat") setTimeout(function () { LM.app.switchView(v); }, 0);
    } catch (err) { /* ignore */ }
  });

  /* re-apply visibility to install buttons rendered after load (account menu) */
  function refresh() { show(!!deferred || (!standalone && isIOS)); }

  LM.pwa = { standalone: standalone, refresh: refresh };
})();
