/* Lumina AI — time-of-day welcome line, typed in on the empty chat.
   Seven lines keyed to the visitor's local hour. Every character is laid
   out from the start (unrevealed ones are transparent), so the heading
   never reflows or shifts while it types, on any screen width.
   Reduced motion: the line appears whole, no typing.                    */
(function () {
  "use strict";
  window.LM = window.LM || {};

  /* [first hour, line] — each slot runs until the next one starts */
  const SLOTS = [
    [0,  "Burning the midnight oil?"],
    [5,  "Up early. What’s first?"],
    [8,  "Good morning. What can I help with?"],
    [12, "Midday already. What do you need?"],
    [14, "Good afternoon. What are we working on?"],
    [18, "Good evening. What’s on your mind?"],
    [21, "Winding down? I’m still here."]
  ];

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  let timer = null;
  let shown = "";

  function lineFor(date) {
    const h = (date || new Date()).getHours();
    let line = SLOTS[0][1];
    SLOTS.forEach(function (s) { if (h >= s[0]) line = s[1]; });
    return LM.i18n.t(line);
  }

  let lastEl = null;

  function play(el, force) {
    if (!el) return;
    lastEl = el;
    const text = lineFor();
    if (!force && text === shown) return;
    shown = text;
    clearTimeout(timer);

    el.setAttribute("aria-label", text);
    el.classList.remove("typing", "typed");

    if (reduce.matches) {
      el.innerHTML = '<span aria-hidden="true">' + LM.ui.escapeHtml(text) + "</span>";
      el.classList.add("typed");
      return;
    }

    /* words fade in one after another (no typing). Words come from
       Intl.Segmenter, so Thai, Chinese and Japanese still wrap between
       words; <wbr> marks a break where there's no space. */
    let n = 0;
    const words = [];
    LM.i18n.words(text).forEach(function (w) {
      /* a question mark stays on its word's line */
      if (words.length && /^[^\p{L}\p{N}\s]+$/u.test(w) && !/\s$/.test(words[words.length - 1])) words[words.length - 1] += w;
      else words.push(w);
    });
    el.innerHTML = '<span class="gt" aria-hidden="true">' + words.map(function (w) {
      if (/^\s+$/.test(w)) return " ";
      return '<span class="gt-w" style="animation-delay:' + (120 + 70 * n++) + 'ms">' + LM.ui.escapeHtml(w) + "</span><wbr>";
    }).join("") + "</span>";
    el.classList.add("typed");
  }

  /* the language pack loads after the page: show the line in it */
  document.addEventListener("lumina:i18n", function () {
    if (lastEl && lastEl.isConnected && lastEl.offsetParent !== null) play(lastEl, true);
  });

  /* "Hi Alex" above the line, once the account says who it is. Only a real
     name: the part of an email before the @ isn't one. */
  function hi() {
    const el = document.getElementById("welcome-hi");
    const name = LM.account && LM.account.state.realName;
    if (el) el.textContent = name ? LM.i18n.t("Hi {name}", { name: name.trim().split(/\s+/)[0] }) : "";
  }
  document.addEventListener("lumina:plan", hi);
  document.addEventListener("lumina:i18n", hi);

  LM.greeting = { play: play, lineFor: lineFor };
})();
