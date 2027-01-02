/* Lumina AI — Lumina Bot: companions you talk to like friends.
   The same bot as the iPhone app (ios-bot/): Lumi and the other companions,
   your own, group chats, reactions and replies, calls, a to-do list and the
   daily check-in, laid out for a wide window.
   This file is the chat itself. The rest lives in:
     bot-core.js    who they are and what the model is told (tested in Node)
     bot-store.js   what is saved, reminders, alarms and the check-in clock
     bot-pages.js   Tasks, You, editors, call history, reports
     bot-ui.js      icons, sheets, menus, emoji picker
     bot-avatar.js  the drawn characters     bot-sound.js  small sounds
   Calls use the voice chat's screen (js/voice.js) with a host from here.
   The website and the desktop app share all of it.                        */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const C = LM.botCore, F = LM.botFiles, W = LM.botWork, S = LM.botStore, U = LM.botUI, A = LM.botAvatar, P = LM.botPages;
  const tr = C.tr, esc = U.esc, icon = U.icon;
  const te = function (s, v) { return esc(tr(s, v)); };
  const FLASH = "Lumina Flash 1.5";
  const isDesktop = S.isDesktop;
  const wide = window.matchMedia("(min-width: 861px)");
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

  let els = {};
  const ui = {
    page: "chat",       /* chat · tasks · you */
    sub: "",            /* the page inside You */
    replyTo: null,      /* the message quoted above the box */
    cheerUntil: 0,
    shownFor: null,     /* the chat on screen */
    stick: true
  };
  /* the one reply being written: { thread, who, controller, stopped, talking } */
  let run = null;
  const waiting = [];   /* chats with messages nobody has answered yet */
  let working = false;  /* one chat is being answered, or about to be */
  let callHost = null;  /* the call that is on */
  const busy = function () { return working || !!callHost; };

  function userName() {
    const n = (LM.account && LM.account.state.name) || "";
    return n.split(" ")[0] || tr("there");
  }
  function thread() { return S.active(); }
  function speakerOf(t, m) { return S.isGroup(t) ? S.companion(m.speaker) || { id: "", name: tr("Companion"), look: 19, face: 0 } : t; }
  const later = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* ================= talking to the model ================= */

  function modelName() {
    const m = S.prefs().model;
    return P.canModel(m) ? m : FLASH;
  }

  /* o: { system, turns, search, connectors, jobs, memory, voice, daily, signal, reply, onOwned, onStatus, onText }
     -> { text, memorySaved, cut: the server goes on writing it without us, short: it ran out of room } */
  async function ask(o) {
    const model = LM.ai.resolveModelId(modelName());
    const messages = await LM.attach.buildMessages(o.turns, o.docTokens);
    messages.unshift({ role: "system", content: o.system });
    const out = { text: "", memorySaved: false, cut: false };
    const got = await LM.ai.stream({
      messages: messages, model: model, thinking: C.effortFor(S.prefs().thinking, o), temperature: LM.storage.getSettings().ai.temperature,
      maxTokens: o.room || LM.config.maxTokens, stream: true, signal: o.signal,
      web_search: !!o.search, search_query: o.search || undefined, search_style: o.voice ? "voice" : "chat",
      connectors: !!o.connectors, jobs: o.jobs, memory: o.memory, reply: o.reply, onOwned: o.onOwned,
      onStatus: function (s, info) {
        if (s === "continues") out.cut = true;
        if (s === "length") out.short = true;
        if (s === "memory_updated") out.memorySaved = true;
        if (o.onStatus) o.onStatus(s, info || {});
      },
      onDelta: function (d) { out.text += d; if (o.onText) o.onText(out.text); }
    });
    if (got && got.ended === false) out.cut = true;
    if (LM.account && !(o.reply && out.cut)) LM.account.noteMessage(model, !!out.text);
    return out;
  }

  /* A one-to-one reply goes on without the page (js/replies.js): `m` carries
     replyId and `pending` until it has its answer. `again`: the server has
     had it since before this page opened, so only read it. */
  async function kept(t, m, me, o, again) {
    const R = LM.replies;
    let owned = !!again;
    if (!again) {
      try {
        const r = await ask(Object.assign({}, o, {
          reply: { id: m.replyId, conversation: t.id, title: t.name, app: "bot", source: R.source() },
          onOwned: function (yes) { owned = yes; R.noteSupport(yes); }
        }));
        me.owned = owned;
        if (!owned || !r.cut) return r;
      } catch (err) {
        if (me.stopped || !(owned || /"reply_exists"/.test(err.body || "") || (me.late && R.supported()))) throw err;
      }
    }
    me.owned = true;
    me.patient();
    const row = await R.follow(m.replyId, function (r) { if (r.content) o.onText(r.content); }, me.controller.signal);
    if (row && row.content) o.onText(row.content);
    if (row && row.status === "stopped") me.stopped = true;
    if (me.stopped) throw Object.assign(new Error("stopped"), { name: "AbortError" });
    if (!row) throw Object.assign(new Error("gone"), { friendly: { title: tr("This reply was interrupted"), detail: tr("Lumina was closed before it finished. Try again.") } });
    if (row.status === "failed") throw Object.assign(new Error("failed"), { friendly: { title: tr("Lumina couldn't finish this reply"), detail: row.error || tr("Try again. This message didn't use any of your limit.") } });
    return { text: row.content || "", memorySaved: false, short: !!(row.meta && row.meta.cut) };
  }

  /* runs fn with the one reply slot taken: abort, time limit and errors in one place
     -> null, "stopped", "waiting" (it never left: sent when the connection is back) or an error */
  async function writing(t, who, fn, replyId) {
    const me = run = { thread: t, who: who, controller: new AbortController(), stopped: false, talking: false, late: false, replyId: replyId };
    const limit = setTimeout(function () { me.late = true; me.controller.abort(); }, LM.config.requestTimeout);
    /* the server is writing: no time limit, only Stop in the ⋯ menu */
    me.patient = function () { clearTimeout(limit); if (me.late) { me.late = false; me.controller = new AbortController(); } };
    refresh();
    try { await fn(me); return null; }
    catch (err) {
      if (err.name === "AbortError" && me.stopped && !me.late) return "stopped";
      if (err.friendly) return err.friendly;
      if (err.kind === "network" && !callHost && (LM.replies.supported() || LM.replies.offline())) return "waiting";
      /* a plan that ran out: back to Flash, which every plan has */
      if (err.body && /plan_required/.test(err.body) && S.prefs().model !== FLASH) S.setPref({ model: FLASH });
      return (err.luminaDescribe || LM.ai.describeError(err)).friendly;
    } finally {
      clearTimeout(limit);
      if (run === me) run = null;
    }
  }

  const lastAsk = function (t) { return t.messages.filter(function (m) { return m.role === "user"; }).pop(); };

  /* what the reply asks for besides text -> { notes, proposals } */
  function apply(t, c, actions) {
    const notes = [], proposals = [];
    actions.slice(0, 8).forEach(function (a) {
      if (a.kind === "todo") {
        const x = S.todos.add(a.title, a.due, a.allDay, !!a.due, true), due = C.todo.dueText(x);
        notes.push({ kind: "added", todo: x.id, text: tr("Added: {title}", { title: x.title }) + (due ? " · " + due : "") });
      } else if (a.kind === "done") {
        const x = S.todos.complete(a.title);
        if (x) notes.push({ kind: "done", todo: x.id, text: tr("Done: {title}", { title: x.title }) });
      } else if (a.kind === "react") {
        const m = lastAsk(t);
        if (m && !m.checkIn && !m.call && !m.botReaction && C.canReact(t.messages)) { m.botReaction = a.emoji; m.botReactor = c.id; updateRow(t, m); }
      } else if (a.kind === "propose") proposals.push(a.p);
    });
    return { notes: notes, proposals: proposals };
  }

  function skillPrompt() { return LM.skillsUI ? LM.skillsUI.promptFor("bot") : ""; }

  /* A message that was held after it had been tried keeps its reply id: the
     server may be answering it already, and then it isn't asked (or counted)
     twice. Not when you've written more since: that needs a new answer. */
  function askId(t, asked) {
    const id = asked && asked.askId;
    t.messages.forEach(function (x) { if (x.askId && x !== asked) LM.replies.stop(x.askId); delete x.askId; });
    return id || LM.replies.uuid();
  }

  /* the messages a reply reads: all that the model has room for. On a call and
     for a check-in only the last few, so that it answers at once. */
  function fitted(t, o) {
    return LM.context.fit(t.messages.filter(C.usable), LM.ai.resolveModelId(modelName()), { cap: o && (o.voice || o.checkIn) ? C.HISTORY_CAP : 0, systemChars: 9000, answer: 8192 });
  }
  function contextEstimate(t) {
    return LM.context.estimate(t.messages.filter(C.usable), LM.ai.resolveModelId(modelName()), { systemChars: 9000, answer: 8192 });
  }

  /* ---------------- /compact ----------------
     Everything so far becomes a summary for the companion; on screen the chat
     stays as it is, with a line where it happened (js/ai.js compact). */
  async function compactChat(focus) {
    const t = thread();
    if (!t) return;
    const was = contextEstimate(t), size = function (e) { return e.parts.messages + e.parts.attachments + e.parts.summary; };
    if (busy()) { LM.ui.toast(tr("Wait for the reply first."), "warn"); return; }
    if (size(was) < LM.context.COMPACT_FROM) { LM.ui.toast(tr("Nothing to compact yet."), "warn"); return; }
    const upTo = t.messages.slice();
    let mark = null;
    const err = await floor(function () { return writing(t, t.id, async function (me) {
      if (shown(t)) { els.thread.insertAdjacentHTML("beforeend", '<div class="bm bm-mark">' + LM.sidepane.workingHtml() + "</div>"); bottom(true); }
      const f = fitted(t, {}), names = S.isGroup(t) ? function (m) { return m.role === "user" ? "" : "[" + speakerOf(t, m).name + "]: "; } : function () { return ""; };
      const messages = await LM.attach.buildMessages(C.joinTurns(f.sent.map(function (x) {
        return { role: x.compact ? "user" : x.role, content: names(x) + C.forModel(x, {}), attachments: x.attachments };
      })), f.docTokens);
      const model = LM.ai.resolveModelId(modelName());
      const text = await LM.ai.compact({ messages: messages, focus: focus, model: model, signal: me.controller.signal });
      mark = { id: C.uid(), role: "assistant", compact: true, content: text, raw: text, createdAt: Date.now() };
      mark.was = size(was);
      mark.now = size(LM.context.estimate([{ role: "user", content: "" }, mark], model));
    }); });
    if (mark) {
      let at = t.messages.length;                /* what you sent meanwhile stays after it */
      while (at > 0 && upTo.indexOf(t.messages[at - 1]) < 0) at--;
      t.messages.splice(at, 0, mark);
      S.save();
    } else if (err && err !== "stopped") LM.ui.toast(tr("Couldn't compact this chat.") + " " + (err.detail || err.title || ""), "error");
    if (LM.account) LM.account.refresh();
    if (shown(t)) render();
  }

  /* One companion answers the end of its chat.
     o: { followUp, checkIn, voice, lang, onText(visible so far) } -> the message
     `again`: an unfinished message to pick up from the server */
  async function answer(t, o, again) {
    o = o || {};
    const lives = !o.voice && !o.checkIn;
    /* what they just said: one message, or several sent in a row */
    const asked = lastAsk(t), several = o.voice || o.checkIn ? [] : C.unanswered(t.messages);
    /* answers to its questions, and "Keep going", are about what was asked before them */
    const first = lives && asked ? t.messages.slice(0, t.messages.indexOf(several[0] || asked)) : [], q = first[first.length - 1];
    const about = q && ((q.ask && !q.error) || asked.jobs) ? (first.filter(function (x) { return x.role === "user" && !x.jobs; }).pop() || {}).content : "";
    const said = [about].concat(several.length ? several.map(function (x) { return x.content; }) : asked ? [asked.content] : []).filter(Boolean).join("\n"), skill = o.checkIn ? "" : skillPrompt();
    const names = LM.connectors ? LM.connectors.list().map(function (c) { return c.label; }) : [];
    const connectors = !o.voice && !o.checkIn && S.prefs().useConnectors && C.needsConnectors(said, names);
    if (!o.checkIn) await Promise.race([W.load(), later(1500)]);
    const fits = fitted(t, o), history = fits.sent, inFull = F.shown(history);
    const m = again || { id: C.uid(), role: "assistant", content: "", createdAt: Date.now() };
    m.streaming = true;
    if (o.voice) m.voice = true;
    if (lives && !again) { m.replyId = askId(t, asked); m.pending = "sent"; }
    if (again) updateRow(t, m); else { S.push(t, m); addRow(t, m); }
    let raw = "", saved = false, slot = null, cut = false, short = false;
    const err = await writing(t, t.id, async function (me) {
      slot = me;
      const send = lives ? function (q) { return kept(t, m, me, q, again); } : ask;
      const r = await send({
        system: [C.systemPrompt(t, { todos: S.data.todos, connectors: connectors, canReact: C.canReact(t.messages), work: W.state() }), skill,
          o.followUp ? C.FOLLOW_UP : several.length > 1 ? C.IN_A_ROW : "", o.voice ? C.voiceNote(o.lang) : ""].filter(Boolean).join("\n\n"),
        turns: C.joinTurns(history.map(function (x) { return { role: x.compact ? "user" : x.role, content: C.forModel(x, inFull), attachments: x.attachments }; })), docTokens: fits.docTokens,
        search: !connectors && !o.checkIn && C.needsWebSearch(said) ? said.slice(0, 300) : "",
        room: room(t, said), connectors: connectors, voice: !!o.voice, jobs: lives && ((asked && asked.jobs) || { bot: true }), memory: o.voice || o.checkIn ? "read" : true, signal: me.controller.signal,
        onStatus: function (s, info) { m.lookingUp = s === "searching_web" ? "web" : s === "reading_page" ? host(info.url) : ""; if (s === "page_done" && info.title) noteRead(m, info); if (/^(search|page)_done$/.test(s)) m.web = true; updateRow(t, m); },
        onText: function (x) { raw = x; if (!me.talking) { me.talking = true; moods(); } making(t, m, x); if (lives) jobsLive(t, m, x); if (o.onText) o.onText(C.visible(x)); }
      });
      raw = r.text;
      cut = r.cut;
      short = r.short;
      saved = r.memorySaved;
    }, m.replyId);
    delete m.streaming;
    delete m.lookingUp;
    delete m.making;
    delete m.pending;
    delete m.asking;
    delete m.steps;
    if (err === "waiting" && lives) { hold(t, m, asked, LM.replies.supported()); return m; }
    /* questions, or a checklist ticked by what it wrote (js/jobs.js) */
    const jobs = J.read(raw, { broken: !!err || cut || short });
    if (!o.voice) {
      raw = jobs.text;
      if (jobs.ask) m.ask = jobs.ask.map(function (x) { return { q: C.noPolite(x.q), many: x.many, options: x.options }; });
      if (jobs.steps) m.steps = earlier(t, m, jobs.steps);
    }
    const made = files(t, m, raw, err, cut, said, !/\[\[\s*work\s*:/i.test(raw));
    if (made.files.length) m.files = made.files;
    const reply = C.noPolite(C.tidy(made.text, !skill)), parsed = C.parseActions(reply);
    /* a cut-off reply changes nothing on your list */
    const did = err ? { notes: [], proposals: [] } : apply(t, t, parsed.actions);
    const job = !err && !o.checkIn && parsed.actions.find(function (a) { return a.kind === "work"; });
    if (job) { m.work = W.make(job.task); delete m.steps; }      /* that work has a list of its own */
    m.raw = reply;
    m.content = o.voice ? C.joinLines(parsed.text) : parsed.text;
    if (saved && !o.voice) did.notes.push({ kind: "memory", text: tr("Saved to memory") });
    const something = did.notes.length || did.proposals.length || (m.files && m.files.length) || m.work || m.ask || m.steps;
    if (did.notes.length) m.notes = did.notes;
    if (did.proposals.length) m.proposals = did.proposals;
    /* said out loud: show on the talk bar what just changed */
    if (o.voice && something) LM.voice.notice(did.notes.length ? did.notes[0].text : tr("In the chat: {what}", { what: did.proposals.length ? did.proposals[0].title : m.work ? m.work.task : m.files[0].name }));
    if (err === "stopped") { if (!m.content) m.error = { title: tr("Stopped"), detail: tr("You stopped {name} mid-reply.", { name: t.name }) }; }
    else if (err) m.error = err;
    else if (!m.content && !something) m.error = { title: tr("No reply"), detail: tr("{name} went quiet. Try sending that again.", { name: t.name }) };
    if (!err) landed(o.voice);
    t.updatedAt = Date.now();
    S.save();
    if (lives && slot.owned) LM.replies.ended({ id: m.replyId, conversation: "", title: t.name, body: m.content, ok: !m.error });
    updateRow(t, m, true);
    refresh();
    /* It starts by itself where they worked before, since it asks before each
       change. After reading a web page it waits: the page could be behind it. */
    if (m.work && !m.web && W.usual()) W.start(m.work, jobWith(t, m));
    return m;
  }

  /* ---------------- jobs with files on a computer (js/bot-work.js) ---------------- */

  function jobWith(t, m) {
    const before = t.messages.slice(0, t.messages.indexOf(m)).filter(function (x) { return x.work; }).pop();
    return { model: LM.ai.resolveModelId(modelName()), parent: before && before.work, paint: function (on) {
      updateRow(t, m);
      if (!on || m.work.ask) { t.updatedAt = Date.now(); S.save(); }
      if (!on && m.work.status === "done") landed();
    } };
  }
  /* jobs that went on while this chat was closed */
  function catchUp(t) { t.messages.forEach(function (m) { if (m.work && W.live(m.work)) W.follow(m.work, jobWith(t, m).paint); }); }

  /* the files in a finished reply -> { text: without them, files } */
  function files(t, m, raw, err, cut, said, mayClaim) {
    const ending = err === "stopped" ? "stopped" : err ? "failed" : cut ? "unsure" : "finished", past = t.messages.slice(0, t.messages.indexOf(m));
    const made = function (l) { return [].concat.apply([], l.map(function (x) { return x.files || []; })); };
    return F.finish(raw, { ending: ending, thai: F.isThai(said || raw), said: said, past: made(past), near: mayClaim === false ? [] : made(past.slice(-4)),
      /* "here's your file" about something you sent is no claim */
      asked: mayClaim !== false && F.wanted(said) && !past.slice(-12).some(function (x) { return x.attachments && x.attachments.length; }) });
  }
  /* a whole file needs a longer answer than a chat */
  const room = function (t, said) { return F.wanted(said) || t.messages.slice(-6).some(function (x) { return x.files; }) ? 8192 : 0; };
  const host = function (u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
  /* the pages a reply read are named under it, also when it forgets to */
  function noteRead(m, info) {
    if (!/^https?:/i.test(info.url) || (m.read || []).length >= 4) return;
    m.read = (m.read || []).concat({ url: info.url, title: String(info.title).slice(0, 120) });
  }
  /* the checklist moves on under the dots while the reply is being written */
  const J = LM.jobs;
  function earlier(t, m, steps) { return J.withEarlier(steps, t.messages.slice(0, t.messages.indexOf(m)).slice(-12).filter(function (x) { return x.steps; })); }
  function jobsLive(t, m, x) {
    const r = J.read(x, { live: true }), steps = r.steps ? earlier(t, m, r.steps) : null, now = JSON.stringify([r.asking || !!r.ask, steps]);
    if (now === (m.jobsNow || "[false,null]")) return;
    Object.defineProperty(m, "jobsNow", { value: now, configurable: true, writable: true });    /* not saved */
    m.asking = r.asking || !!r.ask;
    if (steps) m.steps = steps;
    updateRow(t, m);
  }
  /* "Writing plan.docx" under the dots while it's being written */
  function making(t, m, x) {
    const name = F.writing(x);
    if (name === (m.making || "")) return;
    m.making = name;
    updateRow(t, m);
  }

  function landed(onCall) {
    ui.cheerUntil = Date.now() + 2500;
    setTimeout(moods, 2600);
    if (!onCall && S.prefs().replySound) LM.botSound.tick();
  }

  /* everyone in the group who hasn't answered yet, in turn.
     o: { voice, lang, onLine(text, id) } -> false when it was stopped or failed */
  async function round(g, o) {
    o = o || {};
    const members = S.members(g), q = C.roundQueue(g.messages, members), asked = lastAsk(g);
    for (let i = 0; i < q.queue.length; i++) {
      const c = q.queue[i];
      /* one of them makes the file, not all four */
      const makes = !g.messages.slice(g.messages.indexOf(asked)).some(function (x) { return x.files && x.files.length; });
      const req = C.groupRequest(c, { members: members, group: g, makesFiles: makes, you: userName(), history: g.messages, cap: fitted(g, o).sent.length, voice: !!o.voice, language: o.lang,
        tagged: q.tagged.length > 0, canReact: C.canReact(g.messages) });
      const m = { id: C.uid(), role: "assistant", speaker: c.id, content: "", createdAt: Date.now(), streaming: true };
      if (o.voice) m.voice = true;
      S.push(g, m);
      addRow(g, m);
      if (o.onTurn) o.onTurn(c.id);
      let raw = "", saved = false, cut = false;
      const err = await writing(g, c.id, async function (me) {
        /* only the first answer may save to memory: the rest would save it again */
        const r = await ask({ system: req.system, turns: req.turns, room: makes ? room(g, asked ? asked.content : "") : 0, voice: !!o.voice, memory: o.voice || i ? "read" : true, signal: me.controller.signal,
          onStatus: function (s, info) { m.lookingUp = s === "searching_web" ? "web" : s === "reading_page" ? host(info.url) : ""; if (s === "page_done" && info.title) noteRead(m, info); updateRow(g, m); },
          onText: function (x) { raw = x; if (!me.talking) { me.talking = true; moods(); } making(g, m, x); } });
        raw = r.text;
        cut = r.cut;
        saved = r.memorySaved;
      });
      delete m.streaming;
      delete m.making;
      delete m.lookingUp;
      if (err === "waiting") { hold(g, m, asked); return false; }
      const made = files(g, m, raw, err, cut, asked ? asked.content : "", makes), parsed = C.parseActions(made.text);
      if (makes && made.files.length) m.files = made.files;
      m.raw = m.content = C.noPolite(C.tidy(C.groupVisible(made.text, c.name)));
      if (o.voice) m.content = C.joinLines(m.content);
      if (!err) apply(g, c, parsed.actions.filter(function (a) { return a.kind === "react"; }));
      if (saved && !o.voice) m.notes = [{ kind: "memory", text: tr("Saved to memory") }];
      if (err === "stopped") {
        if (!m.content) g.messages = g.messages.filter(function (x) { return x !== m; });
      } else if (err) m.error = err;
      else if (!m.content && !m.files) m.error = { title: tr("No reply"), detail: tr("{name} went quiet. Try sending that again.", { name: c.name }) };
      S.save();
      if (g.messages.indexOf(m) < 0) render(); else updateRow(g, m, true);
      refresh();
      if (err || m.error) return false;
      landed(o.voice);
      if (o.onLine) o.onLine(m.content, c.id);
      if (o.voice && !callHost) return false; /* the talk bar was closed */
    }
    return true;
  }

  /* One chat is answered at a time. Whoever answers takes the floor, and
     what was sent meanwhile, in whichever chat, is next: also after a stop
     or an error. */
  async function floor(fn) {
    working = true;
    refresh();
    try { return await fn(); }
    finally { working = false; refresh(); pump(); }
  }
  const unsent = function (m) { return m.queued || m.held; };
  /* the end of this chat gets its answer: one, for everything you sent */
  async function speak(t, o) {
    const mine = t.messages.filter(unsent);
    mine.forEach(function (m) { delete m.queued; delete m.held; });
    mine.forEach(function (m) { uncap(t, m); });
    let ok;
    if (S.isGroup(t)) {
      /* closed before everyone has answered: the rest do next time (settle) */
      const asked = lastAsk(t);
      if (asked) asked.open = true;
      S.save();
      try { ok = await round(t, {}); }
      finally { if (asked) delete asked.open; S.save(); }
    } else ok = !(await answer(t, o)).error;
    if (LM.account) LM.account.refresh();
    return ok;
  }
  function pump() {
    if (busy() || !waiting.length) return;
    const id = waiting.shift().id;
    floor(async function () {
      const t = S.thread(id), first = t && t.messages.find(isQueued);
      if (!first) return;
      /* another tab that opens now leaves it to this one */
      await LM.replies.lock("held-" + first.id, async function () {
        await finished(t);
        const mine = t.messages.filter(isQueued);
        if (!mine.length || S.thread(id) !== t) return; /* cleared or deleted meanwhile */
        if (LM.replies.offline()) {
          mine.forEach(function (m) { delete m.queued; m.held = true; });
          S.save();
          mine.forEach(function (m) { updateRow(t, m); });
          refresh();
          return;
        }
        await speak(t, { followUp: mine.some(function (m) { return m.queued === "next"; }) });
      });
    });
  }
  /* waits until you seem done: a short pause after the last message, longer
     while you're typing the next one */
  async function finished(t) {
    const from = Date.now();
    t.messages.filter(isQueued).forEach(function (m) { uncap(t, m); }); /* nobody else is being answered now */
    for (;;) {
      const mine = t.messages.filter(isQueued);
      if (!mine.length) return;
      const ms = C.pauseLeft({ now: Date.now(), first: from, last: mine[mine.length - 1].createdAt, typed: ui.typedAt || 0,
        draft: shown(t) && drafting(), hidden: document.hidden });
      if (!ms) return;
      await new Promise(function (r) {
        const end = function () { clearTimeout(timer); document.removeEventListener("visibilitychange", end); r(); };
        const timer = setTimeout(end, Math.min(ms, 300));
        document.addEventListener("visibilitychange", end); /* leaving the app: send it now */
      });
    }
  }
  /* the note under a message ("answers this next", "no connection") is out of date */
  function uncap(t, m) {
    const row = shown(t) && rowOf(m);
    if (row && row.querySelector(".bm-small")) updateRow(t, m);
  }
  const drafting = function () { return !!els.input.value.trim() || !!ui.tray.count() || ui.tray.busy(); };

  function stop() {
    if (!run) return;
    run.stopped = true;
    if (run.replyId) LM.replies.stop(run.replyId);
    run.controller.abort();
  }

  /* ---------- without a connection ----------
     `held` on your message: it waits here and goes out by itself. */
  let holdTimer = 0;
  const all = function () { return S.data.bots.concat(S.data.groups); };
  const isHeld = function (m) { return m.held; };
  const isQueued = function (m) { return m.queued; };
  /* `mine`: the message this reply was for; you may have sent more since */
  function hold(t, m, mine, tried) {
    t.messages = t.messages.filter(function (x) { return x !== m; });
    if (mine) { mine.held = true; if (tried && m.replyId) mine.askId = m.replyId; }
    S.save();
    if (shown(t)) render(); else refresh();
    soon();
  }
  /* not offline, but the server can't be reached: look again in a while */
  function soon() { clearTimeout(holdTimer); if (!LM.replies.offline()) holdTimer = setTimeout(resume, 15000); }

  /* unfinished replies and held messages: on start, and when the connection returns */
  async function resume() {
    if (!els.view) return;
    if (busy()) { soon(); return; }
    await floor(async function () {
      for (const t of all()) {
        const m = t.messages.find(function (x) { return x.pending; });
        if (m) await LM.replies.lock(m.replyId, function () { return answer(t, {}, m); });
      }
      for (const t of all()) {
        const mine = t.messages.find(isHeld);
        if (!mine || LM.replies.offline()) continue;
        await LM.replies.lock("held-" + mine.id, function () { return speak(t, {}); });
      }
    });
  }

  /* ================= sending ================= */

  /* Your message shows at once. The answer comes when you've stopped sending
     (`now`: right away, for the chips), and covers everything you sent. */
  function submit(t, m, now) {
    const last = t.messages.filter(isQueued).pop();
    if (!busy() && LM.replies.offline()) m.held = true;
    else if (!now) {
      m.queued = run && run.thread === t ? "next" : "now";
      if (waiting.indexOf(t) < 0) waiting.push(t);
    }
    S.push(t, m);
    S.seen();
    addRow(t, m);
    if (last) uncap(t, last); /* only the newest one says it's waiting */
    if (m.held) return;
    if (now) floor(function () { return speak(t, {}); }); else pump();
  }

  let packing = Promise.resolve(), packs = 0; /* files being saved, so messages stay in the order you sent them */
  function send() {
    const t = thread();
    if (!t) return;
    let text = els.input.value.trim();
    if (LM.account && !LM.account.canSpace("bot")) { LM.account.upgrade(); return; }
    /* "/skill-name your message": turn that skill on, send the rest */
    const rest = S.isGroup(t) ? null : ui.skills.consume(text);
    if (rest !== null) { text = rest; els.input.value = text; }
    if (ui.tray.busy()) { LM.ui.toast(tr("Still reading your files. One moment."), "warn"); return; }
    const short = /^\/compact(?:\s+([\s\S]*))?$/i.exec(text);
    if (short && !ui.tray.count()) { els.input.value = ""; autoGrow(); compactChat((short[1] || "").trim()); return; }
    if (!text && !ui.tray.count()) { autoGrow(); return; }
    if (ui.mic) ui.mic.stop();
    ui.micBase = null;
    const m = { id: C.uid(), role: "user", content: text, createdAt: Date.now() };
    if (ui.replyTo) m.replyTo = ui.replyTo;
    const files = ui.tray.count() ? ui.tray.take() : null;
    els.input.value = "";
    setReply(null);
    autoGrow();
    if (!files && !packs) { submit(t, m); return; }
    packs++;
    packing = packing.then(function () { return files; }).then(function (l) {
      packs--;
      if (l && l.length) m.attachments = l;
      submit(S.thread(t.id) || t, m);
    });
  }

  /* the chips and menu: "Plan my day" and "How was today?" */
  function brief(kind) {
    const t = thread();
    if (busy() || S.isGroup(t)) return;
    showPage("chat");
    submit(t, { id: C.uid(), role: "user", content: tr(C.BRIEFS[kind].label), raw: C.BRIEFS[kind].ask, checkIn: kind, createdAt: Date.now() }, true);
  }

  /* drop the failed reply and ask again */
  function retry(t) {
    const last = t.messages[t.messages.length - 1];
    if (busy() || !last || !last.error) return;
    t.messages.pop();
    S.save();
    render();
    if (lastAsk(t)) floor(function () { return speak(t, {}); });
  }

  /* ================= the chat pane ================= */

  function mood(c) {
    const t = thread();
    if (run && run.thread === t) {
      if (run.who === c.id) return run.talking ? "talking" : "thinking";
      return "listening";
    }
    if (ui.cheerUntil > Date.now()) return "happy";
    if (els.input && (els.input.value || document.activeElement === els.input && els.input.dataset.typed)) return "listening";
    const h = new Date().getHours();
    return h >= 23 || h < 5 ? "sleepy" : "idle";
  }
  function moods() {
    const t = thread();
    if (!t || !els.thread) return;
    [els.thread.querySelectorAll(".bot-stage [data-who]"), els.headFace.querySelectorAll("[data-who]")].forEach(function (l) { l.forEach(function (x) { A.mood(x.firstElementChild, mood(S.companion(x.dataset.who))); }); });
    const cap = els.thread.querySelector(".bot-caption");
    if (cap) {
      const lead = run && run.thread === t ? S.companion(run.who) : S.isGroup(t) ? S.members(t)[0] : t;
      const s = C.caption(S.isGroup(t) ? "" : t.id, mood(lead));
      if (cap.textContent !== s) cap.textContent = s;
    }
    els.status.textContent = statusText(t);
    els.status.classList.toggle("typing", !!(run && run.thread === t));
  }
  function statusText(t) {
    if (run && run.thread === t) return S.isGroup(t) ? tr("{name} is typing…", { name: S.companion(run.who).name }) : tr("typing…");
    return S.isGroup(t) ? S.members(t).map(function (m) { return m.name; }).join(", ") : t.id === "lumi" ? tr("a little moon") : tr("always up for a chat");
  }

  /* only before the first message; after that the companion lives in the header */
  function stageHtml(t) {
    const group = S.isGroup(t), size = 132;
    const faces = (group ? S.members(t) : [t]).map(function (c) {
      return '<span class="bot-face" data-who="' + c.id + '">' + A.html(c, group ? Math.round(size * 0.62) : size, { live: true, mood: mood(c) }) + "</span>";
    }).join("");
    return '<div class="bot-stage' + (group ? " group" : "") + '"><div class="bot-faces">' + faces + '</div><p class="bot-caption"></p>' +
      "<h2>" + esc(group ? tr("{name} is here. Say hi to everyone.", { name: t.name }) : C.greeting(t.id, userName())) + "</h2>" + (group ? "" : todayCard()) + "</div>";
  }

  function todayCard() {
    const b = S.todos.buckets(), items = b.overdue.concat(b.today).slice(0, 3);
    return '<section class="bot-today" aria-label="' + te("Today") + '"><header><strong>' + te("Today") + "</strong>" +
      (S.checkInOn() ? '<button type="button" class="bot-next" data-do="checkin" title="' + te("Daily check-in") + '">' + icon("chat") + esc(C.clock(C.nextSlot(S.prefs().checkInMinutes))) + "</button>" : "") + "</header>" +
      (items.length ? "<ul>" + items.map(function (x) {
        return '<li class="' + (C.todo.overdue(x) ? "late" : "") + '"><button type="button" class="td-check" data-tick="' + x.id + '" aria-label="' + te("Mark done") + '"></button><button type="button" class="bot-today-item" data-todo="' + x.id + '">' + esc(x.title) + "</button><time>" + esc(C.todo.dueText(x)) + "</time></li>";
      }).join("") + "</ul>" : "<p>" + te("Nothing due today. Tell me what's on your mind and I'll keep track of it.") + "</p>") + "</section>";
  }

  /* two that fit the time of day; the rest is in the ⋯ menu */
  const CHIPS = function () {
    return [new Date().getHours() < 15 ? ["sun", "Plan my day", "morning"] : ["moon", "How was today?", "evening"], ["bell", "Remind me to…", "remind"]];
  };
  function drawChips() {
    els.chips.innerHTML = CHIPS().map(function (c) { return '<button type="button" class="bot-chip" data-chip="' + c[2] + '">' + icon(c[0]) + te(c[1]) + "</button>"; }).join("");
  }

  function render() {
    const t = thread();
    if (!t || !els.view) return;
    const group = S.isGroup(t), empty = !t.messages.length;
    els.headFace.innerHTML = (group ? S.members(t) : [t]).map(function (c) { return '<span data-who="' + c.id + '">' + A.html(c, group ? 26 : 34, { live: true, mood: mood(c) }) + "</span>"; }).join("");
    els.headFace.classList.toggle("group", group);
    els.name.textContent = t.name;
    els.input.placeholder = tr("Message {name}", { name: t.name });
    ui.shownFor = t.id;
    els.thread.innerHTML = "";
    els.thread.classList.toggle("is-empty", empty);
    els.thread.classList.toggle("group", group);
    if (empty) { els.thread.insertAdjacentHTML("beforeend", stageHtml(t)); drawChips(); }
    const done = {};
    t.messages.forEach(function (m) {
      if (m.call) {
        if (done[m.call]) return;
        done[m.call] = 1;
        els.thread.appendChild(callRow(t, m.call));
      } else els.thread.appendChild(messageEl(t, m));
    });
    const skill = document.getElementById("bot-skill-chip");
    skill.classList.toggle("off", group);
    A.paint(els.view);
    refresh();
    bottom(true);
    catchUp(t);
    if (t.messages.some(function (m) { return m.work && m.work.status === "ready"; })) W.load().then(function () { t.messages.forEach(function (m) { if (m.work && m.work.status === "ready") updateRow(t, m); }); });
  }

  /* everything that follows from the state but not from the messages */
  function refresh() {
    const t = thread();
    if (!t || !els.view) return;
    if (ui.ring) ui.ring.paint();
    const typed = !!els.input.value.trim() || !!(ui.tray && ui.tray.count());
    els.composer.classList.toggle("generating", working || !!run);
    /* always Send: stopping a reply is in the ⋯ menu */
    els.send.disabled = !typed || ui.tray.busy();
    els.send.setAttribute("aria-label", tr("Send message"));
    els.send.title = tr("Send message");
    els.call.disabled = busy();
    els.chips.hidden = !!run || S.isGroup(t) || typed || !!t.messages.length;
    const pct = LM.account && LM.account.usedPct ? LM.account.usedPct() : null;
    els.used.textContent = pct === null || pct === undefined ? "" : pct + "%";
    renderList();
    moods();
  }

  function preview(t) {
    const m = t.messages.filter(function (x) { return x.content || (x.attachments && x.attachments.length) || (x.files && x.files.length); }).pop();
    if (!m) return S.isGroup(t) ? S.members(t).map(function (c) { return c.name; }).join(", ") : tr("Say hi");
    if (m.call) return tr("Call") + " · " + P.callLength(t, m.call);
    const text = m.content.replace(/[#*_`>]+/g, " ").replace(/\s+/g, " ").trim() || (m.attachments || m.files)[0].name;
    const who = m.role === "user" ? tr("You") : S.isGroup(t) ? speakerOf(t, m).name : "";
    return (who ? who + ": " : "") + text.slice(0, 80);
  }
  function listTime(t) {
    const m = t.messages[t.messages.length - 1];
    if (!m) return "";
    const now = Date.now(), days = (C.startOfDay(now) - C.startOfDay(m.createdAt)) / C.DAY;
    if (days < 0.5) return C.clock(m.createdAt);
    if (days < 1.5) return tr("Yesterday");
    return new Date(m.createdAt).toLocaleDateString(C.locale(), days < 6.5 ? { weekday: "short" } : { day: "numeric", month: "short" });
  }
  function renderList() {
    const q = els.search.value.trim().toLowerCase(), on = ui.page === "chat" ? thread().id : "";
    const fits = function (t) { return !q || t.name.toLowerCase().indexOf(q) >= 0; };
    const item = function (t) {
      const faces = S.isGroup(t) ? S.members(t).slice(0, 4).map(function (c) { return A.html(c, 24); }).join("") : A.html(t, 40);
      return '<button type="button" role="listitem" class="bot-item' + (t.id === on ? " active" : "") + '" data-id="' + t.id + '"><span class="bot-item-face' + (S.isGroup(t) ? " group" : "") + '">' + faces + "</span>" +
        '<span class="bot-item-main"><span class="bot-item-row"><span class="bot-item-name">' + esc(t.name) + '</span><span class="bot-item-time">' + esc(listTime(t)) + '</span></span><span class="bot-item-preview">' +
        (run && run.thread === t ? "<em>" + te("typing…") + "</em>" : esc(preview(t))) + "</span></span></button>";
    };
    const bots = S.data.bots.filter(fits), groups = S.data.groups.filter(fits);
    const html = (bots.length ? bots.map(item).join("") : "") + (groups.length ? '<h4 class="bot-list-label">' + te("Group chats") + "</h4>" + groups.map(item).join("") : "") ||
      '<p class="bot-list-none">' + te("No companions match “{q}”.", { q: q }) + "</p>";
    if (els.list.dataset.html !== html) { els.list.innerHTML = html; els.list.dataset.html = html; A.paint(els.list); }
    const b = S.todos.buckets(), n = b.overdue.length + b.today.length;
    els.tabs.querySelectorAll("[data-page]").forEach(function (x) {
      x.setAttribute("aria-pressed", String(x.dataset.page === ui.page));
      const badge = x.querySelector(".bot-badge");
      if (badge) { badge.textContent = n > 99 ? "99+" : n; badge.hidden = !n; badge.classList.toggle("late", b.overdue.length > 0); }
    });
  }

  /* ---------- rows ---------- */

  const TAG = /@[\p{L}\p{N}]+/gu;
  const badge = function (e, who) { return '<span class="bm-badge" title="' + (who ? te("{name} reacted {emoji}", { name: who, emoji: e }) : te("You reacted {emoji}", { emoji: e })) + '">' + esc(e) + "</span>"; };
  const PROPOSAL = { event: ["calendar", "Calendar event"], alarm: ["clock", "Alarm"], timer: ["clock", "Timer"] };

  function proposalHtml(p) {
    const k = PROPOSAL[p.kind];
    const end = p.status === "added" ? icon("check") + te(p.kind === "event" ? (isDesktop ? "Opened in your calendar app" : "Saved as a calendar file") : p.kind === "timer" ? "Timer started" : "Alarm set")
      : p.status === "declined" ? te("Not added") : "";
    return '<div class="bm-card" data-proposal="' + p.id + '"><span class="bm-card-ic">' + icon(k[0]) + '</span><div><small>' + te(k[1]) + "</small><strong>" + esc(p.title) + "</strong><span>" + esc(C.proposalWhen(p)) + "</span>" +
      (end ? '<p class="bm-card-end">' + end + "</p>" : '<div class="bm-card-go"><button type="button" class="bot-primary" data-add>' + te("Add") + '</button><button type="button" class="bot-ghost" data-skip>' + te("Not now") + "</button></div>") + "</div></div>";
  }

  function madeBefore(t, m, f) {
    return t.messages.slice(0, Math.max(0, t.messages.indexOf(m))).some(function (x) { return (x.files || []).some(function (y) { return y.name === f.name; }); });
  }

  /* frozen: in a call's transcript, with nothing to press */
  function messageEl(t, m, frozen) {
    const el = document.createElement("div");
    el.dataset.id = m.id;
    if (m.compact) { el.className = "bm bm-mark"; el.innerHTML = LM.sidepane.markHtml(m); return el; }
    if (m.checkIn) {
      el.className = "bm bm-brief";
      el.innerHTML = "<span>" + icon(m.checkIn === "evening" ? "moon" : "sun") + esc(m.content) + "</span>";
      return el;
    }
    const mine = m.role === "user", c = mine ? null : speakerOf(t, m);
    el.className = "bm " + (mine ? "bm-me" : "bm-them") + (m.reaction || m.botReaction ? " has-badge" : "") + (m.voice ? " by-voice" : "");
    const quote = m.replyTo ? '<button type="button" class="bm-quote" data-jump="' + m.replyTo.id + '"><strong>' + esc(m.replyTo.role === "user" ? tr("You") : m.replyTo.name || t.name) + "</strong><span>" + esc(m.replyTo.text) + "</span></button>" : "";
    let bubble = "";
    if (mine) {
      if (m.content) bubble = '<div class="bm-text">' + esc(m.content).replace(TAG, function (x) { return S.isGroup(t) ? "<b>" + x + "</b>" : x; }) + "</div>";
    } else if (m.streaming) bubble = '<div class="bm-dots" role="status" aria-label="' + te("{name} is typing…", { name: c.name }) + '"><i></i><i></i><i></i></div>';
    else if (m.content) bubble = '<div class="bm-text msg-content">' + LM.markdown.render(m.content) + "</div>";
    const can = !frozen && !m.streaming && !m.error && m.content;
    if (can) el.dataset.can = "1";
    el.innerHTML =
      (mine ? "" : '<span class="bm-face">' + A.html(c, 30) + "</span>") +
      '<div class="bm-main">' + (c && S.isGroup(t) ? '<span class="bm-who">' + esc(c.name) + "</span>" : "") + quote +
        (mine && m.attachments ? LM.attach.renderInMessage(m) : "") +
        (bubble ? '<div class="bm-line"><div class="bm-bubble"' + (c ? ' style="--c:' + C.COLORS[c.look % C.COLORS.length][0] + '"' : "") + ">" + bubble +
          (m.reaction || m.botReaction ? '<span class="bm-badges">' + (m.botReaction ? badge(m.botReaction, (S.companion(m.botReactor) || t).name) : "") + (m.reaction ? badge(m.reaction) : "") + "</span>" : "") + "</div>" +
          (can ? '<div class="bm-tools"><button type="button" data-tool="react" aria-label="' + te("React") + '" title="' + te("React") + '">' + icon("smile") + '</button><button type="button" data-tool="reply" aria-label="' + te("Reply") + '" title="' + te("Reply") + '">' + icon("reply") + '</button><button type="button" data-tool="more" aria-label="' + te("More") + '" title="' + te("More") + '">' + icon("more") + "</button></div>" : "") + "</div>" : "") +
        (m.files || []).map(function (f) { return F.card(f, madeBefore(t, m, f)); }).join("") +
        (m.work ? W.card(m.work, frozen) : "") +
        (m.ask || m.asking || m.steps ? LM.jobsUI.cards(m.id, m, { live: !!m.streaming, last: !frozen && t.messages[t.messages.length - 1] === m }) : "") +
        (m.making ? '<p class="bm-look">' + icon("pencil") + "<span>" + te("Writing {name}", { name: m.making }) + "</span></p>" : "") +
        (m.lookingUp ? '<p class="bm-look">' + icon("globe") + "<span>" + (m.lookingUp === "web" || m.lookingUp === true ? te("Looking it up") : te("Reading {site}", { site: m.lookingUp })) + "</span></p>" : "") +
        (m.read && !m.streaming ? '<p class="bm-read">' + m.read.map(function (r) { return '<a href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(r.title) + '">' + icon("globe") + "<span>" + esc(host(r.url)) + "</span></a>"; }).join("") + "</p>" : "") +
        (m.queued && run && t.messages.filter(isQueued).pop() === m ? '<p class="bm-small">' + icon("clock") + (S.isGroup(t) ? te("Waiting for the round to end") : te("{name} answers this next", { name: t.name })) + "</p>" : "") +
        (m.held && !frozen ? '<p class="bm-small">' + icon("clock") + te("No connection. This sends by itself when you're back online.") + "</p>" : "") +
        (m.reported ? '<p class="bm-small">' + icon("flag") + te("Reported") + "</p>" : "") +
        (m.notes || []).map(function (n) {
          const inner = icon(n.kind === "memory" ? "bulb" : n.kind === "done" ? "check" : "plus") + esc(n.text);
          return n.todo && !frozen ? '<button type="button" class="bm-note" data-todo="' + n.todo + '">' + inner + "</button>" : '<p class="bm-note">' + inner + "</p>";
        }).join("") +
        (m.proposals || []).map(proposalHtml).join("") +
        (m.error ? '<div class="bm-error" role="alert"><strong>' + esc(m.error.title) + "</strong><p>" + esc(m.error.detail) + "</p>" + (frozen ? "" : '<button type="button" class="bot-ghost" data-retry>' + te("Try again") + "</button>") + "</div>" : "") +
      "</div>";
    return el;
  }

  function callRow(t, id) {
    const el = document.createElement("div");
    el.className = "bm bm-call";
    el.innerHTML = '<button type="button" data-call="' + id + '"><span class="bc-ic">' + icon("phone") + "</span><span><strong>" + te("Call") + " · " + esc(P.callLength(t, id)) + "</strong><small>" +
      te("{n} lines · Click to read the transcript", { n: P.callLines(t, id).length }) + "</small></span>" + icon("right") + "</button>";
    return el;
  }

  const shown = function (t) { return ui.page === "chat" && ui.shownFor === t.id && thread() === t; };
  function rowOf(m) { return els.thread.querySelector('.bm[data-id="' + m.id + '"]'); }
  function addRow(t, m) {
    if (!shown(t) || m.call) { refresh(); return; }
    if (t.messages.length === 1 || els.thread.classList.contains("is-empty")) { render(); if (!calm.matches) { const r = rowOf(m); if (r) r.classList.add("is-new"); } return; }
    const el = messageEl(t, m);
    if (!calm.matches) el.classList.add("is-new");
    els.thread.appendChild(el);
    /* questions above it are answered now, and a list there is history */
    t.messages.slice(-6, -1).forEach(function (x) { if (x.ask || x.steps) updateRow(t, x); });
    A.paint(el);
    refresh();
    bottom(true);
  }
  /* writeIn: the whole reply just arrived, so it writes itself in, top to bottom */
  function updateRow(t, m, writeIn) {
    if (!shown(t)) return;
    const old = rowOf(m);
    if (!old) return;
    const el = messageEl(t, m), box = old.querySelector(".bm-bubble"), from = writeIn && box ? box.getBoundingClientRect() : null;
    const near = ui.stick;
    if (writeIn) ui.gliding = 0;
    old.replaceWith(el);
    A.paint(el);
    const now = el.querySelector(".bm-bubble");
    if (from && now && !calm.matches && now.animate) {
      const st = getComputedStyle(now), pad = parseFloat(st.paddingLeft) + parseFloat(st.paddingRight);
      const to = now.getBoundingClientRect(), ms = Math.min(900, 260 + m.content.length * 1.6), ease = "cubic-bezier(.22,.8,.3,1)";
      /* the bubble grows out of the typing dots while the words show line by line */
      now.style.overflow = "hidden";
      now.animate([{ width: from.width + "px", height: from.height + "px" }, { width: to.width + "px", height: to.height + "px" }], { duration: Math.min(420, ms), easing: ease })
        .onfinish = function () { now.style.overflow = ""; };
      const text = now.querySelector(".bm-text");
      if (text) { text.style.width = (to.width - pad) + "px"; text.classList.add("write-in"); text.style.setProperty("--ms", ms + "ms"); setTimeout(function () { text.classList.remove("write-in"); text.style.width = ""; }, ms + 60); }
    }
    if (near) bottom();
  }

  function bottom(jump) {
    ui.stick = true;
    const el = els.scroll;
    /* a new message glides up; another chat, or a bubble growing, is followed at once */
    const glide = jump && !calm.matches && ui.shownFor === ui.lastShown;
    if (glide) ui.gliding = Date.now() + 450;
    if (glide || ui.gliding > Date.now()) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    else el.scrollTop = el.scrollHeight;
    ui.lastShown = ui.shownFor;
  }

  /* ---------- what you can do with a message ---------- */

  function react(t, m, e) {
    m.reaction = m.reaction === e ? null : e;
    if (m.reaction) S.emoji.note(e);
    S.save();
    updateRow(t, m);
  }
  function quickHtml(m) {
    return '<div class="bmenu-emo">' + S.emoji.quick().map(function (e) { return '<button type="button" data-emo="' + e + '" aria-pressed="' + (m.reaction === e) + '" aria-label="' + te("React with {emoji}", { emoji: e }) + '">' + e + "</button>"; }).join("") +
      '<button type="button" data-more aria-label="' + te("More emoji") + '" title="' + te("More emoji") + '">' + icon("plus") + "</button></div>";
  }
  function onQuick(menu, t, m) {
    menu.addEventListener("click", function (e) {
      const b = e.target.closest("[data-emo]"), more = e.target.closest("[data-more]");
      if (!b && !more) return;
      U.closeMenu();
      if (b) react(t, m, b.dataset.emo); else U.pickEmoji(function (x) { react(t, m, x); });
    });
  }
  function messageMenu(at, t, m) {
    const c = m.role === "assistant" ? speakerOf(t, m) : null;
    onQuick(U.menu(at, [
      { label: tr("Reply"), icon: "reply", act: function () { startReply(t, m); } },
      { label: tr("Copy"), icon: "copy", act: function () { LM.ui.copyText(m.content).then(function (ok) { LM.ui.toast(tr(ok ? "Copied" : "Couldn't copy"), ok ? "ok" : "error"); }); } }
    ].concat(c && !m.reported ? [{ label: tr("Report"), icon: "flag", danger: true, act: function () { P.report(t, m, c, function () { updateRow(t, m); LM.ui.toast(tr("Reported. Thank you."), "ok"); }); } }] : []), quickHtml(m)), t, m);
  }

  function setReply(q) {
    ui.replyTo = q;
    els.reply.hidden = !q;
    if (q) els.reply.innerHTML = icon("reply") + "<span><strong>" + te("Replying to {name}", { name: q.role === "user" ? tr("yourself") : q.name }) + "</strong><small>" + esc(q.text) + '</small></span><button type="button" aria-label="' + te("Cancel reply") + '">' + icon("close") + "</button>";
  }
  function startReply(t, m) {
    setReply({ id: m.id, role: m.role, text: m.content.replace(/\s+/g, " ").slice(0, 200), name: m.role === "user" ? null : speakerOf(t, m).name });
    els.input.focus();
  }

  function answerProposal(t, m, id, yes) {
    const p = m.proposals.find(function (x) { return x.id === id; });
    if (!p || p.status !== "pending") return;
    const done = function (s) { p.status = s; S.save(); updateRow(t, m); };
    if (!yes) { done("declined"); return; }
    if (p.kind !== "event") {
      if (p.kind === "alarm" && p.start <= Date.now()) { LM.ui.toast(tr("That time has already passed."), "warn"); done("declined"); return; }
      S.askNotify();
      S.alarms.add(p);
      done("added");
      return;
    }
    const file = C.ics(p);
    if (isDesktop && window.luminaDesktop.openEvent) {
      window.luminaDesktop.openEvent(file).then(function () { done("added"); }, function () { LM.ui.toast(tr("Couldn't open your calendar app."), "error"); });
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file], { type: "text/calendar" }));
    a.download = p.title.replace(/[^\p{L}\p{M}\p{N} _-]+/gu, "").trim().slice(0, 60) + ".ics";
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    done("added");
  }

  /* a tap on the questions or the checklist, sent as a message of yours */
  function sendJob(text, jobs) {
    if (busy()) { LM.ui.toast(tr("Wait for the reply first."), "warn"); return; }
    if (LM.account && !LM.account.canSpace("bot")) { LM.account.upgrade(); return; }
    const m = { id: C.uid(), role: "user", content: text, createdAt: Date.now() };
    if (jobs) m.jobs = jobs;
    submit(thread(), m, true);
  }

  function threadClick(e) {
    const t = thread();
    if (LM.jobsUI.onClick(e, { send: sendJob, keep: function (steps, left, text) { sendJob(text, { steps: steps, left: left }); } })) return;
    const hit = function (sel) { return e.target.closest(sel); };
    let b;
    if ((b = hit("[data-att-open]"))) {
      const m = t.messages.find(function (x) { return x.id === b.dataset.msg; });
      LM.attach.openViewer(m && m.attachments.find(function (a) { return a.id === b.dataset.attOpen; }));
    } else if ((b = hit("[data-do]"))) { if (b.dataset.do === "checkin") showPage("you", "checkin"); else brief(b.dataset.do); }
    else if ((b = hit("[data-tick]"))) S.todos.toggle(b.dataset.tick);
    else if ((b = hit("[data-todo]"))) {
      const x = S.data.todos.find(function (y) { return y.id === b.dataset.todo; });
      if (x) P.editTodo(x); else LM.ui.toast(tr("That to-do was deleted."), "ok");
    }
    else if ((b = hit("[data-call]"))) P.transcript(t, b.dataset.call);
    else if ((b = hit("[data-jump]"))) {
      const el = els.thread.querySelector('.bm[data-id="' + b.dataset.jump + '"]');
      if (el) { el.scrollIntoView({ block: "center", behavior: calm.matches ? "auto" : "smooth" }); el.classList.add("flash"); setTimeout(function () { el.classList.remove("flash"); }, 1200); }
    } else if (hit("[data-retry]")) retry(t);
    else {
      const row = hit(".bm[data-id]"), m = row && t.messages.find(function (x) { return x.id === row.dataset.id; });
      if (!m) return;
      if ((b = hit("[data-file]"))) { const f = m.files.find(function (x) { return x.id === b.dataset.file; }); if (hit(".bf-save")) F.save(f); else if (hit(".bf-open")) F.open(f, function () { t.updatedAt = Date.now(); S.save(); }); }
      else if ((b = hit("[data-work]"))) { b.disabled = true; W.press(b.dataset.work, m.work, jobWith(t, m)).finally(function () { b.disabled = false; }); }
      else if ((b = hit("[data-proposal]"))) { if (hit("[data-add]") || hit("[data-skip]")) answerProposal(t, m, b.dataset.proposal, !!hit("[data-add]")); }
      else if ((b = hit("[data-tool]"))) {
        if (b.dataset.tool === "reply") startReply(t, m);
        else if (b.dataset.tool === "react") onQuick(U.popover(b, quickHtml(m), "emo-only"), t, m);
        else messageMenu(b, t, m);
      }
    }
  }
  const held = function (e) {
    const row = e.target.closest(".bm[data-can]");
    return row && e.target.closest(".bm-bubble") && !e.target.closest("a, button") ? thread().messages.find(function (x) { return x.id === row.dataset.id; }) : null;
  };

  /* ================= talking ================= */

  /* close to a real voice: a big pitch shift is what makes speech sound robotic */
  const STYLE = {
    th: { nova: [1, 1.08], sage: [0.94, 0.93], volt: [1.04, 1.03], lumi: [0.95, 1.04], other: [0.98, 1] },
    en: { nova: [1, 1.03], sage: [0.95, 0.97], volt: [1.04, 1], lumi: [0.94, 1.05], other: [0.98, 1] }
  };
  function voiceOf(id, lang) {
    const two = lang.slice(0, 2), p = S.prefs(), vs = LM.voice.voicesFor(lang), mine = ((p.voices || {})[id] || {})[two];
    const st = (STYLE[two] || STYLE.en)[id] || (STYLE[two] || STYLE.en).other;
    /* without a choice of yours, each companion takes its own among the good ones */
    const top = vs.length ? LM.voice.voiceScore(vs[0]) : 0;
    const good = vs.filter(function (v) { return LM.voice.voiceScore(v) >= top - 5; });
    const i = Math.max(0, S.data.bots.findIndex(function (b) { return b.id === id; }));
    const v = vs.find(function (x) { return x.voiceURI === mine; }) || good[i % (good.length || 1)] || null;
    /* the pitch nudge is for the system's voices; Lumina's own sound right as they
       are. `system` is for when the system's voice has to read after all */
    const natural = v && (v.own || v.cloud), system = { rate: st[0] * p.voiceSpeed, pitch: st[1] };
    return { voice: v, rate: natural ? p.voiceSpeed : system.rate, pitch: natural ? 1 : system.pitch, volume: p.voiceVolume, system: system };
  }

  /* the voice button: you talk, they answer out loud, and both sides land in
     the chat as it happens */
  function startCall() {
    const t = thread();
    if (busy()) return;
    if (LM.account && !LM.account.canSpace("bot")) { LM.account.upgrade(); return; }
    const group = S.isGroup(t), members = group ? S.members(t) : [t];
    let faces = [];
    const host = callHost = {
      bot: true, title: t.name, thread: t.id, who: members[0].id, members: members,
      lang: LM.voice.lastLang(t.messages), auto: true,
      mount: function (el) {
        el.innerHTML = members.map(function (c) { return group ? '<span data-who="' + c.id + '">' + A.html(c, 60, { live: true }) + "<small>" + esc(c.name) + "</small></span>" : '<span data-who="' + c.id + '">' + A.html(c, 92, { live: true }) + "</span>"; }).join("");
        faces = Array.from(el.querySelectorAll("[data-who]"));
        A.paint(el);
      },
      voice: voiceOf,
      clean: C.noPolite,
      hangUp: C.hangUp,
      tone: function (on) { return S.prefs().callSounds ? LM.botSound.call(on) : 0; },
      onPhase: function (ph, who) {
        faces.forEach(function (f) {
          const speaks = !group || f.dataset.who === who;
          f.classList.toggle("on", speaks && (ph === "speaking" || ph === "thinking"));
          A.mood(f.querySelector("canvas"), ph === "speaking" && speaks ? "talking" : ph === "thinking" && speaks ? "thinking" : ph === "connecting" || ph === "ended" ? "idle" : "listening");
        });
      },
      busy: function () { return !!run; },
      stop: stop,
      send: async function (text, out) {
        const said = { id: C.uid(), role: "user", content: text, createdAt: Date.now(), voice: true };
        S.push(t, said);
        S.seen();
        addRow(t, said);
        if (group) {
          const n = t.messages.length;
          await round(t, { voice: true, lang: out.lang, onTurn: function (id) { host.onPhase("thinking", id); }, onLine: out.line });
          const bad = t.messages.slice(n).find(function (m) { return m.error; });
          return bad ? { error: bad.error.title } : {};
        }
        let heard = "";
        const m = await answer(t, { voice: true, lang: out.lang, onText: function (v) {
          if (v.length > heard.length && v.indexOf(heard) === 0) { out.delta(v.slice(heard.length)); heard = v; }
        } });
        return m.error ? { error: m.error.title } : {};
      },
      onEnd: function () {
        host.tone(false);
        if (callHost !== host) return;
        stop();
        callHost = null;
        refresh();
        if (els.call.offsetParent) els.call.focus({ preventScroll: true });
        pump();
      }
    };
    LM.voice.start(host);
    if (!LM.voice.active()) callHost = null;     /* it didn't open */
    refresh();
  }

  /* ---------- the mic beside Send ---------- */

  function setMic(state) {
    els.mic.classList.toggle("on", !!state);
    els.mic.setAttribute("aria-label", tr(state ? "Stop dictating" : "Dictate"));
    els.mic.title = tr(state ? "Stop dictating" : "Dictate");
    els.micNote.hidden = state !== "loading";
  }
  function toggleMic() {
    if (ui.mic) { ui.mic.stop(); return; }
    const last = LM.voice.lastLang(thread().messages), base = els.input.value.trim();
    let shown = els.input.value, had = "";
    ui.micBase = base;
    ui.mic = LM.voice.dictate({
      lang: last || (/^th/.test(navigator.language || "") ? "th-TH" : "en-US"), auto: true,
      onText: function (s) {
        if (ui.micBase === null) return; /* sent already */
        /* you typed something meanwhile: keep it, and add only what's new */
        if (els.input.value === shown) els.input.value = base ? base + " " + s : s;
        else els.input.value = (els.input.value.trim() + " " + (s.indexOf(had) === 0 ? s.slice(had.length) : s).trim()).trim();
        shown = els.input.value;
        had = s;
        autoGrow();
      },
      onState: setMic,
      onEnd: function (err) { ui.mic = null; setMic(""); if (err) LM.ui.toast(tr(err), "error"); }
    });
    if (ui.mic) setMic("listening");
  }

  /* ================= the composer ================= */

  function autoGrow() {
    els.input.style.height = "auto";
    els.input.style.height = Math.min(els.input.scrollHeight, 200) + "px";
    ui.typedAt = Date.now();
    refresh();
    mentions();
  }

  /* in a group, "@No" at the end of what you type offers the matching names */
  function mentions() {
    const t = thread(), m = S.isGroup(t) ? /(?:^|\s)@([^\s@]*)$/.exec(els.input.value) : null;
    const hits = m ? S.members(t).filter(function (c) { return c.name.toLowerCase().indexOf(m[1].toLowerCase()) === 0; }) : [];
    els.mentions.hidden = !hits.length;
    els.mentions.innerHTML = hits.map(function (c) { return '<button type="button" data-name="' + esc(c.name) + '" aria-label="' + te("Tag {name}", { name: c.name }) + '">' + A.html(c, 22) + "@" + esc(c.name) + "</button>"; }).join("");
    A.paint(els.mentions);
  }
  function mention(name) {
    els.input.value = els.input.value.replace(/@[^\s@]*$/, "@" + name + " ");
    els.input.focus();
    autoGrow();
  }

  /* the model and the thinking slider beside Send, like in the chat (js/picker.js) */
  function effortPicker(mount) {
    const models = LM.config.models, d = LM.config.modelDescriptions || {};
    return LM.ui.modelPicker(mount, {
      className: "mp-composer", direction: "up", defaultEffort: "light", short: P.shortModel,
      models: function () {
        return P.models().map(function (n) {
          const locked = !P.canModel(n);
          return { value: n, label: n, desc: d[n] || "", locked: locked, cost: LM.plans.costOf(models[n]), badge: locked ? LM.plans.PLANS[LM.plans.cheapestFor("model", models[n])].label : "" };
        });
      },
      getModel: modelName, onModel: P.setModel, onLocked: P.setModel,
      getEffort: function () { return S.prefs().thinking; }, onEffort: function (k) { S.setPref({ thinking: k }); }
    });
  }

  function modelMenu() {
    const d = LM.config.modelDescriptions || {}, cur = modelName();
    U.menu(document.querySelector("#bot-attach .attach-btn"), P.models().map(function (n) {
      return { icon: "chip", label: P.shortModel(n), note: P.canModel(n) ? tr(d[n] || "") : "Pro", on: n === cur, act: function () { P.setModel(n); els.input.focus(); } };
    }));
  }

  /* ================= moving around ================= */

  function showPage(page, sub) {
    ui.page = page;
    ui.sub = sub || "";
    els.chat.hidden = page !== "chat";
    els.head.classList.toggle("away", page !== "chat");
    els.pane.hidden = page === "chat";
    if (page === "tasks") P.tasks(els.pane);
    else if (page === "you") P.you(els.pane, ui.sub);
    if (page !== "chat") els.pane.scrollTop = 0;
    if (page === "chat" && ui.shownFor !== thread().id) render(); else refresh();
    els.view.classList.add("show-chat");
    if (page === "chat") { bottom(); A.paint(els.chat); }
  }
  function open(id) {
    if (callHost && callHost.thread !== id) LM.voice.stop();
    if (thread().id !== id) { S.setActive(id); setReply(null); U.closePanel(); }
    ui.shownFor = null;
    showPage("chat");
    if (id === "lumi") P.meetLumi();
    if (wide.matches) els.input.focus();
  }
  function showCompanions() {
    if (wide.matches) {
      const shut = document.querySelector(".app.side-collapsed .side-reopen [data-side-toggle]");
      if (shut) shut.click();
      els.search.focus();
    } else els.view.classList.remove("show-chat");
    els.list.classList.add("nudge");
    setTimeout(function () { els.list.classList.remove("nudge"); }, 900);
  }

  /* Wide: one sidebar and one bar at the top, so the list moves into the app's
     sidebar and the chat's name into the top bar. Narrow: like the phone app. */
  function place() {
    const slot = document.getElementById("side-bot"), bar = document.querySelector(".topbar-right");
    const on = wide.matches && slot && bar;
    if (on) { slot.appendChild(els.listPane); bar.parentNode.insertBefore(els.head, bar); }
    else { els.view.insertBefore(els.listPane, els.view.firstChild); els.chat.insertBefore(els.head, els.scroll); }
    els.view.classList.toggle("one-side", !!on);
  }

  function edit(t) { (S.isGroup(t) ? P.editGroup : P.editCompanion)(t, function () { ui.shownFor = null; showPage("chat"); }); }
  function remove(t) {
    return U.confirm(tr("Delete {name}?", { name: t.name }), tr("This deletes the whole conversation too."), tr("Delete")).then(function (ok) {
      if (!ok) return false;
      if (run && run.thread === t) stop();
      S.removeThread(t);
      ui.shownFor = null;
      showPage("chat");
      return true;
    });
  }
  function clearChat(t) {
    U.confirm(tr("Clear this chat?"), tr("This deletes your conversation with {name} on this computer.", { name: t.name }), tr("Clear")).then(function (ok) {
      if (!ok) return;
      if (run && run.thread === t) stop();
      S.clearThread(t);
      render();
    });
  }

  function moreMenu(at) {
    const t = thread(), group = S.isGroup(t);
    U.menu(at, (run ? [{ label: tr("Stop response"), icon: "stop", act: stop }, null] : []).concat(group ? [] : [
      { label: tr("Morning brief"), icon: "sun", act: function () { brief("morning"); } },
      { label: tr("Evening check-in"), icon: "moon", act: function () { brief("evening"); } }, null
    ]).concat(S.calls.of(t.id).length ? [{ label: tr("Call history"), icon: "history", act: function () { P.history(t); } }] : [],
      t.builtIn ? [] : [{ label: tr("Edit"), icon: "pencil", act: function () { edit(t); } }], [null,
      { label: tr("Clear this chat"), icon: "trash", danger: true, act: function () { clearChat(t); } }],
      t.builtIn ? [] : [{ label: tr("Delete"), icon: "trash", danger: true, act: function () { remove(t); } }]));
  }

  /* ================= on time: reminders, alarms, the daily check-in ================= */

  function onRemind(items) {
    items.slice(0, 3).forEach(function (x) { S.notify(x.title, C.todo.dueText(x), function () { goTo(function () { showPage("tasks"); }); }); });
    LM.ui.toast(items.length > 1 ? tr("{n} reminders are due", { n: items.length }) : tr("Reminder: {title}", { title: items[0].title }), "ok");
  }
  function goTo(fn) {
    const tab = document.querySelector('[data-view="bot"]');
    if (els.view.hidden && tab) tab.click();
    fn();
  }

  function onAlarm(a, late) {
    const title = tr(a.kind === "timer" ? "Timer done" : "Alarm");
    const s = U.sheet({ label: title, cls: "narrow ba-sheet", html: '<span class="ba-ic">' + icon("bell") + "</span><h2>" + esc(a.title) + "</h2><p>" + esc(title + " · " + C.clock(a.at)) + (late ? "<br>" + te("Lumina wasn't running at that time.") : "") + '</p><button type="button" class="bot-primary wide">' + te("Stop") + "</button>", onClose: function () { clearTimeout(quiet); LM.botSound.stop(); } });
    const quiet = setTimeout(function () { LM.botSound.stop(); }, 120000);
    s.body.querySelector("button").addEventListener("click", s.close);
    if (!late) LM.botSound.ring(S.prefs().ringtone, true);
    S.notify(a.title, title, function () { /* the sheet is already up */ });
  }

  /* the companion texts first, or decides it has nothing worth saying */
  async function onCheckIn(slot) {
    if (LM.account && !LM.account.canSpace("bot")) return "skipped";
    if (LM.auth && LM.auth.isConfigured() && !(await LM.auth.getSession())) return "retry";
    if (busy() || navigator.onLine === false) return "retry";
    const c = S.companion(S.data.activeId);
    const turns = c.messages.filter(C.usable).slice(-C.HISTORY_CAP).map(function (x) { return { role: x.role, content: C.forModel(x), attachments: [] }; });
    turns.push({ role: "user", content: "(Daily check-in)" });
    try {
      const r = await ask({ system: C.systemPrompt(c, { todos: S.data.todos, canReact: false }) + "\n\n" + C.checkInInstructions(slot), turns: turns, memory: "read", daily: true });
      const text = C.noPolite(C.cleanCheckIn(r.text));
      if (!text) return "skipped";
      const m = { id: C.uid(), role: "assistant", content: text, raw: text, createdAt: Date.now(), daily: true };
      S.push(c, m);
      addRow(c, m);
      S.notify(c.name, text, function () { goTo(function () { open(c.id); }); });
      return "sent";
    } catch (e) { return e.kind === "network" ? "retry" : "skipped"; }
  }

  /* ================= start ================= */

  /* the parts drawn once; again when the language pack arrives */
  function labels() {
    drawChips();
    els.tabs.innerHTML = [["chat", "sparkle", "Chat"], ["tasks", "list", "Tasks"], ["you", "person", "You"]].map(function (x) {
      return '<button type="button" data-page="' + x[0] + '" aria-label="' + te(x[2]) + '" title="' + te(x[2]) + '">' + icon(x[1]) + "<span>" + te(x[2]) + "</span>" + (x[0] === "tasks" ? '<span class="bot-badge" hidden></span>' : "") + "</button>";
    }).join("");
    setMic("");
  }

  function init() {
    const id = function (x) { return document.getElementById(x); };
    els = { view: id("view-bot"), listPane: id("bot-list-pane"), head: id("bot-head"), list: id("bot-list"), search: id("bot-search"), tabs: id("bot-tabs"), chat: id("bot-chat-pane"), pane: id("bot-page"),
      headFace: id("bot-head-avatar"), name: id("bot-name"), status: id("bot-status"), used: id("bot-used"), call: id("bot-call"), more: id("bot-more"),
      scroll: id("bot-messages"), thread: id("bot-thread"), chips: id("bot-chips"), reply: id("bot-reply"), mentions: id("bot-mentions"),
      composer: id("bot-composer-area"), input: id("bot-input"), mic: id("bot-mic"), micNote: id("bot-mic-note"), send: id("bot-send") };
    if (!els.view) return;
    S.load();
    place();
    wide.addEventListener("change", place);

    ui.skills = LM.skillsUI.create({ section: "bot", mount: id("bot-attach"), input: els.input, chip: id("bot-skill-chip"), slashHost: els.composer, busy: function () { return S.isGroup(thread()); },
      commands: [{ id: "compact", description: tr("Swap the older messages for a summary, to free up context"), run: function () { compactChat(""); } }] });
    ui.tray = LM.attach.create({ mount: id("bot-attach"), tray: id("bot-attach-tray"), input: els.input, dropZone: els.chat, onChange: function () { ui.typedAt = Date.now(); refresh(); }, extras: [
      { id: "model", top: true, label: tr("Model"), desc: function () { return P.shortModel(modelName()); }, icon: icon("chip"), open: modelMenu },
      ui.skills.extra,
      { id: "connectors", label: tr("Connectors"), desc: function () { return S.prefs().useConnectors ? tr("Used when you ask about your apps") : tr("Off"); }, icon: icon("plug"),
        active: function () { return S.prefs().useConnectors; }, toggle: function () { S.setPref({ useConnectors: !S.prefs().useConnectors }); if (LM.connectors) LM.connectors.refresh(); } }
    ] });

    ui.effort = effortPicker(id("bot-effort"));
    ui.ring = LM.sidepane.ring(id("bot-ctx-ring"), {
      host: els.composer.querySelector(".composer"), tools: "Connector tools",
      estimate: function () { const t = thread(); return t && t.messages.length ? contextEstimate(t) : null; },
      compact: function () { compactChat(""); }, busy: busy
    });

    els.chips.addEventListener("click", function (e) {
      const b = e.target.closest("[data-chip]");
      if (!b) return;
      if (b.dataset.chip !== "remind") brief(b.dataset.chip);
      else { els.input.value = tr("Remind me to") + " "; els.input.focus(); autoGrow(); }
    });

    const can = LM.voice && LM.voice.available();
    els.call.hidden = !can;
    els.mic.hidden = !can;
    els.call.innerHTML = can ? LM.voice.icon : "";
    els.more.innerHTML = icon("more");
    els.mic.innerHTML = icon("mic");

    els.tabs.addEventListener("click", function (e) { const b = e.target.closest("[data-page]"); if (b) showPage(b.dataset.page); });
    els.list.addEventListener("click", function (e) { const b = e.target.closest(".bot-item"); if (b) open(b.dataset.id); });
    els.search.addEventListener("input", renderList);
    id("bot-new").addEventListener("click", function (e) {
      U.menu(e.currentTarget, [
        { label: tr("New companion"), icon: "person", act: function () { P.editCompanion(null, function (b) { open(b.id); }); } },
        { label: tr("New group chat"), icon: "group", act: function () { P.editGroup(null, function (g) { open(g.id); }); } }
      ]);
    });
    id("bot-back").addEventListener("click", function () { els.view.classList.remove("show-chat"); });
    id("bot-head-main").addEventListener("click", function () { const t = thread(); if (!t.builtIn) edit(t); else showCompanions(); });
    els.used.addEventListener("click", function () { if (LM.account.openUsage) LM.account.openUsage(); });
    els.call.addEventListener("click", startCall);
    els.more.addEventListener("click", function () { moreMenu(els.more); });
    els.mic.addEventListener("click", toggleMic);

    els.thread.addEventListener("click", function (e) { if (e.target.closest("[data-action='stop']")) stop(); else threadClick(e); });
    els.thread.addEventListener("change", function (e) {
      const sel = e.target.closest("[data-work-place]"), row = sel && sel.closest(".bm[data-id]"), t = thread(), m = row && t.messages.find(function (x) { return x.id === row.dataset.id; });
      if (m && m.work && sel.value) { W.choose(sel.value, m.work); updateRow(t, m); S.save(); }
    });
    els.thread.addEventListener("dblclick", function (e) {
      const m = held(e);
      if (!m) return;
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      react(thread(), m, "❤️");
    });
    els.thread.addEventListener("contextmenu", function (e) {
      const m = held(e);
      if (!m || String(window.getSelection() || "")) return; /* selected text keeps the normal menu */
      e.preventDefault();
      messageMenu({ x: e.clientX, y: e.clientY }, thread(), m);
    });
    els.scroll.addEventListener("scroll", function () {
      if (ui.gliding > Date.now()) return;
      ui.stick = els.scroll.scrollHeight - els.scroll.scrollTop - els.scroll.clientHeight < 80;
    });
    els.scroll.addEventListener("wheel", function () { ui.gliding = 0; }, { passive: true });
    /* the bubble grows while it writes itself in, and the box gets taller as you type */
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(function () { if (ui.stick && !els.thread.classList.contains("is-empty")) bottom(); });
      ro.observe(els.thread);
      ro.observe(els.scroll);
    }

    els.reply.addEventListener("click", function (e) { if (e.target.closest("button")) { setReply(null); els.input.focus(); } });
    els.mentions.addEventListener("click", function (e) { const b = e.target.closest("[data-name]"); if (b) mention(b.dataset.name); });
    els.send.addEventListener("click", send);
    /* a tap on Send, or on the bar around it, keeps the phone's keyboard open */
    els.send.parentNode.addEventListener("mousedown", function (e) {
      if (e.target === e.currentTarget || els.send.contains(e.target)) e.preventDefault();
    });
    els.input.addEventListener("input", autoGrow);
    els.input.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && ui.replyTo) { e.preventDefault(); setReply(null); return; }
      if (e.key === "Tab" && !els.mentions.hidden) { e.preventDefault(); mention(els.mentions.firstElementChild.dataset.name); return; }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send();
      }
    });

    window.addEventListener("online", resume);
    P.bind(els.pane, function (sub) { showPage("you", sub); }, function () { return ui.page === "tasks"; });
    S.onChange(function (what) {
      if (what === "todos") P.syncTodo();
      if (what === "todos") { if (ui.page === "tasks") P.tasks(els.pane); else if (ui.page === "chat" && !thread().messages.length) render(); }
      if (what === "alarms" && ui.page === "you" && ui.sub === "alarms") P.you(els.pane, "alarms");
      if (what === "prefs") ui.effort.refresh();
      if (what === "bots") { ui.shownFor = null; if (ui.page === "chat") render(); }
      refresh();
    });
    S.follow(busy);
    labels();
    document.addEventListener("lumina:i18n", function () { labels(); render(); });
    document.addEventListener("lumina:plan", function () { ui.effort.refresh(); refresh(); });
    document.addEventListener("lumina:usage", refresh);
    render();
    showPage("chat");
    els.view.classList.remove("show-chat");
    S.start({ onRemind: onRemind, onAlarm: onAlarm, onCheckIn: onCheckIn });
  }

  function onVisible() {
    if (!els.view) return;
    S.seen();
    if (ui.page === "chat") { render(); if (wide.matches) els.input.focus(); } else showPage(ui.page, ui.sub);
    if (thread().id === "lumi" && (!LM.account || LM.account.canSpace("bot"))) P.meetLumi();
  }

  LM.bot = {
    init: init, onVisible: onVisible, stop: stop, start: resume, /* once signed in */ openFiles: function () { if (ui.tray) ui.tray.open(); },
    /* for the other bot files */
    messageEl: messageEl, userName: userName, voiceOf: voiceOf, remove: remove, showCompanions: showCompanions,
    clearAll: function () { stop(); S.data.bots.concat(S.data.groups).forEach(S.clearThread); ui.shownFor = null; showPage("chat"); }
  };
})();
