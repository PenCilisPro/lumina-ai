/* Lumina AI — the front page, English (landing.html) and Thai (th.html). */
(function () {
  "use strict";

  LM.storage.init();
  LM.themes.apply();

  /* reveal sections as they scroll in; skipped when motion is off */
  var calm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if ("IntersectionObserver" in window && !calm && LM.storage.getSettings().general.animations) {
    document.documentElement.classList.add("js-reveal");
    var revealer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("is-in"); revealer.unobserve(en.target); }
      });
    }, { rootMargin: "0px 0px -10% 0px" });
    Array.prototype.forEach.call(document.querySelectorAll(".reveal"), function (el) { revealer.observe(el); });
  }

  /* Carry a ?next= target through to the login page so deep links
     (e.g. /settings.html) return where the visitor was heading.     */
  var next = null;
  try {
    next = new URLSearchParams(location.search).get("next");
  } catch (e) { /* ignore malformed URLs */ }
  if (next && next.charAt(0) === "/" && next.charAt(1) !== "/") {
    Array.prototype.forEach.call(document.querySelectorAll("[data-cta-auth]"), function (a) {
      a.href = "login.html?next=" + encodeURIComponent(next) +
        (a.href.indexOf("mode=signup") >= 0 ? "&mode=signup" : "");
    });
  }

  /* the other language: Lumina itself opens in it too */
  Array.prototype.forEach.call(document.querySelectorAll("[data-lang]"), function (a) {
    a.href += location.search + location.hash;
    a.addEventListener("click", function () {
      try { localStorage.setItem("lumina.lang", a.dataset.lang); } catch (e) { /* storage blocked */ }
    });
  });

  /* Signed-in visitors don't need the landing page — straight in. */
  LM.auth.gate("auth");
})();
