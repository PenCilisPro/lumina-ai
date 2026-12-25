/* Lumina AI — the front page, English (landing.html) and Thai (th.html). */
(function () {
  "use strict";

  LM.storage.init();
  LM.themes.apply();

  var $ = function (id) { return document.getElementById(id); };
  var all = function (q, root) { return Array.prototype.slice.call((root || document).querySelectorAll(q)); };

  /* ---------------- the message box ----------------
     What's typed is kept in this browser while they sign up or in, and Lumina
     sends it as their first message (js/chat.js, firstMessage).             */
  var box = $("ask-input");
  function grow() { box.style.height = "auto"; box.style.height = Math.min(box.scrollHeight, 200) + "px"; }
  box.addEventListener("input", grow);
  box.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
  });
  $("ask").addEventListener("submit", function (e) { e.preventDefault(); send(); });
  function send() {
    var text = box.value.trim();
    if (!text) { box.focus(); return; }
    LM.auth.firstMessage.save(text);
    location.href = "login.html?mode=signup";
  }
  all("[data-idea]").forEach(function (b) {
    b.addEventListener("click", function () {
      box.value = b.dataset.idea;
      grow();
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    });
  });

  /* ---------------- the quiz and the flashcards ----------------
     The app's own (js/study.js), from the same text a reply would hold.
     $x = 2$ is a formula: no need to load the real maths for these.      */
  LM.plain = {
    escapeHtml: function (s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); },
    lines: function (s) {
      return LM.plain.escapeHtml(s).replace(/\$([^$]+)\$/g, function (m, f) { return '<span class="eq">' + f.replace(/x/g, "<i>x</i>") + "</span>"; });
    }
  };
  all("[data-study-src]").forEach(function (el) {
    el.innerHTML = LM.study.html(el.dataset.studySrc, el.querySelector("template").content.textContent);
  });

  /* ---------------- the night, played by scrolling ----------------
     #run is a tall stretch of page and #sky stays pinned inside it. How far
     the page has moved through it is the only state: first the night opens
     from half the window to all of it (beside the headline, on wide screens),
     then four beats pass, each held for a while and then handed over.
     css/landing.css has the still version, for reduced motion and very low
     windows; LIVE is the same test as the one there.                      */
  var LIVE = matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 600px), (prefers-reduced-motion: no-preference) and (min-height: 440px) and (max-width: 960px)");
  var WIDE = matchMedia("(min-width: 961px)");
  var hero = $("hero"), run = $("run"), sky = $("sky"), moon = $("moon"), nav = document.querySelector(".landing-nav");
  var beats = all(".beat").map(function (el) { return { el: el, say: el.querySelector(".beat-say"), pic: el.querySelector(".beat-pic") }; });
  var marks = all("[data-beat]");
  var HOLD = 0.6;                       /* of each beat, before the next one comes */
  var OPEN = 0.8;                       /* what opening the night takes, in beats */
  /* where the moon is: across, down (of the sky), size, turn. The first is beside the headline */
  var PATH = {
    wide: [[0.68, 0.44, 1, 0], [0.71, 0.47, 1.02, -8], [0.76, 0.34, 0.96, 18], [0.75, 0.62, 1.06, -24], [0.68, 0.45, 0.78, 6]],
    slim: [[0.58, 0.3, 1, 0], [0.58, 0.3, 1, 0], [0.36, 0.36, 1.12, 22], [0.7, 0.32, 1.12, -20], [0.5, 0.3, 0.92, 4]]
  };
  var size, beatPx, lead, at = null, want = 0, frame = 0, px = 0, py = 0, mx = 0, my = 0, now = -1;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function ease(v) { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); }
  function pin() { return nav.offsetHeight; }
  /* beats passed since the night was pinned */
  function read() { return (pin() - run.getBoundingClientRect().top) / beatPx; }
  function place(t) {                   /* and back: the page position where beat t rests */
    return window.scrollY + run.getBoundingClientRect().top - pin() + t * beatPx;
  }
  function beatOf(t) {                  /* 0..3, resting on whole numbers */
    var u = clamp(t - lead, 0, beats.length - 1 + HOLD), i = Math.min(Math.floor(u), beats.length - 1);
    return i === beats.length - 1 ? i : i + ease((u - i - HOLD) / (1 - HOLD));
  }

  function smallest() {                 /* the window's height with the phone's bars showing */
    var el = document.body.appendChild(document.createElement("div"));
    el.style.cssText = "position:fixed;top:0;width:0;visibility:hidden;height:100vh;height:100svh";
    var h = el.offsetHeight;
    el.remove();
    return h;
  }

  function measure() {
    if (!LIVE.matches) {
      hero.classList.remove("is-short", "is-open");
      night(false);
      [sky, moon, nav].concat(all(".hero-say, .beat, .beat-say, .beat-pic")).forEach(function (el) { el.removeAttribute("style"); el.classList.remove("is-now"); });
      now = -1;
      return;
    }
    /* everything below comes from #sky, which is as tall as the window gets, so a
       phone's address bar sliding away moves nothing */
    var w = sky.clientWidth, h = sky.clientHeight;
    size = WIDE.matches ? Math.min(h * 1.75, w * 1.15) : Math.min(w * 1.7, h * 1.25);
    moon.style.width = moon.style.height = size + "px";
    lead = WIDE.matches ? OPEN : 0;
    beatPx = (h + pin()) * 0.85;
    hero.classList.toggle("is-short", !WIDE.matches && smallest() < 720);
    run.style.height = Math.round(h + (lead + beats.length - 1 + HOLD) * beatPx) + "px";
    at = null;
    scrolled();
  }

  /* the bar, and the phone's own strip above it, go dark with the page */
  var strip = document.querySelector('meta[name="theme-color"]'), day = strip && strip.content;
  function night(on) {
    if (on === nav.classList.contains("is-night")) return;
    nav.classList.toggle("is-night", on);
    if (strip) strip.content = on ? "#070916" : day;
  }

  function draw(t) {
    var open = lead ? ease(t / lead) : 1, b = beatOf(t), w = sky.clientWidth, h = sky.clientHeight;
    hero.style.setProperty("--open", open.toFixed(4));
    night(t >= lead * 0.9 && read() >= 0 && run.getBoundingClientRect().bottom > pin() + 40);
    hero.classList.toggle("is-open", open > 0.5);

    beats.forEach(function (x, i) {
      var d = i - b, off = Math.min(Math.abs(d), 1), here = off < 0.5;
      x.el.classList.toggle("is-now", here);
      x.pic.style.opacity = 1 - ease(off * 1.6);
      x.pic.style.transform = off ? "translate3d(0," + (d * h * 0.42).toFixed(1) + "px,0) rotateX(" + (-22 * d).toFixed(2) + "deg)" : "none";
      x.say.style.opacity = (1 - ease(off * 1.9)) * (i === 0 ? ease((open - 0.55) / 0.45) : 1);
      x.say.style.transform = off ? "translate3d(0," + (d * 64).toFixed(1) + "px,0)" : "none";
    });
    var on = Math.round(b);
    if (on !== now) {
      now = on;
      marks.forEach(function (a, i) { if (i === on) a.setAttribute("aria-current", "step"); else a.removeAttribute("aria-current"); });
    }

    var path = WIDE.matches ? PATH.wide : PATH.slim, p = b > 0 ? 1 + b : open, i = Math.min(Math.floor(p), path.length - 2), k = p - i;
    var m = path[i].map(function (v, n) { return v + (path[i + 1][n] - v) * k; });
    moon.style.transform = "translate3d(" + (m[0] * w - size / 2 + mx * 26).toFixed(1) + "px," + (m[1] * h - size / 2 + my * 20).toFixed(1) + "px,0) rotate(" + (m[3] + mx * 3).toFixed(2) + "deg) scale(" + m[2].toFixed(4) + ")";
  }

  /* a wheel moves in steps: glide to where the page is, and stop there */
  function tick() {
    frame = 0;
    at = at === null ? want : at + (want - at) * 0.22;
    mx += (px - mx) * 0.08; my += (py - my) * 0.08;
    var still = Math.abs(want - at) < 0.0008 && Math.abs(px - mx) + Math.abs(py - my) < 0.002;
    if (still) at = want;
    draw(at);
    if (!still) frame = requestAnimationFrame(tick);
  }
  function wake() { if (!frame) frame = requestAnimationFrame(tick); }
  function scrolled() {
    if (!LIVE.matches) return;
    var t = read(), end = lead + beats.length - 1 + HOLD;
    want = clamp(t, 0, end);
    wake();
  }
  function goTo(i, smooth) { window.scrollTo({ top: place(lead + i + (i ? 0.12 : 0.2)), behavior: smooth ? "smooth" : "auto" }); }

  addEventListener("scroll", scrolled, { passive: true });
  addEventListener("resize", measure);
  LIVE.addEventListener("change", measure);
  WIDE.addEventListener("change", measure);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
    sky.addEventListener("pointermove", function (e) { px = e.clientX / innerWidth - 0.5; py = e.clientY / innerHeight - 0.5; if (LIVE.matches) wake(); }, { passive: true });
  }
  marks.forEach(function (a, i) {
    a.addEventListener("click", function (e) { if (LIVE.matches) { e.preventDefault(); goTo(i, true); } });
  });
  /* the keyboard reaches everything in order: bring what it lands on into view */
  hero.addEventListener("focusin", function (e) {
    if (!LIVE.matches) return;
    var i = beats.findIndex(function (x) { return x.el.contains(e.target); });
    if (i >= 0 && !beats[i].el.classList.contains("is-now")) goTo(i);
    else if (WIDE.matches && e.target.closest(".hero-say") && read() > 0.3) window.scrollTo(0, 0);
  });
  measure();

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
