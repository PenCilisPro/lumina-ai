/* ==========================================================================
   Lumina AI — interface language
   --------------------------------------------------------------------------
   The English text in the HTML and JS *is* the key. A language pack
   (js/i18n/<code>.js) maps English strings to translations; anything a
   pack doesn't cover stays English instead of breaking.

   How text gets translated:
     1. LM.i18n.t("Resets in {time}", { time: "3 h" }) for strings built in
        JS with values in them.
     2. Everything else is translated in the DOM: any text node, or
        placeholder / aria-label / title / prompt attribute, whose trimmed
        value exactly matches a key. A MutationObserver does the same for
        UI that is rendered later (menus, sheets, pickers, toasts).
   User content (messages, chat titles, bot names, code) is never touched:
   see SKIP below, and mark anything else with data-no-i18n.

   Load this file first, in <head>, before any other Lumina script.
   The language is kept in localStorage "lumina.lang" ("auto" = browser),
   so the login page can use it before settings exist.
   ========================================================================== */
(function () {
  "use strict";
  window.LM = window.LM || {};

  /* code -> [native name, English name]. The Settings menu sorts these
     A-Z by English name, so order here doesn't matter.
     Only list a language once its pack exists (tools/i18n/<code>.txt);
     see tools/i18n/build.js for how to add one. Right-to-left languages
     (Arabic, Urdu, Persian, Hebrew) need dir="rtl" layout work first. */
  const LANGS = {
    bn: ["বাংলা", "Bengali"],
    "zh-CN": ["简体中文", "Chinese (Simplified)"],
    en: ["English", "English"],
    fr: ["Français", "French"],
    de: ["Deutsch", "German"],
    hi: ["हिन्दी", "Hindi"],
    id: ["Bahasa Indonesia", "Indonesian"],
    it: ["Italiano", "Italian"],
    ja: ["日本語", "Japanese"],
    ko: ["한국어", "Korean"],
    pl: ["Polski", "Polish"],
    pt: ["Português", "Portuguese"],
    ru: ["Русский", "Russian"],
    es: ["Español", "Spanish"],
    th: ["ไทย", "Thai"],
    tr: ["Türkçe", "Turkish"],
    vi: ["Tiếng Việt", "Vietnamese"]
  };
  const KEY = "lumina.lang";
  const ATTRS = ["placeholder", "aria-label", "title", "data-prompt", "data-attach-prompt", "data-bot-prompt", "data-auth-fallback"];
  const SKIP = [
    ".msg-content", ".think-body", ".term-msg-content", ".term-think-body", ".term-user-text",
    ".conv-title", ".bot-item-name", "#bot-name", "#bot-welcome-name", "#bot-welcome-desc", "#bot-status",
    "pre", "code", "script", "style", "[data-no-i18n]", "[contenteditable]"
  ].join(",");

  function match(code) {
    if (!code) return "";
    code = String(code);
    if (LANGS[code]) return code;
    const base = code.toLowerCase().split(/[-_]/)[0];
    if (base === "zh") return "zh-CN";
    return LANGS[base] ? base : "";
  }

  function saved() {
    try { return localStorage.getItem(KEY) || "auto"; } catch (e) { return "auto"; }
  }

  function detect() {
    const s = saved();
    if (s !== "auto" && match(s)) return match(s);
    const list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    for (let i = 0; i < list.length; i++) {
      const m = match(list[i]);
      if (m) return m;
    }
    return "en";
  }

  const lang = detect();
  let dict = null;
  const html = document.documentElement;
  html.lang = lang;

  function fill(s, vars) {
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, function (all, k) {
      return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : all;
    });
  }

  function t(key, vars) {
    const hit = dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
    return fill(hit, vars);
  }

  /* ---------------- DOM translation ---------------- */

  function lookup(raw) {
    const k = raw.replace(/\s+/g, " ").trim();
    if (!k || !Object.prototype.hasOwnProperty.call(dict, k)) return null;
    return dict[k];
  }

  function skipped(el) {
    return !!(el && el.closest && el.closest(SKIP));
  }

  function doText(node) {
    /* a textarea's text is what the user typed; its placeholder still counts */
    if (node.parentNode && node.parentNode.nodeName === "TEXTAREA") return;
    const v = node.nodeValue;
    const tr = lookup(v);
    if (tr === null || tr === v.trim()) return;
    const lead = v.match(/^\s*/)[0];
    const tail = v.match(/\s*$/)[0];
    node.nodeValue = lead + tr + tail;
  }

  function doAttrs(el) {
    for (let i = 0; i < ATTRS.length; i++) {
      const a = ATTRS[i];
      if (!el.hasAttribute(a)) continue;
      const tr = lookup(el.getAttribute(a));
      if (tr !== null && tr !== el.getAttribute(a)) el.setAttribute(a, tr);
    }
  }

  function walk(root) {
    if (!dict || !root) return;
    if (root.nodeType === 3) {
      if (!skipped(root.parentElement)) doText(root);
      return;
    }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      if (skipped(root)) return;
      doAttrs(root);
    }
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (n.nodeType === 1) return n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = tw.nextNode())) {
      if (n.nodeType === 3) doText(n);
      else doAttrs(n);
    }
  }

  let observer = null;
  function observe() {
    if (observer || !dict || !document.body) return;
    observer = new MutationObserver(function (list) {
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m.type === "childList") {
          for (let j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
        } else if (m.type === "characterData") {
          if (!skipped(m.target.parentElement)) doText(m.target);
        } else if (m.type === "attributes") {
          if (!skipped(m.target)) doAttrs(m.target);
        }
      }
    });
    observer.observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS
    });
  }

  function translatePage() {
    if (!dict) return;
    const tt = lookup(document.title);
    if (tt !== null) document.title = tt;
    walk(document.body);
    observe();
  }

  function reveal() { html.classList.remove("i18n-pending"); }

  /* called by js/i18n/<code>.js */
  function register(code, d) {
    if (code !== lang) return;
    dict = d || {};
    if (document.body) translatePage();
    reveal();
    document.dispatchEvent(new CustomEvent("lumina:i18n", { detail: { lang: lang } }));
  }

  if (lang !== "en") {
    /* hide the page until the pack is in, so English doesn't flash first;
       never for longer than 2 s, whatever happens to the pack */
    html.classList.add("i18n-pending");
    setTimeout(reveal, 2000);
    const s = document.createElement("script");
    s.src = "js/i18n/" + lang + ".js";
    s.onerror = reveal;
    document.head.appendChild(s);
    document.addEventListener("DOMContentLoaded", translatePage);
  }

  /* language for Settings: "auto" or a code. Changing it reloads the page. */
  function setLanguage(code) {
    try {
      if (code === "auto" || !match(code)) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, match(code));
    } catch (e) { /* storage blocked: stays as it was */ }
    location.reload();
  }

  /* Intl.Segmenter splits Thai / Chinese / Japanese into words, which have
     no spaces between them. Falls back to whitespace splitting. */
  function words(text) {
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      const seg = new Intl.Segmenter(lang, { granularity: "word" });
      return Array.from(seg.segment(text), function (x) { return x.segment; });
    }
    return text.split(/(\s+)/).filter(Boolean);
  }

  /* user-perceived characters: keeps Thai vowels / tone marks and emoji
     joined to the letter they belong to */
  function graphemes(text) {
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      const seg = new Intl.Segmenter(lang, { granularity: "grapheme" });
      return Array.from(seg.segment(text), function (x) { return x.segment; });
    }
    return Array.from(text);
  }

  LM.i18n = {
    lang: lang,
    LANGS: LANGS,
    saved: saved,
    t: t,
    register: register,
    translate: walk,
    setLanguage: setLanguage,
    words: words,
    graphemes: graphemes,
    englishName: function (code) { return (LANGS[code || lang] || LANGS.en)[1]; }
  };
})();
