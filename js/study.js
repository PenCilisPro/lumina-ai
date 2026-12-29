/* Lumina AI — flashcards you flip and quizzes you tap, inside a reply.

   The model writes a plain fenced block and this turns it into cards:

     ```cards                        ```quiz
     Q: What does osmosis move?      Q: Which gas do plants take in?
     A: Water.                       [ ] Oxygen
                                     [x] Carbon dioxide
     Q: …                            Why: They use it to make sugar.
     ```                             ```

   Plain text on purpose: it survives formulas (JSON would eat their
   backslashes), small models get it right, and where cards can't be drawn
   (the iPhone apps, a copied reply) it still reads well. Whatever can't be
   read as a card is shown as ordinary text, never dropped.

   How far you got is kept while the page is open.
   ponytail: not saved across reloads; add it when people ask.            */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const KINDS = { cards: "cards", card: "cards", flashcards: "cards", flashcard: "cards", quiz: "quiz" };
  const decks = new Map();          /* id -> { kind, items, rest, st } */
  const MAX_ITEMS = 100;

  /* the front page has neither LM.ui nor LM.markdown: js/landing.js brings its own */
  const esc = function (s) { return (LM.ui || LM.plain).escapeHtml(s); };
  const t = function (s, vars) {
    if (LM.i18n) return LM.i18n.t(s, vars);
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars && k in vars ? vars[k] : m; });
  };
  const te = function (s, vars) { return esc(t(s, vars)); };
  const rich = function (s) { return (LM.markdown || LM.plain).lines(s); };

  /* ---------------- reading what the model wrote ---------------- */

  const LEAD = "^\\s*(?:[-*+]\\s+)?(?:\\d+[.)]\\s*)?\\**\\s*";
  const label = function (words) { return new RegExp(LEAD + "(?:" + words + ")\\s*\\d*\\s*\\**\\s*[:：]\\s*\\**\\s*(.*)$", "i"); };
  const IS_Q = label("Q|Question|Front|คำถาม|ถาม|ด้านหน้า");
  const IS_A = label("A|Answer|Back|คำตอบ|ตอบ|ด้านหลัง");
  const IS_KEY = label("Answer|Correct(?: answer| option)?|คำตอบ(?:ที่ถูก)?|เฉลย|ตอบ");
  const IS_WHY = label("Why|Because|Explanation|เพราะ(?:ว่า)?|เหตุผล|คำอธิบาย|อธิบาย");
  const BOX = /^\s*(?:[-*+]\s+)?\[\s*([xX✓✔]?)\s*\]\s*(.+)$/;
  const LETTER = /^\s*(?:[-*+]\s+)?\(?([A-Ha-h]|[กขคงจฉ])[.)]\s+(.+)$/;
  const HEADING = /^\s*#{1,6}\s+/;

  function indexOfLetter(c) {
    const th = "กขคงจฉ".indexOf(c);
    return th >= 0 ? th : c.toUpperCase().charCodeAt(0) - 65;
  }

  function readCards(text) {
    const items = [], rest = [];
    let cur = null, side = "";
    const end = function () {
      if (!cur) return;
      const q = cur.q.trim(), a = cur.a.trim();
      if (q && a) items.push({ q: q, a: a }); else rest.push(cur.raw.trim());
      cur = null; side = "";
    };
    text.split("\n").forEach(function (line) {
      const q = IS_Q.exec(line), a = !q && IS_A.exec(line);
      if (q) { end(); cur = { q: q[1], a: "", raw: line + "\n" }; side = "q"; return; }
      if (HEADING.test(line) || /^\s*-{3,}\s*$/.test(line)) { end(); if (HEADING.test(line)) rest.push(line); return; }
      if (!cur) { if (line.trim()) rest.push(line); return; }
      cur.raw += line + "\n";
      if (a && side === "q") { cur.a = a[1]; side = "a"; }
      else cur[side] += "\n" + line;
    });
    end();
    return { items: items.slice(0, MAX_ITEMS), rest: rest.join("\n") };
  }

  function readQuiz(text) {
    const items = [], rest = [];
    let cur = null, last = "";
    const end = function () {
      if (!cur) return;
      const right = cur.opts.filter(function (o) { return o.right; }).length;
      let at = cur.opts.findIndex(function (o) { return o.right; });
      if (!right && cur.key) {
        const k = /^\(?([A-Ha-h]|[กขคงจฉ])(?:[.)\s]|$)/.exec(cur.key);
        const same = function (o) { return o.text.trim().toLowerCase() === cur.key.trim().toLowerCase(); };
        at = cur.opts.findIndex(same);
        if (at < 0 && k) at = indexOfLetter(k[1]);
      }
      const q = cur.q.trim(), ok = q && cur.opts.length >= 2 && cur.opts.length <= 8 && right <= 1 && at >= 0 && at < cur.opts.length;
      if (ok) items.push({ q: q, opts: cur.opts.map(function (o) { return o.text.trim(); }), right: at, why: cur.why.trim() });
      else rest.push(cur.raw.trim());
      cur = null; last = "";
    };
    text.split("\n").forEach(function (line) {
      const q = IS_Q.exec(line);
      /* "2. Next question" with no label, once the one before has its options */
      const n = !q && (!cur || cur.opts.length) && !BOX.test(line) && /^\s*\**\d+[.)]\s*\**\s*(.+)$/.exec(line);
      if (q || n) { end(); cur = { q: (q || n)[1], opts: [], key: "", why: "", raw: line + "\n" }; last = "q"; return; }
      if (HEADING.test(line)) { end(); rest.push(line); return; }
      if (!cur) { if (line.trim()) rest.push(line); return; }
      cur.raw += line + "\n";
      const why = IS_WHY.exec(line), key = !why && IS_KEY.exec(line), box = !why && !key && BOX.exec(line), let_ = !why && !key && !box && LETTER.exec(line);
      if (why) { cur.why = why[1]; last = "why"; }
      else if (key) { cur.key = key[1].replace(/\*+/g, "").trim(); last = "key"; }
      else if (box) { const l = LETTER.exec(box[2]); cur.opts.push({ text: l ? l[2] : box[2], right: !!box[1] }); last = "opt"; }
      else if (let_) { cur.opts.push({ text: let_[2], right: false }); last = "opt"; }
      else if (!line.trim()) { if (last === "q") cur.q += "\n"; }
      else if (last === "opt") cur.opts[cur.opts.length - 1].text += " " + line.trim();
      else if (last === "why") cur.why += "\n" + line;
      else if (last === "q") cur.q += "\n" + line;
    });
    end();
    return { items: items.slice(0, MAX_ITEMS), rest: rest.join("\n") };
  }

  function read(kind, text) { return kind === "quiz" ? readQuiz(text) : readCards(text); }

  /* ---------------- drawing ---------------- */

  const ICON = {
    ok: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    no: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>'
  };

  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36) + s.length.toString(36);
  }
  function count(n) { return Array.from({ length: n }, function (_, i) { return i; }); }
  function start(deck, order) { deck.st = { order: order, at: 0, on: false, picked: -1, missed: [], all: false }; }

  /* letters like the exam's own: ก ข ค ง for Thai questions */
  function letter(i, q) { return (/[ก-ฮ]/.test(q) ? "กขคงจฉชซ" : "ABCDEFGH")[i]; }

  function btn(act, text, main, extra) {
    return '<button type="button" class="study-btn' + (main ? " is-main" : "") + '" data-study-act="' + act + '"' + (extra || "") + ">" + te(text[0], text[1]) + "</button>";
  }

  function head(deck, title) {
    const st = deck.st, n = st.order.length, done = st.at >= n;
    return '<div class="study-head"><span class="study-title">' + te(title) + "</span>" +
      (st.all || done ? "" : '<span class="study-count">' + (st.at + 1) + " / " + n + "</span>") +
      (deck.kind === "cards" ? '<button type="button" class="study-link" data-study-act="all">' + te(st.all ? "One at a time" : "Show all") + "</button>" : "") +
      "</div>" + (st.all ? "" : '<div class="study-bar" aria-hidden="true"><i style="width:' + Math.round(100 * Math.min(st.at, n) / n) + '%"></i></div>');
  }

  function endHtml(deck, line, list, again) {
    const missed = deck.st.missed;
    return '<div class="study-end"><p class="study-score" tabindex="-1" data-study-focus>' + line + "</p>" +
      (missed.length ? '<ul class="study-missed">' + missed.map(list).join("") + "</ul>" : "") + "</div>" +
      '<div class="study-actions">' + (missed.length ? btn("missed", [again, { n: missed.length }], true) : "") + btn("over", ["Start over"], !missed.length) + "</div>";
  }

  function cardActions(st) {
    return st.on
      ? btn("again", ["Again"], false) + btn("known", ["Got it"], true, " data-study-focus")
      : btn("flip", ["Show answer"], true, " data-study-focus");
  }

  function cardsHtml(deck) {
    const st = deck.st;
    if (st.all) {
      return head(deck, "Flashcards") + '<dl class="study-list">' + deck.items.map(function (c) {
        return "<div><dt>" + rich(c.q) + "</dt><dd>" + rich(c.a) + "</dd></div>";
      }).join("") + "</dl>";
    }
    if (st.at >= st.order.length) {
      return head(deck, "Flashcards") + endHtml(deck, te("You knew {n} of {m}.", { n: st.order.length - st.missed.length, m: st.order.length }), function (i) {
        return "<li><b>" + rich(deck.items[i].q) + "</b><span>" + rich(deck.items[i].a) + "</span></li>";
      }, "Practise the {n} you missed");
    }
    const c = deck.items[st.order[st.at]];
    return head(deck, "Flashcards") +
      '<div class="flip' + (st.on ? " is-on" : "") + '" data-study-act="flip"><div class="flip-in">' +
        '<div class="flip-face"' + (st.on ? ' aria-hidden="true"' : "") + "><div>" + rich(c.q) + "</div></div>" +
        '<div class="flip-face flip-back"' + (st.on ? "" : ' aria-hidden="true"') + "><div>" + rich(c.a) + "</div></div>" +
      "</div></div>" +
      '<div class="study-actions">' + cardActions(st) + "</div>";
  }

  function quizHtml(deck) {
    const st = deck.st;
    if (st.at >= st.order.length) {
      return head(deck, "Quiz") + endHtml(deck, te("You got {n} of {m} right.", { n: st.order.length - st.missed.length, m: st.order.length }), function (i) {
        const q = deck.items[i];
        return "<li><b>" + rich(q.q) + "</b><span>" + rich(q.opts[q.right]) + "</span></li>";
      }, "Try the {n} you missed again");
    }
    const q = deck.items[st.order[st.at]], done = st.picked >= 0, right = st.picked === q.right;
    return head(deck, "Quiz") + '<div class="study-q" id="study-q">' + rich(q.q) + "</div>" +
      '<div class="study-opts" role="group">' + q.opts.map(function (o, i) {
        const is = !done ? "" : i === q.right ? " is-right" : i === st.picked ? " is-wrong" : " is-off";
        const say = !done ? "" : i === q.right ? '<span class="study-sr">' + te("Right answer") + "</span>" : i === st.picked ? '<span class="study-sr">' + te("Your answer") + "</span>" : "";
        return '<button type="button" class="study-opt' + is + '" data-study-act="pick" data-i="' + i + '"' + (done ? ' aria-disabled="true"' : "") + ">" +
          '<span class="study-letter">' + (is === " is-right" ? ICON.ok : is === " is-wrong" ? ICON.no : letter(i, q.q)) + "</span><span>" + rich(o) + say + "</span></button>";
      }).join("") + "</div>" +
      (done ? '<div class="study-why" role="status"><strong class="' + (right ? "is-ok" : "is-no") + '">' + te(right ? "Correct" : "Not quite") + "</strong>" + (q.why ? " " + rich(q.why) : "") + "</div>" +
        '<div class="study-actions">' + btn("next", [st.at + 1 < st.order.length ? "Next question" : "See your score"], true, " data-study-focus") + "</div>" : "");
  }

  function inner(deck) { return deck.kind === "quiz" ? quizHtml(deck) : cardsHtml(deck); }

  /* a page with no scripts (a shared chat): answers open with a tap all the same */
  function still(kind, got) {
    return '<div class="study study-still">' + got.items.map(function (x, n) {
      return kind === "quiz"
        ? '<div class="study-item"><p>' + (n + 1) + ". " + rich(x.q) + "</p><ul>" + x.opts.map(function (o, i) { return "<li>" + letter(i, x.q) + ". " + rich(o) + "</li>"; }).join("") + "</ul>" +
          "<details><summary>" + te("Show answer") + "</summary>" + letter(x.right, x.q) + ". " + rich(x.opts[x.right]) + (x.why ? "<br>" + rich(x.why) : "") + "</details></div>"
        : '<details class="study-item"><summary>' + rich(x.q) + "</summary>" + rich(x.a) + "</details>";
    }).join("") + "</div>";
  }

  /* called by js/markdown.js for a ```cards or ```quiz block */
  function html(lang, text, coming) {
    const kind = KINDS[lang], got = read(kind, text);
    if (coming) {
      const n = got.items.length;
      return '<div class="study study-coming" role="status"><span class="thinking-dot"></span> ' +
        te(kind === "quiz" ? "Writing your quiz… {n} so far" : "Writing your flashcards… {n} so far", { n: n }) + "</div>";
    }
    const rest = got.rest.trim() ? LM.markdown.render(got.rest) : "";
    if (!got.items.length) return rest;
    if (typeof document === "undefined") return still(kind, got) + rest;
    const id = kind + hash(text);
    let deck = decks.get(id);
    if (!deck) {
      deck = { kind: kind, items: got.items, st: null };
      start(deck, count(got.items.length));
      decks.set(id, deck);
    }
    return '<div class="study is-' + kind + '" data-study="' + id + '" role="group" aria-label="' + te(kind === "quiz" ? "Quiz" : "Flashcards") + '">' + inner(deck) + "</div>" + rest;
  }

  /* ---------------- taps ---------------- */

  function act(deck, what, i) {
    const st = deck.st, now = st.order[st.at];
    if (what === "all") { st.all = !st.all; return true; }
    if (what === "over") { start(deck, count(deck.items.length)); return true; }
    if (what === "missed") { start(deck, st.missed.slice()); return true; }
    if (st.all || st.at >= st.order.length) return false;
    if (deck.kind === "quiz") {
      if (what === "pick" && st.picked < 0 && i >= 0 && i < deck.items[now].opts.length) {
        st.picked = i;
        if (i !== deck.items[now].right) st.missed.push(now);
        return true;
      }
      if (what === "next" && st.picked >= 0) { st.at++; st.picked = -1; return true; }
      return false;
    }
    if (what === "flip") { st.on = !st.on; return true; }
    if ((what === "again" || what === "known") && st.on) {
      if (what === "again") st.missed.push(now);
      st.at++; st.on = false;
      return true;
    }
    return false;
  }

  function onClick(e) {
    const hit = e.target.closest && e.target.closest("[data-study-act]");
    const box = hit && hit.closest("[data-study]");
    const deck = box && decks.get(box.dataset.study);
    if (!deck) return;
    /* a link on a card, or selecting its words, isn't a flip */
    if (hit.classList.contains("flip") && (e.target.closest("a") || String(window.getSelection && window.getSelection()).trim())) return;
    const what = hit.dataset.studyAct;
    if (!act(deck, what, parseInt(hit.dataset.i, 10))) return;
    document.querySelectorAll('[data-study="' + box.dataset.study + '"]').forEach(function (el) {
      const flip = what === "flip" && el.querySelector(".flip");
      if (flip) {          /* turned in place, so it can be seen turning */
        flip.classList.toggle("is-on", deck.st.on);
        const f = flip.querySelectorAll(".flip-face");
        f[0].toggleAttribute("aria-hidden", false); f[1].toggleAttribute("aria-hidden", false);
        f[deck.st.on ? 0 : 1].setAttribute("aria-hidden", "true");
        el.querySelector(".study-actions").innerHTML = cardActions(deck.st);
      } else el.innerHTML = inner(deck);
    });
    const next = box.querySelector("[data-study-focus]");
    if (next) next.focus({ preventScroll: true });
    if (deck.kind === "quiz" && next && next.scrollIntoView) next.scrollIntoView({ block: "nearest" });
  }
  if (typeof document !== "undefined") document.addEventListener("click", onClick);

  /* ---------------- asking for them ---------------- */

  const ASKS = /flash\s?-?cards?|\bquiz|\btest me\b|practice test|multiple.choice|แฟลช\s?-?การ์ด|บัตรคำ|การ์ด(?:คำ|ทบทวน|ท่อง|ช่วยจำ)|ควิซ|แบบทดสอบ|ข้อสอบ|ปรนัย|ทดสอบ(?:ฉัน|ผม|หนู|เรา)/i;
  const PROMPTS = { cards: "Make flashcards about", quiz: "Quiz me on" };

  /* the format, told to the model only when it's needed: the latest message
     asks for cards or a quiz, or the chat already has some */
  function promptFor(messages) {
    const mine = (messages || []).filter(function (m) { return m.role === "user"; }).pop();
    const said = String(mine && mine.content || "");
    const low = said.toLowerCase();
    const asks = ASKS.test(said) || [PROMPTS.cards, PROMPTS.quiz, "Make flashcards from this file", "Quiz me on this file", "Flashcards", "Quiz"].some(function (k) { return low.indexOf(t(k).toLowerCase()) >= 0; }) ||
      (messages || []).slice(-6).some(function (m) { return m.role === "assistant" && /```(?:cards|quiz)\b/.test(m.content || ""); });
    if (!asks) return "";
    return "Lumina turns the two blocks below into flashcards the user can flip and a quiz they can tap. " +
      "When the user wants flashcards, write them like this, with an empty line between cards:\n" +
      "```cards\nQ: the question\nA: the answer, at most two sentences\n```\n" +
      "When the user wants a quiz or a practice test, write it like this, with an empty line between questions:\n" +
      "```quiz\nQ: the question\n[ ] a wrong option\n[x] the right option\n[ ] a wrong option\n[ ] a wrong option\nWhy: one sentence on why it is right\n```\n" +
      "Mark exactly one option with [x], and don't always put it in the same place. Keep the labels Q:, A:, [ ], [x] and Why: exactly as shown and write everything else in the user's language. " +
      "Write 10 unless they ask for another number. Use only facts that are in their material or that you are sure of. " +
      "Outside the block write at most one short sentence, and never repeat the answers there. " +
      "If they want to be asked one question at a time in the chat, or want something else, don't use a block.";
  }

  LM.study = {
    is: function (lang) { return Object.prototype.hasOwnProperty.call(KINDS, lang); },
    html: html, promptFor: promptFor, PROMPTS: PROMPTS,
    _read: read, _act: act, _decks: decks
  };
})();
