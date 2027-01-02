/* Lumina AI — interviews and checklists, the part without a screen.

   Before a job that depends on things only you know, Lumina asks a few
   questions you tap. A long job shows a checklist of what is done and what is
   left. Both are plain blocks in the reply (server/jobs.js decides which):

     ```ask                              ```steps
     Q: Who is coming?                   - Choose the area to stay
     - Just me                           - Plan day 1
     - Friends: slower mornings          - Add up the budget
                                         ```
     Q: What matters most? (pick any)    [[step 1]]
     - Food                              … the work of step 1 …
     - Nature                            [[step 2]]
     ```                                 …

   This file reads them. A step is ticked by what was written, never by the
   model saying so: its work has to be there, and either the next step has
   begun or the reply has ended by itself. Stopped, cut off or failed: the
   step it was on stays open.

   Lumina Code's agent works with tools instead, and its steps are ticked by
   what ran (`list` below).

   Used by the page (js/jobs-ui.js draws it), the desktop app, the `lumina`
   command and the tests. The iPhone apps have the same rules in Jobs.swift;
   test/jobs.json holds the examples both are checked with.               */
(function (root) {
  "use strict";

  const MAX_STEPS = 12, MAX_QUESTIONS = 6, MAX_OPTIONS = 6;
  /* a number the model may write in the person's language */
  const MARK = /[ \t]*(?:\*\*|#{1,6}[ \t]+)?\[\[\s*(?:step|ขั้น(?:ตอน)?(?:ที่)?)\s*[:#]?\s*(\d{1,2})\s*\]\](?:\*\*)?[ \t]*:?/gi;
  const TAIL = /\n?[ \t]*(?:\*\*|#{1,6}[ \t]+)?\[(?:\[[^\]\n]{0,24}\]?)?$/;     /* "[[ste": a marker still arriving */
  const FENCE = /(?:^|\n)[ \t]*`{1,3}(?:as?k?|st?e?p?s?)?$/;     /* "```ste": a block still arriving */
  const LEFTOVER = /<\/?(?:function|tool_call|tool_response|parameter)[^>\n]*>/g;  /* some models end a block with these */

  const clean = function (s) { return String(s || "").replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim(); };
  const key = function (s) { return clean(s).toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim(); };

  /* the first ```name block. -> { before, body, after, closed } or null */
  function block(raw, name) {
    const m = new RegExp("(^|\\n)[ \\t]*```[ \\t]*" + name + "[ \\t]*(?=\\n|$)", "i").exec(raw);
    if (!m) return null;
    const from = m.index + m[0].length, rest = raw.slice(from), end = /\n[ \t]*```[ \t]*(?=\n|$)/.exec(rest);
    return { before: raw.slice(0, m.index), body: end ? rest.slice(0, end.index) : rest, after: end ? rest.slice(end.index + end[0].length) : "", closed: !!end };
  }

  /* ---------------- questions ---------------- */

  const IS_Q = /^\s*(?:[-*]\s+)?(?:\d+[.)]\s*)?\**\s*(?:Q|Question|คำถาม)\s*\d*\s*\**\s*[:：.]\s*\**\s*(.+)$/i;
  const MANY = /\s*[([（]\s*(?:pick|choose|select|tick)\s+(?:any|all|one or more|multiple|as many|several|up to)[^)\]）]*[)\]）]|\s*[([（]\s*(?:multiple choice|เลือกได้(?:หลาย|มากกว่า)[^)\]）]*)[)\]）]/i;
  const OPTION = /^\s*(?:[-*•]|\d+[.)]|[A-Ha-h][.)])\s+(?:\[[ xX]?\]\s*)?(.+)$/;
  const OTHER = /^(?:others?|something else|อื่น ?ๆ)(?![\p{L}\p{M}]).{0,40}$/iu;

  function option(s) {
    s = clean(s);
    const m = /^(.{1,60}?)\s*(?:[:：]|\s[–—-])\s+(.+)$/.exec(s);
    return m ? { text: m[1].trim(), note: m[2].trim() } : { text: s, note: "" };
  }

  /* -> [{ q, many, options: [{ text, note }] }] */
  function questions(body) {
    const out = [];
    let cur = null;
    String(body || "").replace(LEFTOVER, "").split("\n").forEach(function (line) {
      const q = IS_Q.exec(line);
      if (q) { cur = { q: clean(q[1].replace(MANY, "")), many: MANY.test(q[1]), options: [] }; out.push(cur); return; }
      const o = cur && OPTION.exec(line);
      if (!o || !clean(o[1])) { if (cur && !cur.options.length && MANY.test(line)) cur.many = true; return; }
      const x = option(o[1]);
      /* the box for your own words is always there */
      if (!OTHER.test(x.text) && cur.options.length < MAX_OPTIONS && !cur.options.some(function (y) { return key(y.text) === key(x.text); })) cur.options.push(x);
    });
    return out.filter(function (x) { return x.q; }).slice(0, MAX_QUESTIONS);
  }

  /* what goes back as your message: a line for each question.
     picks: [[text, …], …] in the questions' order */
  function answers(list, picks) {
    return list.map(function (x, i) { return [x.q, (picks[i] || []).join(", ")]; })
      .filter(function (x) { return x[1]; })
      .map(function (x) { return x[0] + " → " + x[1]; }).join("\n");
  }

  /* the same questions as a block (server/jobs.js writes the reply with it) */
  function write(intro, list) {
    return (intro ? intro + "\n\n" : "") + "```ask\n" + list.map(function (x) {
      return "Q: " + x.q + (x.many ? " (pick any)" : "") + "\n" + x.options.map(function (o) { return "- " + o.text + (o.note ? ": " + o.note : ""); }).join("\n");
    }).join("\n\n") + "\n```";
  }

  /* ---------------- steps ---------------- */

  function titles(body) {
    return String(body || "").replace(LEFTOVER, "").split("\n").map(function (line) {
      const m = /^\s*(?:[-*•]|\d+[.)])\s+(?:\[[ xX]?\]\s*)?(.+)$/.exec(line);
      return m ? clean(m[1].replace(MARK, "")).slice(0, 120) : "";
    }).filter(Boolean).slice(0, MAX_STEPS);
  }

  /* the titles of the checklist a reply began with, or null */
  function stepsIn(raw) {
    const s = block(String(raw || ""), "steps"), list = s ? titles(s.body) : [];
    return list.length > 1 ? list : null;
  }

  /* is there work in it, not only a heading? */
  function hasWork(text) {
    const body = text.split("\n").filter(function (l) { return !/^\s*(?:#{1,6}\s.*|\*\*[^*]+\*\*:?|[-*_]{3,})\s*$/.test(l); }).join(" ");
    return /```/.test(text) || /\[\[\s*(?:file|work)\s*:/i.test(text) || (body.match(/[\p{L}\p{N}]/gu) || []).length >= 12;
  }

  /* raw: the whole reply as it was written.
     o.live: still being written    o.broken: stopped, cut short or failed
     -> { text, ask, asking, steps }
        text    without the blocks and the markers
        ask     the questions, or null; asking: they're still arriving
        steps   [{ title, state: "done" | "now" | "todo" }], or null        */
  function read(raw, o) {
    o = o || {};
    raw = String(raw == null ? "" : raw);
    const out = { text: raw, ask: null, asking: false, steps: null };
    if (raw.indexOf("```") < 0 && raw.indexOf("[[") < 0) { if (o.live) out.text = raw.replace(FENCE, ""); return out; }

    const a = block(raw, "ask");
    if (a) {
      if (o.live && !a.closed) { out.text = a.before.trim(); out.asking = true; return out; }
      const q = questions(a.body), after = a.after.replace(LEFTOVER, "").trim();
      if (q.length) {
        out.ask = q;
        /* a reply stops here; only real content after it is still shown */
        out.text = [a.before.trim(), after.length > 200 ? after : ""].filter(Boolean).join("\n\n");
        return out;
      }
      /* nothing in it reads as a question: plain text, not an empty card */
      raw = out.text = [a.before.trim(), a.body.trim(), after].filter(Boolean).join("\n\n");
    }

    const s = block(raw, "steps"), list = s ? titles(s.body) : [];
    if (s && !s.closed && o.live) { out.text = s.before.trim(); if (list.length > 1) out.steps = list.map(function (t, i) { return { title: t, state: i ? "todo" : "now" }; }); return out; }
    const work = s ? s.before.replace(/\s+$/, "") + (s.before.trim() ? "\n\n" : "") + s.after.replace(/^\s+/, "") : raw;

    /* where each step begins, in the text without the markers */
    const marks = [];
    let text = "", last = 0, m;
    MARK.lastIndex = 0;
    while ((m = MARK.exec(work))) {
      text += work.slice(last, m.index);
      marks.push({ n: +m[1], at: text.length });
      last = m.index + m[0].length;
    }
    text += work.slice(last);
    if (o.live) text = text.replace(TAIL, "").replace(FENCE, "");
    out.text = (marks.length || s ? text.replace(/\n{3,}/g, "\n\n") : text).trim();
    if (list.length < 2) { if (s && list.length) out.text = text.trim(); return out; }

    const ended = !o.live && !o.broken, done = {};
    let now = 0;
    /* the last markers stand together when what's left comes in one piece
       (a page in one file): that piece is the work of all of them */
    let run = marks.length - 1;
    while (run > 0 && !text.slice(marks[run - 1].at, marks[run].at).trim()) run--;
    marks.forEach(function (x, i) {
      if (x.n < 1 || x.n > list.length) return;
      const next = i < run ? marks[i + 1] : null;
      if (hasWork(text.slice(next ? x.at : marks[marks.length - 1].at, next ? next.at : undefined)) && (next || ended)) done[x.n] = true;
      if (!next && o.live && !now) now = x.n;
    });
    if (!marks.length) {
      /* no markers at all: a step counts when its own heading is there with work under it */
      const parts = text.split(/\n(?=\s*(?:#{1,6}\s|\*\*[^*\n]+\*\*:?\s*$))/m);
      list.forEach(function (t, i) {
        const k = key(t), at = parts.findIndex(function (p) { const h = key(p.trim().split("\n")[0]); return h && (h.indexOf(k) >= 0 || (h.length > 5 && k.indexOf(h) >= 0)); });
        if (at >= 0 && hasWork(parts[at]) && (at < parts.length - 1 || ended)) done[i + 1] = true;
      });
      if (!o.live && !Object.keys(done).length) return out;      /* nothing to go by: no list is better than a wrong one */
    }
    if (o.live && !now) now = list.findIndex(function (t, i) { return !done[i + 1]; }) + 1;
    out.steps = list.map(function (t, i) { return { title: t, state: done[i + 1] && now !== i + 1 ? "done" : now === i + 1 ? "now" : "todo" }; });
    return out;
  }

  /* "Keep going" starts a new reply with the same list: what earlier replies
     finished stays ticked. before: [{ raw, broken } or { steps }], oldest first */
  function withEarlier(steps, before) {
    if (!steps) return steps;
    const had = {};
    (before || []).forEach(function (b) {
      if (!b || (!b.steps && String(b.raw || "").indexOf("```") < 0)) return;
      const r = b.steps ? b : read(b.raw, { broken: b.broken });
      const same = r.steps && r.steps.filter(function (x) { return steps.some(function (y) { return key(y.title) === key(x.title); }); }).length;
      if (same && same * 2 >= steps.length) r.steps.forEach(function (x) { if (x.state === "done") had[key(x.title)] = true; });
    });
    /* the one that looked current only because nothing came before it */
    let moved = false;
    const out = steps.map(function (x) {
      if (x.state !== "done" && had[key(x.title)]) { if (x.state === "now") moved = true; return { title: x.title, state: "done" }; }
      return x;
    });
    if (moved) { const i = out.findIndex(function (x) { return x.state === "todo"; }); if (i >= 0) out[i] = { title: out[i].title, state: "now" }; }
    return out;
  }

  const left = function (steps) { return (steps || []).filter(function (x) { return x.state !== "done"; }); };

  /* for copying, sharing, reading aloud and lock screens: no blocks, no markers */
  function plain(raw) {
    const r = read(raw);
    if (!r.ask) return r.text;
    return [r.text, r.ask.map(function (x) {
      return x.q + (x.options.length ? "\n" + x.options.map(function (o) { return "- " + o.text + (o.note ? ": " + o.note : ""); }).join("\n") : "");
    }).join("\n\n")].filter(Boolean).join("\n\n");
  }

  /* ---------------- Lumina Code: steps ticked by what ran ----------------
     The agent keeps its list with a tool. It says which steps it finished;
     each new tick needs something that really ran and worked since the last
     one, or it stays open and the model is told so.

       const l = list();
       l.ran(true)                    a tool call worked (false: it failed)
       l.set([{ title, status }])     -> what the model reads back
       l.end(ok)                      the turn is over
       l.steps()                      [{ title, state }] or null            */
  function list(saved) {
    let items = (saved || []).map(function (x) { return { title: x.title, state: x.state === "done" ? "done" : "todo" }; });
    let worked = 0, failed = false, claimed = "";
    return {
      ran: function (ok) { if (ok) worked++; failed = !ok; },
      set: function (steps) {
        const was = items, refused = [];
        const want = (Array.isArray(steps) ? steps : []).map(function (x) {
          if (typeof x === "string") x = { title: x };
          const st = String(x && (x.status || x.state) || "").toLowerCase();
          return { title: clean(x && (x.title || x.step || x.content || x.text)).slice(0, 120), state: /^(done|complete|completed|finished)$/.test(st) ? "done" : /^(now|in[_ -]?progress|doing|active|current)$/.test(st) ? "now" : "todo" };
        }).filter(function (x) { return x.title; }).slice(0, MAX_STEPS);
        if (want.length < 2) return "Error: give 2 to " + MAX_STEPS + " steps, each with a title and a status (todo, now or done).";
        let now = false;
        claimed = "";
        items = want.map(function (x) {
          const old = was.find(function (y) { return key(y.title) === key(x.title); });
          if (old && old.state === "done") return { title: x.title, state: "done" };
          if (x.state === "done") {
            if (worked > 0) { worked--; return { title: x.title, state: "done" }; }
            refused.push(x.title);
            claimed = x.title;
            x.state = now ? "todo" : "now";
          }
          if (x.state === "now") { if (now) x.state = "todo"; now = true; }
          return { title: x.title, state: x.state };
        });
        if (!now) { const i = items.findIndex(function (x) { return x.state === "todo"; }); if (i >= 0) items[i].state = "now"; }
        worked = 0;
        const open = left(items).length;
        return (refused.length ? "Not ticked: " + refused.join("; ") + ". Nothing has run for " + (refused.length > 1 ? "them" : "it") + " since the last update" + (failed ? " except a call that failed" : "") + ". Do the work with your tools first, then tick it. " : "") +
          (open ? "The user sees the list: " + (items.length - open) + " of " + items.length + " done. Carry on with the next step." : "The user sees that every step is done. Finish with a short summary.");
      },
      /* the last step can be the answer itself ("Explain what changed"): it is
         done when the model said so, or it was the only one left, and the turn
         ended with an answer. Anything else open stays open. */
      end: function (ok) {
        const open = left(items);
        if (ok && open.length === 1 && !failed && (worked > 0 || (claimed && key(claimed) === key(open[0].title)))) open[0].state = "done";
        items.forEach(function (x) { if (x.state === "now") x.state = "todo"; });
      },
      steps: function () { return items.length ? items.map(function (x) { return { title: x.title, state: x.state }; }) : null; }
    };
  }

  const api = { read: read, questions: questions, write: write, answers: answers, titles: titles, stepsIn: stepsIn, withEarlier: withEarlier, left: left, plain: plain, list: list };
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.LM = root.LM || {}; root.LM.jobs = api; }
})(typeof window === "object" ? window : globalThis);
