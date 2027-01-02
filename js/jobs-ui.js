/* Lumina AI — interviews and checklists on the page.

   js/jobs.js reads them out of a reply; this draws them and takes the taps.
   The same two cards are used in the chat, in Lumina Code and by Lumina Bot:

     LM.jobsUI.read(msg, messages)   what js/jobs.js says about this reply
     LM.jobsUI.ask(id, list, open)   the questions; open: still to be answered
     LM.jobsUI.steps(steps, o)       the checklist; o: { live, keep }
     LM.jobsUI.onClick(e, host)      -> true when the tap was for a card
        host.send(text)              your answers, as a message of yours
        host.keep(steps, left, text) "Keep going" with what is left
     LM.jobsUI.prompt(el, list)      for a tool that waits: -> your answers,
                                     or null when you skipped them

   What you picked is kept while the page is open, so a card drawn again
   still has it. */
(function () {
  "use strict";
  window.LM = window.LM || {};
  const J = LM.jobs;
  const esc = function (s) { return LM.ui.escapeHtml(s); };
  const t = function (s, v) { return LM.i18n ? LM.i18n.t(s, v) : s.replace(/\{(\w+)\}/g, function (m, k) { return v && k in v ? v[k] : m; }); };
  const te = function (s, v) { return esc(t(s, v)); };
  const SVG = function (d, w) { return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 2.4) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>"; };
  const TICK = SVG('<path d="M20 6 9 17l-5-5"/>');

  const open = new Map();           /* id -> { list, at, picks: [[index]], own: [""] } */
  const seen = new WeakMap();

  /* asked for on every redraw of a long reply: read again only when it changed */
  function read(msg, messages) {
    const raw = msg.raw && !msg.agent ? msg.raw : msg.content || "";
    const o = { live: !!msg.streaming, broken: !!(msg.stopped || msg.cut || msg.error) };
    const k = [raw.length, o.live, o.broken].join("|"), was = seen.get(msg);
    if (was && was.k === k) return was.r;
    const r = J.read(raw, o);
    if (r.steps && messages) {
      const at = messages.indexOf(msg);
      r.steps = J.withEarlier(r.steps, messages.slice(Math.max(0, (at < 0 ? messages.length : at) - 12), at < 0 ? undefined : at)
        .filter(function (m) { return m.role === "assistant"; }).map(function (m) { return { raw: m.raw || m.content, broken: !!(m.stopped || m.cut || m.error) }; }));
    }
    seen.set(msg, { k: k, r: r });
    return r;
  }

  /* ---------------- the questions ---------------- */

  function stateOf(id, list) {
    let st = open.get(id);
    if (!st || st.list.length !== list.length) {
      st = { list: list, at: 0, picks: list.map(function () { return []; }), own: list.map(function () { return ""; }) };
      open.set(id, st);
    }
    return st;
  }
  function picked(st, i) {
    const own = st.own[i].trim();
    return st.picks[i].map(function (n) { return st.list[i].options[n].text; }).concat(own ? [own] : []);
  }

  function askInner(st) {
    const n = st.list.length, x = st.list[st.at], mine = st.picks[st.at], last = st.at === n - 1;
    return '<div class="jobs-head"><span class="jobs-count">' + (n > 1 ? te("Question {n} of {total}", { n: st.at + 1, total: n }) : te("One question")) + "</span>" +
      '<button type="button" class="jobs-link" data-jobs="skip">' + te("Skip questions") + "</button></div>" +
      '<p class="jobs-q" tabindex="-1">' + esc(x.q) + (x.many ? " <small>" + te("Pick any") + "</small>" : "") + "</p>" +
      (x.options.length ? '<div class="jobs-opts" role="' + (x.many ? "group" : "radiogroup") + '" aria-label="' + esc(x.q) + '">' + x.options.map(function (o, i) {
        const on = mine.indexOf(i) >= 0;
        return '<button type="button" class="jobs-opt' + (on ? " is-on" : "") + (x.many ? " is-many" : "") + '" role="' + (x.many ? "checkbox" : "radio") + '" aria-checked="' + on + '" data-jobs="pick" data-i="' + i + '">' +
          '<span class="jobs-box">' + (on ? TICK : "") + "</span><span><b>" + esc(o.text) + "</b>" + (o.note ? "<small>" + esc(o.note) + "</small>" : "") + "</span></button>";
      }).join("") + "</div>" : "") +
      '<input type="text" class="jobs-own" maxlength="300" autocomplete="off" enterkeyhint="' + (last ? "send" : "next") + '" placeholder="' + te(x.options.length ? "Or type your own answer" : "Type your answer") + '" aria-label="' + te("Your own answer") + '" value="' + esc(st.own[st.at]) + '">' +
      '<div class="jobs-foot">' + (st.at ? '<button type="button" class="jobs-btn" data-jobs="back">' + te("Back") + "</button>" : "") +
        '<button type="button" class="jobs-btn is-main" data-jobs="next"' + (picked(st, st.at).length ? "" : " disabled") + ">" + te(last ? "Send answers" : "Next") + "</button></div>";
  }

  function ask(id, list, still) {
    if (!still) return '<div class="jobs jobs-asked">' + TICK + "<span>" + (list.length === 1 ? te("Asked 1 question") : te("Asked {n} questions", { n: list.length })) + "</span></div>";
    return '<div class="jobs jobs-ask" data-jobs-ask="' + esc(id) + '">' + askInner(stateOf(id, list)) + "</div>";
  }

  /* -> what to do next: "draw" | "send" | "skip" | "" */
  function act(st, what, i) {
    const x = st.list[st.at], mine = st.picks[st.at], last = st.at === st.list.length - 1;
    if (what === "skip") return "skip";
    if (what === "back") { if (st.at) st.at--; return "draw"; }
    if (what === "next") { if (!picked(st, st.at).length) return ""; if (last) return "send"; st.at++; return "draw"; }
    if (what === "pick" && i >= 0 && i < x.options.length) {
      const k = mine.indexOf(i);
      if (x.many) { if (k >= 0) mine.splice(k, 1); else mine.push(i); mine.sort(function (a, b) { return a - b; }); return "draw"; }
      st.picks[st.at] = [i];
      st.own[st.at] = "";
      if (!last) st.at++;          /* one answer is enough: on to the next question */
      return "draw";
    }
    return "";
  }

  function answersOf(st) { return J.answers(st.list, st.list.map(function (x, i) { return picked(st, i); })); }
  const SKIPPED = function () { return t("Skip the questions and use your best guess."); };

  function go(box, st, what, i, done) {
    const moved = st.at, next = act(st, what, i);
    if (next === "draw") {
      box.innerHTML = askInner(st);
      const f = st.at !== moved ? box.querySelector(".jobs-q") : box.querySelector('[data-jobs="pick"][data-i="' + i + '"]');
      if (f) f.focus({ preventScroll: true });
      if (st.at !== moved && box.scrollIntoView) box.scrollIntoView({ block: "nearest" });
    } else if (next === "send" || next === "skip") done(next === "send" ? answersOf(st) : null);
  }

  function boxOf(e) {
    const box = e.target.closest && e.target.closest("[data-jobs-ask]");
    return box && open.has(box.dataset.jobsAsk) ? { box: box, id: box.dataset.jobsAsk, st: open.get(box.dataset.jobsAsk) } : null;
  }
  const waiting = new Map();        /* id -> finish(answers), for prompt() */
  function finish(hit, text, host) {
    const w = waiting.get(hit.id);
    if (w) { w(text); return; }
    open.delete(hit.id);
    if (host) host.send(text === null ? SKIPPED() : text);
  }

  function onClick(e, host) {
    const b = e.target.closest && e.target.closest("[data-jobs]");
    if (!b) return false;
    const hit = boxOf(e);
    if (hit) { go(hit.box, hit.st, b.dataset.jobs, parseInt(b.dataset.i, 10), function (text) { finish(hit, text, host); }); return true; }
    if (b.dataset.jobs === "keep") {
      const steps = JSON.parse(b.dataset.steps), left = JSON.parse(b.dataset.left);
      host.keep(steps, left, t("Keep going: {parts}", { parts: left.map(function (n) { return steps[n - 1]; }).join(", ") }));
      return true;
    }
    return false;
  }

  /* typing your own answer, and Enter, wherever the card is */
  document.addEventListener("input", function (e) {
    const hit = e.target.classList && e.target.classList.contains("jobs-own") && boxOf(e);
    if (!hit) return;
    hit.st.own[hit.st.at] = e.target.value;
    if (!hit.st.list[hit.st.at].many && e.target.value.trim() && hit.st.picks[hit.st.at].length) {
      hit.st.picks[hit.st.at] = [];
      hit.box.querySelectorAll(".jobs-opt").forEach(function (o) { o.classList.remove("is-on"); o.setAttribute("aria-checked", "false"); o.querySelector(".jobs-box").innerHTML = ""; });
    }
    hit.box.querySelector('[data-jobs="next"]').disabled = !picked(hit.st, hit.st.at).length;
  });
  document.addEventListener("keydown", function (e) {
    if (!e.target.classList) return;
    if (e.target.classList.contains("jobs-own") && e.key === "Enter" && !e.isComposing) {
      const hit = boxOf(e);
      if (!hit) return;
      e.preventDefault();
      hit.box.querySelector('[data-jobs="next"]').click();
    } else if (e.target.classList.contains("jobs-opt") && /^Arrow(Up|Down)$/.test(e.key)) {
      const all = Array.from(e.target.parentElement.children), to = all[(all.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length];
      e.preventDefault();
      to.focus();
    }
  });

  /* a tool is waiting for the answers (js/agent.js). -> { promise, cancel } */
  function prompt(el, list) {
    const id = "p" + LM.ui.uid(), box = document.createElement("div");
    box.innerHTML = ask(id, list, true);
    el.appendChild(box);
    box.addEventListener("click", function (e) { e.stopPropagation(); onClick(e, null); });
    if (box.scrollIntoView) box.scrollIntoView({ block: "end" });
    const first = box.querySelector(".jobs-opt, .jobs-own");
    if (first) first.focus({ preventScroll: true });
    let end;
    const promise = new Promise(function (r) { end = r; });
    waiting.set(id, function (text) { waiting.delete(id); open.delete(id); box.remove(); end(text); });
    return { promise: promise, cancel: function () { const w = waiting.get(id); if (w) w(undefined); } };
  }

  /* ---------------- the checklist ---------------- */

  const SAY = { done: "Done", now: "Doing now", todo: "Not done yet" };
  function steps(list, o) {
    o = o || {};
    const open_ = J.left(list), done = list.length - open_.length;
    const left = list.map(function (x, i) { return x.state === "done" ? 0 : i + 1; }).filter(Boolean);
    return '<div class="jobs jobs-steps' + (o.live ? " is-live" : "") + '">' +
      '<div class="jobs-head"><span class="jobs-title">' + te("Checklist") + '</span><span class="jobs-count"' + (o.live ? ' role="status"' : "") + ">" +
        (open_.length ? te("{n} of {total} done", { n: done, total: list.length }) : te("All done")) + "</span></div>" +
      "<ul>" + list.map(function (x) {
        const now = x.state === "now" && o.live, st = x.state === "done" ? "done" : now ? "now" : "todo";
        return '<li class="is-' + st + '"><span class="jobs-tick">' + (st === "done" ? TICK : "") + '</span><span>' + esc(x.title) + '<span class="jobs-sr"> · ' + te(SAY[st]) + "</span></span></li>";
      }).join("") + "</ul>" +
      (o.keep && open_.length && !o.live ? '<div class="jobs-foot"><button type="button" class="jobs-btn" data-jobs="keep" data-steps="' + esc(JSON.stringify(list.map(function (x) { return x.title; }))) + '" data-left="' + esc(JSON.stringify(left)) + '">' + te("Keep going") + "</button></div>" : "") +
      "</div>";
  }

  /* both cards for one reply. last: nothing was said after it */
  function cards(id, r, o) {
    return (r.asking ? '<div class="jobs jobs-asked" role="status"><span class="thinking-dot"></span> ' + te("Writing a few questions…") + "</div>" : "") +
      (r.ask ? ask(id, r.ask, o.last) : "") +
      (r.steps ? steps(r.steps, { live: o.live, keep: o.last }) : "");
  }

  LM.jobsUI = { read: read, cards: cards, ask: ask, steps: steps, onClick: onClick, prompt: prompt, _act: act, _open: open };
})();
