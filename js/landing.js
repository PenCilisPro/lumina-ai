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

  /* ---------------- try it: one question, and three flashcards ---------------- */
  var OK = '<svg class="icon stroke" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  var NO = '<svg class="icon stroke" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  var opts = all(".stage-try .study-opt");
  opts.forEach(function (b) {
    b.addEventListener("click", function () {
      if (b.getAttribute("aria-disabled")) return;
      var right = b.dataset.try === "right";
      opts.forEach(function (o) {
        var good = o.dataset.try === "right";
        o.setAttribute("aria-disabled", "true");
        o.classList.add(good ? "is-right" : o === b ? "is-wrong" : "is-off");
        if (good || o === b) o.querySelector(".study-letter").innerHTML = good ? OK : NO;
      });
      var why = document.querySelector(".stage-try .study-why");
      var word = document.createElement("strong");
      word.textContent = right ? why.dataset.ok : why.dataset.no;
      why.textContent = " " + why.dataset.why;
      why.insertBefore(word, why.firstChild);
    });
  });

  var deck = $("cards");
  if (deck) (function () {
    var cards = all("template[data-card]", deck).map(function (t) {
      return [t.content.querySelector("b").textContent, t.content.querySelector("i").textContent];
    });
    var at = 0, on = false;
    var flip = deck.querySelector(".flip"), faces = all(".flip-face", deck), btn = deck.querySelector(".study-btn");
    function turn() {
      if (!on) on = true;
      else {
        on = false;
        at = (at + 1) % cards.length;
        faces[0].firstChild.textContent = cards[at][0];
        /* the old answer is still turning away: change it once it can't be seen */
        setTimeout(function () { faces[1].firstChild.textContent = cards[at][1]; }, 220);
        deck.querySelector(".study-count").textContent = at + 1 + " / " + cards.length;
      }
      flip.classList.toggle("is-on", on);
      faces[on ? 0 : 1].setAttribute("aria-hidden", "true");
      faces[on ? 1 : 0].removeAttribute("aria-hidden");
      btn.textContent = on ? deck.dataset.next : deck.dataset.show;
    }
    flip.addEventListener("click", turn);
    btn.addEventListener("click", turn);
  })();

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
