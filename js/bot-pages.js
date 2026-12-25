/* Lumina AI — Lumina Bot: every screen that isn't the chat. Tasks, You (the
   bot's settings), the companion and group editors, call history, reports and
   the "Meet Lumi" hello. The same screens as the iPhone app (ios-bot/…/Views),
   laid out for a wide window. js/bot.js opens them.                        */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const C = LM.botCore, S = LM.botStore, U = LM.botUI, A = LM.botAvatar;
  const tr = C.tr, esc = U.esc, icon = U.icon;
  const te = function (s, v) { return esc(tr(s, v)); };
  const isDesktop = S.isDesktop;

  /* ================= Tasks ================= */

  function todoRow(x) {
    const late = C.todo.overdue(x), due = C.todo.dueText(x);
    return '<li class="td-row' + (x.done ? " done" : "") + (late ? " late" : "") + '" data-todo="' + x.id + '">' +
      '<button type="button" class="td-check" data-act="toggle" aria-pressed="' + x.done + '" aria-label="' + te(x.done ? "Mark not done" : "Mark done") + '">' + (x.done ? icon("check") : "") + "</button>" +
      '<button type="button" class="td-main" data-act="edit"><span class="td-title">' + esc(x.title) + "</span>" +
        (due && !x.done ? '<span class="td-due">' + (x.remind ? icon("bell") : "") + esc(due) + "</span>" : "") + "</button>" +
      (x.byCompanion ? '<span class="td-by" title="' + te("Added by your companion") + '">' + icon("sparkle") + "</span>" : "") +
      '<button type="button" class="td-del" data-act="delete" aria-label="' + te("Delete") + '" title="' + te("Delete") + '">' + icon("trash") + "</button></li>";
  }

  function tasks(el) {
    const b = S.todos.buckets();
    const part = function (name, items) {
      return items.length ? '<section class="bp-sec"><h3>' + te(name) + '</h3><ul class="bp-group">' + items.map(todoRow).join("") + "</ul></section>" : "";
    };
    el.innerHTML = '<div class="bp-wrap"><header class="bp-head"><h2>' + te("Tasks") + '</h2><button type="button" class="bot-round" data-act="new" aria-label="' + te("Add a to-do") + '" title="' + te("Add a to-do") + '">' + icon("plus") + "</button></header>" +
      (S.data.todos.length
        ? part("Overdue", b.overdue) + part("Today", b.today) + part("Upcoming", b.upcoming) + part("Anytime", b.anytime) + part("Done", b.done.slice(0, 50))
        : '<div class="bp-empty">' + icon("list") + "<h3>" + te("Your list is empty") + "</h3><p>" + te("Add something here, or tell your companion \"remind me to…\" and it lands here.") +
          '</p><button type="button" class="bot-primary" data-act="new">' + te("Add a to-do") + "</button></div>") + "</div>";
    mark();
  }
  function tasksClick(e) {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const row = b.closest("[data-todo]");
    if (b.dataset.act === "new") { editTodo(null); return; }
    if (!row) return;
    const id = row.dataset.todo;
    if (b.dataset.act === "toggle") S.todos.toggle(id);
    else if (b.dataset.act === "delete") S.todos.remove(id);
    else editTodo(S.data.todos.find(function (x) { return x.id === id; }));
  }

  /* the open to-do stands out in the list */
  function mark() {
    document.querySelectorAll("#bot-page .td-row").forEach(function (r) { r.classList.toggle("on", !!todoOpen && r.dataset.todo === todoOpen.id); });
  }

  const sw = function (name, label, on, note) {
    return '<label class="bp-row bp-switch"><span class="bp-label"><span>' + te(label) + "</span>" + (note ? "<small>" + esc(note) + "</small>" : "") + '</span><input type="checkbox" class="bsw" name="' + name + '"' + (on ? " checked" : "") + "></label>";
  };

  let todoOpen = null; /* the to-do beside the chat: { id, close } */
  /* the list changed: close a to-do that is gone, keep its Done button right */
  function syncTodo() {
    if (!todoOpen) return;
    const x = S.data.todos.find(function (y) { return y.id === todoOpen.id; });
    if (!x) { todoOpen.close(); return; }
    todoOpen.done(x.done);
  }

  function editTodo(x) {
    const at = x && x.due ? x.due : Date.now() + 3600000;
    const s = U.panel({ title: tr(x ? "Edit to-do" : "New to-do"), cls: "narrow", onClose: function () { todoOpen = null; mark(); }, html:
      '<form class="td-form"><textarea name="title" class="bf" rows="2" maxlength="140" placeholder="' + te("What needs doing?") + '" aria-label="' + te("What needs doing?") + '">' + esc(x ? x.title : "") + "</textarea>" +
      '<div class="bp-group">' + sw("hasDue", "Due", !!(x && x.due)) +
        '<div class="td-when">' + sw("allDay", "All day", !!(x && x.allDay)) +
        '<label class="bp-row"><span class="bp-label">' + te("When") + '</span><span class="td-times"><input class="bf" type="date" name="day" value="' + C.ymd(at) + '"><input class="bf" type="time" name="time" value="' + C.hm(at) + '"></span></label>' +
        sw("remind", "Remind me", x ? !!x.remind : true) + "</div></div>" +
      '<p class="bp-note"></p>' +
      (x && x.byCompanion ? '<p class="td-from">' + icon("sparkle") + te("Added by your companion") + "</p>" : "") +
      '<div class="bsheet-foot">' + (x ? '<button type="button" class="bot-plain danger" data-del>' + te("Delete") + "</button>" : "") + '<span class="grow"></span>' + (x ? '<button type="button" class="bot-ghost" data-done></button>' : "") + '<button type="submit" class="bot-primary">' + te("Save") + "</button></div></form>" });
    const f = s.body.querySelector("form"), doneBtn = f.querySelector("[data-done]");
    if (x) {
      todoOpen = { id: x.id, close: s.close, done: function (on) { doneBtn.textContent = tr(on ? "Mark not done" : "Mark done"); } };
      todoOpen.done(x.done);
      doneBtn.addEventListener("click", function () { S.todos.toggle(x.id); });
    }
    mark();
    function sync() {
      f.querySelector(".td-when").hidden = !f.hasDue.checked;
      f.time.hidden = f.allDay.checked;
      f.querySelector(".bp-note").textContent = f.hasDue.checked && f.remind.checked
        ? tr(f.allDay.checked ? "You'll get a notification at 9:00 that day, if Lumina is open." : "You'll get a notification at that time, if Lumina is open.") : "";
      f.querySelector("[type=submit]").disabled = !f.title.value.trim();
    }
    f.addEventListener("input", sync);
    f.title.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); } });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      const title = f.title.value.trim();
      if (!title) return;
      const d = f.hasDue.checked && f.day.value ? C.parseDate(f.day.value + (f.allDay.checked || !f.time.value ? "" : " " + f.time.value)) : null;
      const remind = !!d && f.remind.checked;
      if (remind) S.askNotify();
      if (x) S.todos.update(x.id, { title: title, due: d ? d.at : null, allDay: !!(d && d.allDay), remind: remind });
      else S.todos.add(title, d ? d.at : null, !!(d && d.allDay), remind, false);
      s.close();
    });
    const del = f.querySelector("[data-del]");
    if (del) del.addEventListener("click", function () { S.todos.remove(x.id); s.close(); });
    sync();
    f.title.focus();
  }

  /* ================= You ================= */

  const FLASH = "Lumina Flash 1.5";
  function modelName() { return S.prefs().model; }
  function models() {
    const cfg = LM.config, old = cfg.legacyModels || [];
    return Object.keys(cfg.models).filter(function (n) { return old.indexOf(n) < 0; })
      .sort(function (a, b) { return (b === FLASH) - (a === FLASH); }); /* the free one first */
  }
  const canModel = function (n) { return !LM.account || LM.account.canModel(n); };
  const shortModel = function (n) { return String(n).replace(/^Lumina /, ""); };
  function setModel(n) {
    if (!canModel(n)) { LM.account.upgrade(tr("{model} needs a paid plan.", { model: n })); return false; }
    S.setPref({ model: n });
    return true;
  }

  const row = function (ic, label, value, go, extra) {
    const inner = '<span class="bp-ic">' + (ic.charAt(0) === "<" ? ic : icon(ic)) + '</span><span class="bp-label">' + te(label) + '</span><span class="bp-val">' + esc(value || "") + "</span>" + icon("right", "bp-go");
    return /\.html/.test(go) ? '<a class="bp-row" href="' + go + '">' + inner + "</a>" : '<button type="button" class="bp-row" data-go="' + go + '"' + (extra || "") + ">" + inner + "</button>";
  };
  const group = function (rows, note) { return '<div class="bp-group">' + rows.filter(Boolean).join("") + "</div>" + (note ? '<p class="bp-note">' + esc(note) + "</p>" : ""); };
  const sub = function (title, body) {
    return '<div class="bp-wrap"><header class="bp-head"><button type="button" class="bot-round" data-go="" aria-label="' + te("Back") + '">' + icon("left") + "</button><h2>" + te(title) + "</h2></header>" + body + "</div>";
  };

  function checkInText() {
    return S.checkInOn() ? C.clock(C.nextSlot(S.prefs().checkInMinutes)) : tr("Off");
  }
  function checkInStatus() {
    const st = S.data.checkin;
    if (!S.checkInOn() || !st.slot) return "";
    const day = C.dayText(st.slot);
    return { sent: tr("Last one: {day}", { day: day }), skipped: tr("{day}: nothing worth saying, so no message", { day: day }), chatted: tr("{day}: skipped, you had just talked", { day: day }),
      late: tr("{day}: skipped, Lumina wasn't open at that time", { day: day }), paused: tr("Paused after three you didn't open. Say anything in the chat to start again.") }[st.why] || "";
  }

  const PAGES = {
    "": function () {
      const acct = LM.account ? LM.account.state : { plan: "", name: "" };
      const name = LM.bot.userName();
      const plan = LM.plans && LM.plans.PLANS[acct.plan];
      const lead = S.companion(S.data.activeId);
      const theme = LM.themes.THEMES.find(function (x) { return x.id === LM.storage.getSettings().appearance.theme; });
      return '<div class="bp-wrap"><header class="bp-head"><h2>' + te("You") + "</h2></header>" +
        '<div class="bp-group"><div class="bp-row bp-me"><span class="bp-face">' + esc((name || "?").charAt(0).toUpperCase()) + '</span><span class="bp-label"><span>' + esc(name) + "</span></span></div></div>" +
        group([row("person", "Account", plan ? plan.label : "", "settings.html")]) +
        group([
          row(A.html(lead, 28), "Companion", lead.name, "companions"),
          row("chip", "Model", shortModel(modelName()), "model"),
          row("bulb", "Memory", "", "settings.html#sec-memory"),
          row("chat", "Daily check-in", checkInText(), "checkin")
        ]) +
        group([
          row("palette", "Appearance", theme ? tr(theme.name) : "", "settings.html#sec-appearance"),
          row("wave", "Voice and sound", "", "voice"),
          row("plug", "Connectors", "", "marketplace.html?tab=installed&type=connectors"),
          row("bell", "Alarms and timers", S.data.alarms.length ? String(S.data.alarms.length) : "", "alarms"),
          row("info", "About", "", "about")
        ]) + "</div>";
    },

    model: function () {
      const cur = modelName(), d = LM.config.modelDescriptions || {};
      return sub("Model", '<div class="bp-group">' + models().map(function (n) {
        return '<button type="button" class="bp-row" data-model="' + esc(n) + '" aria-pressed="' + (n === cur) + '"><span class="bp-label"><span>' + esc(shortModel(n)) + "</span><small>" + te(d[n] || "") + "</small></span>" +
          (n === cur ? icon("check", "bp-on") : canModel(n) ? "" : '<span class="bp-val">Pro</span>') + "</button>";
      }).join("") + '</div><p class="bp-note">' + te("Flash is quick and on the free plan; bigger models need Pro and use your daily limit faster.") + "</p>");
    },

    checkin: function () {
      const m = S.prefs().checkInMinutes, status = checkInStatus(), name = S.companion(S.data.activeId).name;
      return sub("Daily check-in", '<div class="bp-group">' + sw("checkIn", "Daily check-in", S.checkInOn(), status) +
        (S.checkInOn() ? '<label class="bp-row"><span class="bp-label">' + te("Time") + '</span><input class="bf" type="time" name="checkInTime" value="' + String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0") + '"></label>' : "") +
        '</div><p class="bp-note">' + te("Once a day at most, {name} texts you first, using what Lumina remembers about you and your list. If there's nothing worth saying, it skips the day. It also skips a day you've just talked, and stops after three you didn't open.", { name: name }) + "</p>" +
        '<p class="bp-note">' + te(isDesktop ? "Lumina has to be running at that time. Closing the window keeps it in the tray; quitting doesn't." : "This page has to be open at that time. The desktop app keeps running in the background, so it works better there.") + "</p>" +
        (S.checkInOn() && !S.canNotify() ? '<button type="button" class="bot-ghost" data-notify>' + te("Turn on notifications") + "</button>" : ""));
    },

    voice: function () {
      const p = S.prefs();
      const range = function (name, label, min, max, val) { return '<label class="bp-row"><span class="bp-label">' + te(label) + '</span><input type="range" name="' + name + '" min="' + min + '" max="' + max + '" step="0.05" value="' + val + '"><output>' + Math.round(val * 100) + "%</output></label>"; };
      const vs = function (lang) { return LM.voice.voicesFor(lang); };
      const voices = S.data.bots.map(function (b) {
        const mine = (p.voices || {})[b.id] || {};
        const sel = function (lang, label) {
          const l = vs(lang);
          return '<label class="bv-pick"><small>' + te(label) + '</small><select class="bf" data-voice="' + b.id + '" data-lang="' + lang + '"' + (l.length ? "" : " disabled") + '><option value="">' + te(l.length ? "Automatic" : "None installed") + "</option>" +
            l.map(function (v) { return '<option value="' + esc(v.voiceURI) + '"' + (mine[lang] === v.voiceURI ? " selected" : "") + ">" + esc(v.name) + "</option>"; }).join("") + "</select></label>";
        };
        return '<div class="bp-row bv-row"><span class="bp-ic">' + A.html(b, 28) + '</span><span class="bp-label" data-no-i18n>' + esc(b.name) + '</span><span class="bv-picks">' + sel("en", "English") + sel("th", "Thai") +
          '</span><button type="button" class="bot-round" data-sample="' + b.id + '" aria-label="' + te("Hear {name}", { name: b.name }) + '">' + icon("play") + "</button></div>";
      }).join("");
      return sub("Voice and sound",
        "<h3>" + te("Voice chat") + "</h3>" + '<div class="bp-group">' +
          range("voiceSpeed", "Speaking speed", 0.7, 1.3, p.voiceSpeed) + range("voiceVolume", "Voice volume", 0.2, 1, p.voiceVolume) + "</div>" +
        "<h3>" + te("Voices") + "</h3>" + '<div class="bp-group">' + voices + "</div>" +
        '<p class="bp-note">' + te(LM.tts.own ? "The ones marked Natural are Lumina's own and run on this computer. The first voice chat in a language downloads them once. The others come with Windows." : "These are the voices installed on this computer. On Windows, add more in Settings > Time & language > Speech; the ones named Natural sound best.") + "</p>" +
        "<h3>" + te("Sound") + "</h3>" + '<div class="bp-group">' + sw("callSounds", "Call sounds", p.callSounds) + sw("replySound", "Sound when a reply arrives", p.replySound) + "</div>" +
        "<h3>" + te("Alarm sound") + "</h3>" + '<div class="bp-group">' + LM.botSound.TONES.map(function (t) {
          return '<button type="button" class="bp-row" data-tone="' + t.id + '" aria-pressed="' + (t.id === p.ringtone) + '"><span class="bp-label">' + te(t.name) + "</span>" + (t.id === p.ringtone ? icon("check", "bp-on") : "") + "</button>";
        }).join("") + "</div>");
    },

    alarms: function () {
      const l = S.alarms.all();
      return sub("Alarms and timers", l.length ? '<div class="bp-group">' + l.map(function (a) {
        return '<div class="bp-row"><span class="bp-ic">' + icon("clock") + '</span><span class="bp-label"><span>' + esc(a.title) + "</span><small>" + esc(C.dayText(a.at) + ", " + C.clock(a.at)) + '</small></span><button type="button" class="bot-ghost" data-alarm="' + a.id + '">' + te("Cancel") + "</button></div>";
      }).join("") + '</div><p class="bp-note">' + te("They ring while Lumina is running, so don't count on one to wake you if this computer sleeps.") + "</p>"
        : '<div class="bp-empty">' + icon("clock") + "<h3>" + te("No alarms or timers") + "</h3><p>" + te("Ask your companion: \"set a timer for 10 minutes\".") + "</p></div>");
    },

    about: function () {
      return sub("About", '<div class="bp-group">' + row("info", "Privacy", "", "privacy.html") + row("info", "Terms", "", "terms.html") + "</div>" +
        '<p class="bp-note">' + te("Your companions are AI, and they can be wrong. Chats, companions and your list stay on this computer; messages go to Lumina's server to get a reply. Memory is kept in your Lumina account.") + "</p>" +
        '<div class="bp-group"><button type="button" class="bp-row danger" data-clear-all><span class="bp-label">' + te("Clear all chats") + "</span></button></div>");
    }
  };

  function you(el, page) {
    el.innerHTML = (PAGES[page] || PAGES[""])();
    A.paint(el);
  }

  let sampling = null;
  function sample(id) {
    const b = S.companion(id), lang = /^th/.test(navigator.language || "") ? "th-TH" : "en-US";
    const text = lang === "th-TH" ? "สวัสดี เราชื่อ" + b.name + " วันนี้เป็นไงบ้าง" : "Hey, it's " + b.name + ". How's your day going?";
    if (sampling) sampling.cancel();
    LM.tts.warm([lang]);
    sampling = LM.tts.line(text, Object.assign({ lang: lang }, LM.bot.voiceOf(id, lang)));
    sampling.play(function () { /* started */ }, function () { sampling = null; });
  }

  /* one set of listeners for both pages; go(page) moves inside You */
  function bind(el, go, isTasks) {
    el.addEventListener("click", function (e) {
      if (isTasks()) { tasksClick(e); return; }
      const hit = function (a) { const b = e.target.closest("[" + a + "]"); return b ? (b.getAttribute(a) || " ") : null; };
      let v;
      const g = e.target.closest("[data-go]");
      if (g) { if (g.dataset.go === "companions") LM.bot.showCompanions(); else go(g.dataset.go); }
      else if ((v = hit("data-model"))) { if (setModel(v)) go("model"); }
      else if ((v = hit("data-tone"))) { S.setPref({ ringtone: v }); LM.botSound.ring(v, false); go("voice"); }
      else if ((v = hit("data-sample"))) sample(v);
      else if ((v = hit("data-alarm"))) { S.alarms.remove(v); go("alarms"); }
      else if (hit("data-notify")) S.askNotify().then(function (ok) { if (!ok) LM.ui.toast(tr("Notifications are blocked. Allow them for Lumina in your browser or system settings."), "warn"); go("checkin"); });
      else if (hit("data-clear-all")) {
        U.confirm(tr("Clear all chats?"), tr("This deletes every conversation with your companions and groups on this computer. Your companions and to-do list stay."), tr("Clear")).then(function (ok) { if (ok) LM.bot.clearAll(); });
      }
    });
    el.addEventListener("change", function (e) {
      const t = e.target, p = {};
      if (t.dataset.voice) {
        const all = Object.assign({}, S.prefs().voices);
        all[t.dataset.voice] = Object.assign({}, all[t.dataset.voice]);
        all[t.dataset.voice][t.dataset.lang] = t.value;
        S.setPref({ voices: all });
        return;
      }
      if (t.name === "checkIn") {
        if (t.checked) S.askNotify();
        S.setPref({ checkIn: t.checked ? "on" : "off" });
        go("checkin");
      } else if (t.name === "checkInTime") {
        const m = /^(\d+):(\d+)$/.exec(t.value);
        if (m) S.setPref({ checkInMinutes: +m[1] * 60 + +m[2] });
      } else if (t.type === "checkbox") { p[t.name] = t.checked; S.setPref(p); }
      else if (t.type === "range") { p[t.name] = +t.value; S.setPref(p); }
    });
    el.addEventListener("input", function (e) { if (e.target.type === "range") e.target.nextElementSibling.textContent = Math.round(e.target.value * 100) + "%"; });
  }

  /* ================= companions and groups ================= */

  /* photo -> square data URL, small enough to keep in the browser */
  async function photo(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement("canvas"), n = Math.min(img.width, img.height);
      c.width = c.height = 160;
      c.getContext("2d").drawImage(img, (img.width - n) / 2, (img.height - n) / 2, n, n, 0, 0, 160, 160);
      return c.toDataURL("image/jpeg", 0.85);
    } finally { URL.revokeObjectURL(url); }
  }

  /* b: one of yours, or null for a new one */
  function editCompanion(b, done) {
    const d = Object.assign({ look: b ? b.look : Math.floor(Math.random() * C.COLORS.length), pfp: b ? b.pfp : null }, A.look(b || {}));
    let tab = "body";
    const s = U.sheet({ title: b ? b.name : tr("New companion"), cls: "be-sheet", html:
      '<form><div class="be-top"><span class="be-face"></span><div class="be-photo"><button type="button" class="bot-ghost" data-photo></button><button type="button" class="bot-plain" data-nophoto>' + te("Remove photo") + '</button><input type="file" accept="image/*" hidden></div></div>' +
      '<label class="be-field"><span>' + te("Name") + '</span><input class="bf" name="name" maxlength="32" autocomplete="off" value="' + esc(b ? b.name : "") + '"></label>' +
      '<label class="be-field"><span>' + te("Vibe") + '</span><textarea class="bf" name="persona" rows="3" maxlength="400" placeholder="' + te("Who are they? How do they talk?") + '">' + esc(b ? b.persona : "") + "</textarea></label>" +
      '<div class="be-looks"><div class="be-tabs" role="tablist" aria-label="' + te("Look") + '">' + [["body", "Shape"], ["face", "Face"], ["look", "Colour"]].map(function (x) {
        return '<button type="button" role="tab" data-tab="' + x[0] + '">' + te(x[1]) + "</button>";
      }).join("") + '</div><div class="be-picks" role="tabpanel"></div></div>' +
      '<div class="bsheet-foot">' + (b ? '<button type="button" class="bot-plain danger" data-del>' + te("Delete") + "</button>" : "") + '<span class="grow"></span><button type="submit" class="bot-primary">' + te("Save") + "</button></div></form>" });
    const f = s.body.querySelector("form"), file = f.querySelector("input[type=file]");
    /* one tab's choices, sorted into groups: faces and shapes are shown on the
       companion as it is now, so what you see is what you get */
    function picks() {
      const pick = function (v, name, style, inner) { return '<button type="button" role="radio" data-' + tab + '="' + v + '" title="' + esc(name) + '" aria-label="' + esc(name) + '"' + style + ">" + inner + "</button>"; };
      const one = {
        body: function (id) { const x = A.SHAPES.find(function (y) { return y.id === id; }); return pick(id, tr(x.name), "", A.html({ look: d.look, face: d.face, body: id }, 56) + "<small>" + te(x.name) + "</small>"); },
        face: function (i) { return pick(i, tr(A.FACES[i].name), "", A.html({ look: d.look, face: i, body: d.body }, 50)); },
        look: function (i) { const c = C.COLORS[i]; return pick(i, tr("Colour {n}", { n: i + 1 }), ' style="background:' + (c[0] === c[1] ? c[0] : "linear-gradient(135deg," + c[0] + "," + c[1] + ")") + '"', ""); }
      }[tab];
      f.querySelector(".be-picks").innerHTML = { body: A.SHAPE_GROUPS, face: A.FACE_GROUPS, look: C.COLOR_GROUPS }[tab].map(function (g) {
        return '<div class="be-group"><h4>' + te(g[0]) + '</h4><div class="be-' + tab + '" role="radiogroup" aria-label="' + te(g[0]) + '">' + g[1].map(one).join("") + "</div></div>";
      }).join("");
    }
    function paint(all) {
      f.querySelector(".be-face").innerHTML = A.html(d, 112, { live: true });
      f.querySelector(".be-looks").hidden = !!d.pfp;
      f.querySelector("[data-photo]").textContent = tr(d.pfp ? "Change photo" : "Use a photo");
      f.querySelector("[data-nophoto]").hidden = !d.pfp;
      if (all) picks();
      f.querySelectorAll("[data-tab]").forEach(function (x) { x.setAttribute("aria-selected", String(x.dataset.tab === tab)); });
      f.querySelectorAll(".be-picks [role=radio]").forEach(function (x) { x.setAttribute("aria-checked", String(x.dataset[tab] === String(d[tab]))); });
      f.querySelector("[type=submit]").disabled = !f.name.value.trim();
      A.paint(f);
    }
    f.addEventListener("input", function () { f.querySelector("[type=submit]").disabled = !f.name.value.trim(); });
    f.addEventListener("click", function (e) {
      const x = e.target.closest("button");
      if (!x) return;
      if (x.dataset.tab) { tab = x.dataset.tab; paint(true); }
      else if (x.dataset.body) { d.body = x.dataset.body; paint(); }
      else if (x.dataset.look) { d.look = +x.dataset.look; paint(); }
      else if (x.dataset.face) { d.face = +x.dataset.face; paint(); }
      else if ("photo" in x.dataset) { file.value = ""; file.click(); }
      else if ("nophoto" in x.dataset) { d.pfp = null; paint(true); }
      else if ("del" in x.dataset) LM.bot.remove(b).then(function (gone) { if (gone) s.close(); });
    });
    file.addEventListener("change", function () {
      if (file.files[0]) photo(file.files[0]).then(function (url) { d.pfp = url; paint(); }, function () { LM.ui.toast(tr("Couldn't read that picture. Try a JPG or PNG."), "error"); });
    });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      const name = f.name.value.trim();
      if (!name) return;
      const v = Object.assign({}, d, { name: name, persona: f.persona.value.trim(), color: C.COLORS[d.look][0], shape: "50%", updatedAt: Date.now() });
      if (b) Object.assign(b, v);
      else { b = Object.assign({ id: C.uid(), messages: [], createdAt: Date.now() }, v); S.data.bots.push(b); }
      S.save();
      s.close();
      done(b);
    });
    paint(true);
    f.name.focus();
  }

  function editGroup(g, done) {
    const picked = g ? g.members.slice() : [];
    const s = U.sheet({ title: g ? g.name : tr("New group chat"), cls: "narrow", html:
      '<form><label class="be-field"><span>' + te("Name") + '</span><input class="bf" name="name" maxlength="32" autocomplete="off" placeholder="' + te("The crew") + '" value="' + esc(g ? g.name : "") + '"></label>' +
      '<h3 class="bg-count"></h3><div class="bp-group bg-list"></div><p class="bp-note">' + te("Each message you send gets one reply from every companion in the group, in turn, then they wait for you. That's 2 to 4 replies per message, and each one counts toward your daily limit.") + "</p>" +
      '<div class="bsheet-foot">' + (g ? '<button type="button" class="bot-plain danger" data-del>' + te("Delete") + "</button>" : "") + '<span class="grow"></span><button type="submit" class="bot-primary">' + te("Save") + "</button></div></form>" });
    const f = s.body.querySelector("form");
    function paint() {
      f.querySelector(".bg-count").textContent = tr("Who's in it ({n} of {max})", { n: picked.length, max: C.MAX_MEMBERS });
      f.querySelector(".bg-list").innerHTML = S.data.bots.map(function (b) {
        const on = picked.indexOf(b.id) >= 0;
        return '<button type="button" class="bp-row" data-id="' + b.id + '" aria-pressed="' + on + '"' + (!on && picked.length >= C.MAX_MEMBERS ? " disabled" : "") + '><span class="bp-ic">' + A.html(b, 32) + '</span><span class="bp-label">' + esc(b.name) + '</span><span class="bg-tick">' + (on ? icon("check") : "") + "</span></button>";
      }).join("");
      f.querySelector("[type=submit]").disabled = picked.length < 2;
      A.paint(f);
    }
    f.addEventListener("click", function (e) {
      const x = e.target.closest("button");
      if (!x) return;
      if (x.dataset.id) {
        const i = picked.indexOf(x.dataset.id);
        if (i >= 0) picked.splice(i, 1); else picked.push(x.dataset.id);
        paint();
      } else if ("del" in x.dataset) LM.bot.remove(g).then(function (gone) { if (gone) s.close(); });
    });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      const name = f.name.value.trim() || picked.map(function (id) { return S.companion(id).name; }).join(", ").slice(0, 32);
      if (g) Object.assign(g, { name: name, members: picked });
      else { g = { id: C.uid(), name: name, members: picked, messages: [], createdAt: Date.now(), updatedAt: Date.now() }; S.data.groups.push(g); }
      S.save();
      s.close();
      done(g);
    });
    paint();
    f.name.focus();
  }

  /* ================= calls ================= */

  const callLines = function (t, id) { return t.messages.filter(function (m) { return m.call === id; }); };
  const when = function (at) { return new Date(at).toLocaleString(C.locale(), { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); };
  function callLength(t, id) {
    const r = S.calls.get(id), l = callLines(t, id);
    if (r && r.endedAt) return C.durationText(r.endedAt - r.startedAt);
    return l.length ? C.durationText(l[l.length - 1].createdAt - l[0].createdAt) : "";
  }

  function transcript(t, id) {
    const r = S.calls.get(id), lines = callLines(t, id);
    const s = U.panel({ title: r ? r.title : t.name, cls: "bc-sheet", html: '<div class="bc-top"><span class="bc-ic">' + icon("phone") + "</span><strong>" + esc(when(r ? r.startedAt : (lines[0] || {}).createdAt || Date.now())) +
      "</strong><small>" + esc(callLength(t, id)) + " · " + te("{n} lines", { n: lines.length }) + '</small></div><div class="bot-thread"></div>' });
    const box = s.body.querySelector(".bot-thread");
    if (!lines.length) box.innerHTML = '<p class="bot-none">' + te("Nothing was said on this call.") + "</p>";
    lines.forEach(function (m) { box.appendChild(LM.bot.messageEl(t, m, true)); });
    A.paint(box);
  }

  function history(t) {
    const l = S.calls.of(t.id);
    const s = U.panel({ title: tr("Call history"), cls: "narrow", html: l.length ? '<div class="bp-group">' + l.map(function (r) {
      const said = callLines(t, r.id).find(function (m) { return m.role === "user"; });
      return '<button type="button" class="bp-row" data-call="' + r.id + '"><span class="bp-ic bc-ic">' + icon("phone") + '</span><span class="bp-label"><span>' + esc(when(r.startedAt)) + "</span><small>" + (said ? esc(said.content) : te("Nothing was said")) + '</small></span><span class="bp-val">' + esc(callLength(t, r.id)) + "</span></button>";
    }).join("") + "</div>" : '<p class="bot-none">' + te("No calls yet.") + "</p>" });
    s.body.addEventListener("click", function (e) { const b = e.target.closest("[data-call]"); if (b) transcript(t, b.dataset.call); });
  }

  /* ================= report a reply ================= */

  const REASONS = [["harmful", "Harmful or unsafe"], ["wrong", "Wrong or made up"], ["inappropriate", "Rude or inappropriate"], ["other", "Something else"]];
  function report(t, m, who, done) {
    let reason = "";
    const s = U.sheet({ title: tr("Report reply"), cls: "narrow", html: '<blockquote class="br-quote"><strong>' + esc(who.name) + "</strong>" + esc(m.content.slice(0, 400)) + "</blockquote><h3>" + te("What's wrong with it?") + '</h3><form><div class="bp-group">' +
      REASONS.map(function (r) { return '<button type="button" class="bp-row" data-reason="' + r[0] + '" aria-pressed="false"><span class="bp-label">' + te(r[1]) + '</span><span class="bg-tick"></span></button>'; }).join("") +
      '</div><textarea class="bf" name="note" rows="2" maxlength="500" placeholder="' + te("Add details (optional)") + '" aria-label="' + te("Add details (optional)") + '"></textarea>' +
      '<p class="bp-note">' + te("The reply, your note and the few messages before it go to the Lumina team to review. It's not sent to {name}, and the chat stays on this computer.", { name: who.name }) + '</p><p class="br-error" role="alert"></p>' +
      '<div class="bsheet-foot"><span class="grow"></span><button type="submit" class="bot-primary" disabled>' + te("Send") + "</button></div></form>" });
    const f = s.body.querySelector("form"), go = f.querySelector("[type=submit]"), err = f.querySelector(".br-error");
    f.addEventListener("click", function (e) {
      const b = e.target.closest("[data-reason]");
      if (!b) return;
      reason = b.dataset.reason;
      f.querySelectorAll("[data-reason]").forEach(function (x) {
        const on = x === b;
        x.setAttribute("aria-pressed", String(on));
        x.querySelector(".bg-tick").innerHTML = on ? icon("check") : "";
      });
      go.disabled = false;
    });
    f.addEventListener("submit", async function (e) {
      e.preventDefault();
      go.disabled = true;
      err.textContent = "";
      const i = t.messages.indexOf(m);
      try {
        const session = LM.auth && LM.auth.isConfigured() ? await LM.auth.getSession() : null;
        const res = await fetch("/api/report", {
          method: "POST",
          headers: Object.assign({ "Content-Type": "application/json" }, session ? { Authorization: "Bearer " + session.access_token } : {}),
          body: JSON.stringify({ app: isDesktop ? "desktop" : "bot", reason: reason, note: f.note.value.trim(), message: m.content, model: LM.ai.resolveModelId(modelName()), companion: who.name,
            context: t.messages.slice(Math.max(0, i - 4), i).filter(C.usable).map(function (x) { return { role: x.role, text: x.content }; }) })
        });
        if (!res.ok) {
          const j = await res.json().catch(function () { return {}; });
          throw new Error(j.error && j.error.code === "reports_off" ? tr("Reports aren't switched on yet. Please try again later.") : tr("Couldn't send the report. Please try again."));
        }
        m.reported = true;
        S.save();
        s.close();
        done();
      } catch (x) {
        err.textContent = x instanceof TypeError ? tr("Couldn't send the report. Please try again.") : x.message;
        go.disabled = false;
      }
    });
  }

  /* ================= Meet Lumi ================= */

  const K_MET = "lumina_bot_met_lumi";
  function meetLumi() {
    try { if (localStorage.getItem(K_MET)) return; localStorage.setItem(K_MET, "1"); } catch (e) { return; }
    const line = function (ic, s) { return "<li>" + icon(ic) + "<span>" + te(s) + "</span></li>"; };
    const s = U.sheet({ label: tr("Hi, I'm Lumi"), cls: "narrow bm-sheet", html: A.html(S.companion("lumi"), 180, { live: true }) + "<h2>" + te("Hi, I'm Lumi") + "</h2><p>" + te("A little moon who lives in your computer.") + '</p><ul class="bm-lines">' +
      line("sparkle", "I notice the small stuff you tell me and bring it back up later.") + line("star", "Finish something and it's one more star. I keep count.") + line("moon", "I'm a night owl, so I'm around when the day gets quiet.") +
      '</ul><button type="button" class="bot-primary wide">' + te("Hi, Lumi") + "</button><small>" + te("Prefer someone else? Pick another companion or make your own any time.") + "</small>" });
    s.body.querySelector(".bot-primary").addEventListener("click", s.close);
    const face = s.body.querySelector("canvas");
    setTimeout(function () { A.mood(face, "happy"); setTimeout(function () { A.mood(face, "idle"); }, 1600); }, 700);
  }

  LM.botPages = { tasks: tasks, you: you, bind: bind, editTodo: editTodo, syncTodo: syncTodo, editCompanion: editCompanion, editGroup: editGroup,
    transcript: transcript, history: history, callLength: callLength, callLines: callLines, report: report, meetLumi: meetLumi,
    models: models, canModel: canModel, shortModel: shortModel, setModel: setModel };
})();
