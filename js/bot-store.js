/* Lumina AI — Lumina Bot: what is saved, and what happens on time.
   Everything stays in this browser (or the desktop app's profile):
     lumina_bots_v1         companions, groups and their chats
     lumina_bot_todos_v1    the to-do list
     lumina_bot_calls_v1    the call log (what was said is in the chat)
     lumina_bot_alarms_v1   alarms and timers you added
     lumina_bot_checkin_v1  the daily check-in's bookkeeping
   The clock below fires reminders, alarms and the check-in while Lumina is
   open; the desktop app keeps running in the tray, so that is most of the
   day. With two tabs open only one of them runs it.                       */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const C = LM.botCore;
  const KEYS = { bots: "lumina_bots_v1", todos: "lumina_bot_todos_v1", calls: "lumina_bot_calls_v1",
    alarms: "lumina_bot_alarms_v1", checkin: "lumina_bot_checkin_v1", emoji: "lumina_bot_emoji_v1" };
  const isDesktop = !!window.luminaDesktop;

  const data = { bots: [], groups: [], activeId: "lumi", activeGroupId: null, todos: [], calls: [], alarms: [], checkin: {}, emoji: [] };
  const listeners = [];
  let warned = false;

  function read(key, empty) {
    try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v === null ? empty : v; }
    catch (e) { return empty; }
  }
  function write(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); return true; }
    catch (e) {
      if (!warned && LM.ui) { warned = true; LM.ui.toast(C.tr("Storage is full, so new messages may not be saved. Clear a chat you don't need."), "error"); }
      return false;
    }
  }
  function changed(what) { listeners.forEach(function (fn) { fn(what); }); }
  function list(v) { return Array.isArray(v) ? v.filter(Boolean) : []; }

  function loadBots() {
    const s = C.migrate(read(KEYS.bots, null));
    data.bots = s.bots; data.groups = s.groups; data.activeId = s.activeId; data.activeGroupId = s.activeGroupId;
  }
  function load() {
    loadBots();
    data.bots.concat(data.groups).forEach(function (t) { t.messages = C.settle(t.messages); });
    data.todos = list(read(KEYS.todos, []));
    data.calls = list(read(KEYS.calls, []));
    data.alarms = list(read(KEYS.alarms, []));
    data.checkin = read(KEYS.checkin, {}) || {};
    data.emoji = list(read(KEYS.emoji, []));
  }

  function saveBots() {
    write(KEYS.bots, { v: 2, bots: data.bots, groups: data.groups, activeId: data.activeId, activeGroupId: data.activeGroupId });
  }

  /* ---------- chats ---------- */

  const byId = function (l, id) { return l.find(function (x) { return x.id === id; }) || null; };
  function companion(id) { return byId(data.bots, id); }
  function thread(id) { return companion(id) || byId(data.groups, id); }
  function isGroup(t) { return !!(t && t.members); }
  function members(g) { return g.members.map(companion).filter(Boolean); }
  function active() { return (data.activeGroupId && byId(data.groups, data.activeGroupId)) || companion(data.activeId) || data.bots[0]; }
  function setActive(id) {
    if (byId(data.groups, id)) data.activeGroupId = id;
    else { data.activeGroupId = null; data.activeId = id; }
    saveBots();
  }
  function push(t, m) {
    t.messages.push(m);
    if (t.messages.length > C.STORE_CAP) t.messages = t.messages.slice(-C.STORE_CAP);
    t.updatedAt = Date.now();
    saveBots();
  }
  function fileIds(t) {
    const ids = [];
    t.messages.forEach(function (m) { (m.attachments || []).forEach(function (a) { ids.push(a.id); }); });
    return ids;
  }
  function clearThread(t) {
    if (LM.attach) LM.attach.removeStored(fileIds(t));
    t.messages = [];
    data.calls = data.calls.filter(function (c) { return c.thread !== t.id; });
    write(KEYS.calls, data.calls);
    saveBots();
  }
  function removeThread(t) {
    clearThread(t);
    if (isGroup(t)) data.groups = data.groups.filter(function (g) { return g.id !== t.id; });
    else {
      data.bots = data.bots.filter(function (b) { return b.id !== t.id; });
      /* a group needs two: one left alone goes with its companion */
      data.groups.forEach(function (g) { g.members = g.members.filter(function (id) { return id !== t.id; }); });
      data.groups.filter(function (g) { return g.members.length < 2; }).forEach(clearThread);
      data.groups = data.groups.filter(function (g) { return g.members.length >= 2; });
    }
    if (!thread(data.activeId)) data.activeId = "lumi";
    if (!thread(data.activeGroupId)) data.activeGroupId = null;
    saveBots();
  }

  /* ---------- to-dos ---------- */

  function saveTodos() { write(KEYS.todos, data.todos); changed("todos"); }
  const todos = {
    all: function () { return data.todos; },
    buckets: function () { return C.todo.buckets(data.todos); },
    add: function (title, due, allDay, remind, byCompanion) {
      const x = C.todo.make(title, due, allDay, remind, byCompanion);
      data.todos.push(x);
      saveTodos();
      return x;
    },
    update: function (id, patch) {
      const x = byId(data.todos, id);
      if (!x) return;
      /* a new time rings again */
      if (patch.due !== x.due || patch.allDay !== x.allDay || patch.remind !== x.remind) delete x.reminded;
      Object.assign(x, patch);
      saveTodos();
    },
    toggle: function (id) {
      const x = byId(data.todos, id);
      if (!x) return;
      x.done = !x.done;
      x.doneAt = x.done ? Date.now() : null;
      saveTodos();
    },
    complete: function (title) {
      const x = C.todo.match(data.todos, title);
      if (x) todos.toggle(x.id);
      return x;
    },
    remove: function (id) { data.todos = data.todos.filter(function (x) { return x.id !== id; }); saveTodos(); }
  };

  /* ---------- calls ---------- */

  const calls = {
    begin: function (t) {
      const r = { id: C.uid(), thread: t.id, title: t.name, startedAt: Date.now(), endedAt: null };
      data.calls = data.calls.concat(r).slice(-200);
      write(KEYS.calls, data.calls);
      return r;
    },
    finish: function (id) { const r = byId(data.calls, id); if (r && !r.endedAt) { r.endedAt = Date.now(); write(KEYS.calls, data.calls); } },
    get: function (id) { return byId(data.calls, id); },
    of: function (t) { return data.calls.filter(function (c) { return c.thread === t; }).reverse(); }
  };

  /* ---------- emoji you react with ---------- */

  const emoji = {
    recent: function () { return data.emoji; },
    note: function (e) { data.emoji = [e].concat(data.emoji.filter(function (x) { return x !== e; })).slice(0, 24); write(KEYS.emoji, data.emoji); },
    quick: function () { return Array.from(new Set(data.emoji.concat(["❤️", "👍", "😂", "😮", "😢", "🙏"]))).slice(0, 6); }
  };

  /* ---------- alarms and timers ---------- */

  const alarms = {
    all: function () { return data.alarms.slice().sort(function (a, b) { return a.at - b.at; }); },
    add: function (p) {
      const a = { id: p.id, kind: p.kind, title: p.title, at: p.kind === "timer" ? Date.now() + p.seconds * 1000 : p.start };
      data.alarms = data.alarms.filter(function (x) { return x.id !== a.id; }).concat(a);
      write(KEYS.alarms, data.alarms);
      changed("alarms");
      return a;
    },
    remove: function (id) { data.alarms = data.alarms.filter(function (x) { return x.id !== id; }); write(KEYS.alarms, data.alarms); changed("alarms"); }
  };

  /* ---------- settings (settings.bot) ---------- */

  function prefs() { return LM.storage.getSettings().bot; }
  function setPref(patch) { LM.storage.updateSection("bot", patch); changed("prefs"); }
  /* On in the desktop app, which runs all day. A website tab usually isn't
     open at that hour, so there it waits until you turn it on. */
  function checkInOn() { const v = prefs().checkIn; return v === "on" || (v !== "off" && isDesktop); }

  /* ---------- notifications ---------- */

  function canNotify() { return "Notification" in window && Notification.permission === "granted"; }
  /* call from a click: the browser only asks then */
  function askNotify() {
    if (!("Notification" in window) || Notification.permission !== "default") return Promise.resolve(canNotify());
    return Promise.resolve(Notification.requestPermission()).then(canNotify, function () { return false; });
  }
  function notify(title, body, onClick) {
    if (!canNotify()) return;
    try {
      const n = new Notification(title, { body: body, icon: "assets/icons/icon-192.png" });
      n.onclick = function () {
        n.close();
        window.focus();
        if (isDesktop && window.luminaDesktop.show) window.luminaDesktop.show();
        onClick();
      };
    } catch (e) { /* Android only allows them from the service worker */ }
  }

  /* ---------- the clock ---------- */

  /* A hidden window's own timers slow down to one a minute, which would ring
     a timer late; a worker's don't. */
  function every(ms, fn) {
    try {
      const w = new Worker(URL.createObjectURL(new Blob(["setInterval(function () { postMessage(0); }, " + ms + ");"], { type: "text/javascript" })));
      w.onmessage = fn;
      w.onerror = function () { w.terminate(); setInterval(fn, ms); };
    } catch (e) { setInterval(fn, ms); }
  }

  /* o: { onRemind(items), onAlarm(alarm, late), onCheckIn(slot) -> Promise } */
  let busy = false;
  function tick(o, now) {
    now = now || Date.now();
    const due = data.todos.filter(function (x) {
      const at = C.todo.remindAt(x);
      return !x.done && at && at <= now && x.reminded !== at;
    });
    if (due.length) {
      due.forEach(function (x) { x.reminded = C.todo.remindAt(x); });
      saveTodos();
      o.onRemind(due);
    }
    data.alarms.filter(function (a) { return a.at <= now; }).forEach(function (a) {
      alarms.remove(a.id);
      o.onAlarm(a, now - a.at > 5 * 60000);
    });
    const st = data.checkin;
    if (checkInOn() && !st.since) { st.since = now; write(KEYS.checkin, st); }
    if (busy) return;
    const lead = companion(data.activeId);
    const last = lead && lead.messages.filter(function (m) { return m.role === "user" && !m.checkIn; }).pop();
    const job = C.checkInDue({ on: checkInOn(), minutes: prefs().checkInMinutes, now: now, state: st, lastUserAt: last ? last.createdAt : 0 });
    if (!job) return;
    if (job.act === "skip") { st.slot = job.slot; st.why = job.why; write(KEYS.checkin, st); return; }
    busy = true;
    o.onCheckIn(job.slot).then(function (r) {   /* "sent", "skipped", or "retry" while offline */
      if (r !== "retry") {
        st.slot = job.slot;
        st.why = r;
        if (r === "sent") st.unanswered = (st.unanswered || 0) + 1;
        write(KEYS.checkin, st);
      }
    }).finally(function () { setTimeout(function () { busy = false; }, 60000); });
  }

  function start(o) {
    const go = function () { tick(o); every(5000, function () { tick(o); }); };
    if (navigator.locks && navigator.locks.request) navigator.locks.request("lumina-bot-clock", function () { go(); return new Promise(function () { /* held until this tab closes */ }); });
    else go();
  }

  /* you wrote, or opened the chat: check-ins aren't going unanswered */
  function seen() { if (data.checkin.unanswered) { data.checkin.unanswered = 0; write(KEYS.checkin, data.checkin); } }

  /* another tab changed something: take it, unless a reply is being written here */
  function follow(isBusy) {
    window.addEventListener("storage", function (e) {
      const k = Object.keys(KEYS).find(function (x) { return KEYS[x] === e.key; });
      if (!k || isBusy()) return;
      if (k === "bots") loadBots();
      else data[k] = read(e.key, k === "checkin" ? {} : []) || [];
      changed(k);
    });
  }

  LM.botStore = {
    data: data, isDesktop: isDesktop, load: load, save: saveBots, onChange: function (fn) { listeners.push(fn); },
    companion: companion, thread: thread, isGroup: isGroup, members: members, active: active, setActive: setActive,
    push: push, clearThread: clearThread, removeThread: removeThread,
    todos: todos, calls: calls, emoji: emoji, alarms: alarms,
    prefs: prefs, setPref: setPref, checkInOn: checkInOn,
    canNotify: canNotify, askNotify: askNotify, notify: notify, start: start, tick: tick, seen: seen, follow: follow
  };
})();
