/* Lumina AI — mobile detection.
   Loaded synchronously in <head> (before first paint) so phones and
   tablets never flash the desktop look. On a mobile device it sets
     <html class="is-mobile" data-ui="phone">
   which turns on the phone layer of the design system (css/phone.css).
   The older Liquid Glass look (css/glass.css) is still there as an
   opt-in preview, ?ui=glass; it is no longer the default.
   Detection, in order:
     1. User-Agent Client Hints: navigator.userAgentData.mobile
     2. User-Agent string: Android, iPhone, iPod, iPad, Mobile, …
     3. iPadOS 13+ reports itself as a Mac: MacIntel + touch points
     4. A touch-first screen (coarse pointer, no hover) up to 1024px wide
   Debug override: ?ui=phone, ?ui=glass or ?ui=classic (remembered for
   the session); classic shows the desktop styles on any device. */
(function () {
  "use strict";
  window.LM = window.LM || {};
  const root = document.documentElement;
  const nav = window.navigator || {};
  const ua = nav.userAgent || "";
  const mq = function (q) { return !!(window.matchMedia && window.matchMedia(q).matches); };

  function detect() {
    if (nav.userAgentData && typeof nav.userAgentData.mobile === "boolean" && nav.userAgentData.mobile) {
      return { mobile: true, reason: "client-hints" };
    }
    if (/Android|iPhone|iPod|iPad|Mobile|IEMobile|Opera Mini|BlackBerry|webOS/i.test(ua)) {
      return { mobile: true, reason: "user-agent" };
    }
    if (nav.platform === "MacIntel" && nav.maxTouchPoints > 1) {
      return { mobile: true, reason: "ipados" };
    }
    if (mq("(pointer: coarse)") && mq("(hover: none)") && mq("(max-width: 1024px)")) {
      return { mobile: true, reason: "touch-screen" };
    }
    return { mobile: false, reason: "desktop" };
  }

  let override = null;
  try {
    const q = new URLSearchParams(location.search).get("ui");
    if (q === "phone" || q === "glass" || q === "classic") sessionStorage.setItem("lumina-ui", q);
    override = sessionStorage.getItem("lumina-ui");
  } catch (e) { /* storage blocked: no override */ }

  const found = detect();
  const ui = override || (found.mobile ? "phone" : "classic");

  root.classList.toggle("is-mobile", found.mobile);
  if (ui === "phone" || ui === "glass") root.setAttribute("data-ui", ui);
  else root.removeAttribute("data-ui");

  LM.device = { mobile: found.mobile, reason: found.reason, ui: ui, glass: ui === "glass" };
})();
