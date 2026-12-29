/* Lumina AI — formulas in replies.
   js/markdown.js finds the formulas (\( \), \[ \], $$ $$, and $ $ when it
   can't be a price); this draws them with KaTeX, which is kept in
   js/vendor/katex and only fetched when the first formula shows up. Until
   then, or if it can't be fetched, the formula's source is shown.

   What a model writes is never trusted: KaTeX runs with trust off (no
   links, pictures or HTML from inside a formula) and with limits on size
   and on macros that expand forever.                                   */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const DIR = "js/vendor/katex/";
  const MAX_CACHE = 400;
  const cache = new Map();   /* a reply is drawn again on every update while it streams */
  let loading = null, failedAt = 0;

  function options(display) {
    return { displayMode: !!display, throwOnError: true, trust: false, strict: "ignore", maxSize: 12, maxExpand: 300, macros: {} };
  }

  /* -> HTML, or null when this isn't a formula KaTeX can draw */
  function draw(tex, display) {
    const key = (display ? "d" : "i") + tex;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    try { out = window.katex.renderToString(tex, options(display)); } catch (e) { out = null; }
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, out);
    return out;
  }

  function load() {
    if (window.katex || loading || typeof document === "undefined") return loading;
    if (failedAt && Date.now() - failedAt < 30000) return null;
    loading = new Promise(function (resolve, reject) {
      const css = document.createElement("link");
      css.rel = "stylesheet"; css.href = DIR + "katex.min.css";
      const js = document.createElement("script");
      js.src = DIR + "katex.min.js";
      let left = 2;
      const ok = function () { if (!--left) resolve(); };
      const no = function () { css.remove(); js.remove(); reject(new Error("no formula renderer")); };
      css.onload = ok; js.onload = ok; css.onerror = no; js.onerror = no;
      document.head.append(css, js);
    }).then(upgrade, function () { failedAt = Date.now(); loading = null; });
    return loading;
  }

  /* the formulas already on the page, now that they can be drawn */
  function upgrade() {
    document.querySelectorAll(".math-wait").forEach(function (el) {
      const html = draw(el.textContent, el.classList.contains("math-d"));
      el.classList.remove("math-wait");
      if (html) el.innerHTML = html; else el.classList.add("math-bad");
    });
  }

  /* tex -> HTML for js/markdown.js. raw: what the model wrote, for a formula that can't be drawn */
  function html(tex, display, raw) {
    const esc = LM.ui.escapeHtml, cls = "math" + (display ? " math-d" : "");
    if (!window.katex) { load(); return '<span class="' + cls + ' math-wait">' + esc(tex) + "</span>"; }
    const out = draw(tex, display);
    return out ? '<span class="' + cls + '">' + out + "</span>" : '<span class="' + cls + ' math-bad">' + esc(raw || tex) + "</span>";
  }

  LM.math = { html: html, load: load };
})();
