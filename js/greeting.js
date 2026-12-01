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
    return line;
  }

  function play(el, force) {
    if (!el) return;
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

    /* words stay unbreakable so wrapping matches the final line exactly */
    const chars = [];
    el.innerHTML = '<span class="gt" aria-hidden="true">' + text.split(" ").map(function (w) {
      return '<span class="gt-w">' + Array.from(w).map(function (c) {
        return '<span class="gt-c">' + LM.ui.escapeHtml(c) + "</span>";
      }).join("") + "</span>";
    }).join(" ") + '<span class="gt-caret"></span></span>';
    el.querySelectorAll(".gt-c").forEach(function (c) { chars.push(c); });
    const caret = el.querySelector(".gt-caret");
    chars[0].before(caret);
    el.classList.add("typing");

    let i = 0;
    function step() {
      if (!el.isConnected) return;
      const c = chars[i];
      c.classList.add("on");
      c.after(caret);
      i++;
      if (i >= chars.length) {
        el.classList.remove("typing");
        el.classList.add("typed");
        return;
      }
      /* human cadence: quick letters, a breath after punctuation and spaces */
      const prev = c.textContent;
      let d = 34 + Math.random() * 26;
      if (/[.?!]/.test(prev)) d += 220;
      else if (prev === ",") d += 120;
      else if (!c.nextSibling || c.nextSibling === caret) d += 40; /* end of a word */
      timer = setTimeout(step, d);
    }
    timer = setTimeout(step, 260);
  }

  LM.greeting = { play: play, lineFor: lineFor };
})();
