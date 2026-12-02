/* Lumina AI — Scheduled tasks (client).
   A "Scheduled" page in the sidebar: create a task (a prompt + a
   schedule), and Lumina's server runs it at that time even when the app
   is closed, keeps the result, and sends a push notification.
   Server side: server/tasks.js (+ supabase/migrations/*_lumina_tasks.sql). */
(function () {
  "use strict";
  window.LM = window.LM || {};
  const ui = LM.ui;
  const esc = ui.escapeHtml;

  const API = "/api/tasks";
  const PUSH_API = "/api/push";
  const POLL_MS = 20000;

  const MODEL_LABELS = {
    "lumina-flash": "Flash 1.5",
    "lumina-comet": "Comet 1.0",
    "lumina-aurora": "Aurora 1.0",
    "lumina-eclipse": "Eclipse 1.0",
    "lumina-aurora-2": "Aurora 2.0",
    "lumina-eclipse-3": "Eclipse 3.0"
  };
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const SCHEDULE_LABELS = { once: "Once", hourly: "Every hour", daily: "Every day", weekdays: "Weekdays", weekly: "Every week" };

  const ICON = {
    plus: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    play: '<svg class="icon" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z"/></svg>',
    edit: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
    trash: '<svg class="icon"><use href="#i-trash"/></svg>',
    close: '<svg class="icon"><use href="#i-close"/></svg>',
    bell: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
    ok: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>',
    err: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/></svg>',
    chat: '<svg class="icon"><use href="#i-chat"/></svg>',
    copy: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>'
  };

  const state = { tasks: [], runs: [], limit: 0, loaded: false, error: "", visible: false, busy: false };
  let root = null;
  let pollTimer = 0;
  let sheet = null;

  /* ---------------- api ---------------- */

  async function token() {
    try {
      if (!LM.auth || !LM.auth.isConfigured()) return "";
      const s = await LM.auth.getSession();
      return s && s.access_token ? s.access_token : "";
    } catch (e) { return ""; }
  }

  async function call(method, url, body) {
    const t = await token();
    const headers = { "Content-Type": "application/json" };
    if (t) headers.Authorization = "Bearer " + t;
    let r;
    try {
      r = await fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw new Error("You're offline. Check your connection and try again.");
    }
    const data = await r.json().catch(function () { return {}; });
    if (!r.ok) {
      const err = new Error((data.error && data.error.message) || "Something went wrong (" + r.status + ").");
      err.code = data.error && data.error.code;
      err.status = r.status;
      throw err;
    }
    return data;
  }

  async function load() {
    try {
      const d = await call("GET", API);
      state.tasks = d.tasks || [];
      state.runs = (d.runs || []).sort(function (a, b) { return new Date(b.started_at) - new Date(a.started_at); });
      state.limit = d.limit || 0;
      state.error = "";
    } catch (e) {
      state.error = e.message;
      state.errorCode = e.code;
    }
    state.loaded = true;
    updateBadge();
    if (state.visible) render();
  }

  /* ---------------- formatting ---------------- */

  function hhmm(t) { return String(t || "09:00").slice(0, 5); }

  function clock(t) {
    const p = hhmm(t).split(":");
    const d = new Date(2000, 0, 1, +p[0], +p[1]);
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  function describe(t) {
    switch (t.schedule) {
      case "once":
        return t.run_at ? "Once, " + new Date(t.run_at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Once";
      case "hourly": return "Every hour at :" + hhmm(t.at_time).slice(3);
      case "daily": return "Every day at " + clock(t.at_time);
      case "weekdays": return "Weekdays at " + clock(t.at_time);
      case "weekly": return "Every " + DAYS[t.weekday == null ? 1 : t.weekday] + " at " + clock(t.at_time);
    }
    return "";
  }

  function relative(iso) {
    const ms = new Date(iso).getTime() - Date.now();
    const abs = Math.abs(ms);
    const rtf = new Intl.RelativeTimeFormat([], { numeric: "auto" });
    if (abs < 60000) return ms > 0 ? "in under a minute" : "just now";
    if (abs < 3600000) return rtf.format(Math.round(ms / 60000), "minute");
    if (abs < 86400000) return rtf.format(Math.round(ms / 3600000), "hour");
    return rtf.format(Math.round(ms / 86400000), "day");
  }

  function when(iso) {
    const d = new Date(iso);
    const sameDay = d.toDateString() === new Date().toDateString();
    return sameDay
      ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function showLegacy() {
    try { return !!LM.storage.getSettings().ai.showLegacyModels; } catch (e) { return false; }
  }

  function runsOf(taskId) { return state.runs.filter(function (r) { return r.task_id === taskId; }); }
  function unseen() { return state.runs.filter(function (r) { return !r.seen && r.status !== "running"; }).length; }

  /* ---------------- sidebar badge ---------------- */

  function updateBadge() {
    const n = unseen();
    ["tasks-badge", "tab-tasks-badge"].forEach(function (id) {
      const b = document.getElementById(id);
      if (!b) return;
      b.hidden = !n;
      b.textContent = n > 9 ? "9+" : String(n);
    });
  }

  /* ---------------- page ---------------- */

  function pushStatus() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    if (!navigator.serviceWorker || !("PushManager" in window) || !("Notification" in window)) {
      return ios && !standalone ? "ios-install" : "unsupported";
    }
    return Notification.permission; /* default | granted | denied */
  }

  function banner() {
    const s = pushStatus();
    if (s === "granted" || s === "unsupported") return "";
    if (s === "ios-install") {
      return '<div class="tk-banner">' + ICON.bell +
        '<p>To be notified when a task finishes on iPhone, add Lumina to your Home Screen (Share → Add to Home Screen) and open it from there. Tasks still run either way.</p></div>';
    }
    if (s === "denied") {
      return '<div class="tk-banner">' + ICON.bell +
        '<p>Notifications are blocked for Lumina. Turn them on in your browser or system settings to hear when a task finishes.</p></div>';
    }
    return '<div class="tk-banner">' + ICON.bell +
      '<p>Get a notification when a task finishes, even when Lumina is closed.</p>' +
      '<button type="button" class="btn btn-primary tk-banner-btn" data-act="push">Turn on</button></div>';
  }

  function taskCard(t) {
    const runs = runsOf(t.id);
    const last = runs[0];
    const fresh = runs.filter(function (r) { return !r.seen && r.status !== "running"; }).length;
    let status;
    if (!t.enabled) status = t.schedule === "once" && t.last_run_at ? "Finished" : "Paused";
    else if (t.next_run_at) status = "Next run " + relative(t.next_run_at);
    else status = "Scheduled";
    let lastLine = "";
    if (last) {
      const cls = last.status === "ok" ? "ok" : last.status === "error" ? "err" : "run";
      const label = last.status === "running" ? "Running now…" : (last.status === "ok" ? "Ran " : "Failed ") + relative(last.started_at);
      lastLine = '<span class="tk-last ' + cls + '">' + (cls === "ok" ? ICON.ok : cls === "err" ? ICON.err : '<i class="tk-spin"></i>') +
        esc(label) + (fresh ? ' <b class="tk-new">' + fresh + " new</b>" : "") + "</span>";
    }
    return '<article class="tk-card' + (t.enabled ? "" : " is-off") + '" data-id="' + esc(t.id) + '">' +
      '<button type="button" class="tk-main" data-act="open" aria-label="Open results for ' + esc(t.title) + '">' +
        '<span class="tk-title">' + esc(t.title) + "</span>" +
        '<span class="tk-sched">' + esc(describe(t)) + " · " + esc(MODEL_LABELS[t.model] || t.model) + (t.web_search ? " · Web" : "") + "</span>" +
        '<span class="tk-meta">' + esc(status) + "</span>" +
        lastLine +
      "</button>" +
      '<div class="tk-side">' +
        '<label class="tk-switch" title="' + (t.enabled ? "Pause" : "Resume") + '"><input type="checkbox" data-act="toggle"' + (t.enabled ? " checked" : "") +
          ' aria-label="' + (t.enabled ? "Pause " : "Resume ") + esc(t.title) + '"><span></span></label>' +
        '<div class="tk-actions">' +
          '<button type="button" class="icon-btn" data-act="run" aria-label="Run now" title="Run now">' + ICON.play + "</button>" +
          '<button type="button" class="icon-btn" data-act="edit" aria-label="Edit" title="Edit">' + ICON.edit + "</button>" +
          '<button type="button" class="icon-btn" data-act="delete" aria-label="Delete" title="Delete">' + ICON.trash + "</button>" +
        "</div>" +
      "</div>" +
    "</article>";
  }

  function render() {
    if (!root) return;
    let body;
    if (!state.loaded) {
      body = '<div class="tk-loading"><i class="tk-spin"></i></div>';
    } else if (state.error) {
      const signIn = state.errorCode === "sign_in";
      body = '<div class="tk-empty"><h2>' + (signIn ? "Sign in to schedule tasks" : "Scheduled tasks aren't available") + "</h2><p>" + esc(state.error) + "</p>" +
        (signIn ? '<a class="btn btn-primary" href="login.html">Sign in</a>' : '<button type="button" class="btn" data-act="reload">Try again</button>') + "</div>";
    } else if (!state.tasks.length) {
      body = banner() +
        '<div class="tk-empty"><div class="tk-empty-icon">' + ICON.bell + "</div>" +
        "<h2>Let Lumina work on a schedule</h2>" +
        "<p>Give Lumina a task and a time. It runs on its own, even when the app is closed, and the result is waiting for you here.</p>" +
        '<div class="tk-ideas">' +
          ideaBtn("Morning briefing", "Give me a short briefing on today's most important tech and AI news, with one line on why each matters.", "weekdays", "08:00", true) +
          ideaBtn("Weekly planner", "Help me plan my week: suggest three priorities, a rough schedule, and one habit to focus on.", "weekly", "18:00", false) +
          ideaBtn("Daily word", "Teach me one useful, uncommon English word with its meaning, pronunciation and two example sentences.", "daily", "09:00", false) +
        "</div>" +
        '<button type="button" class="btn btn-primary" data-act="new">' + ICON.plus + " New task</button></div>";
    } else {
      body = banner() + '<div class="tk-list">' + state.tasks.map(taskCard).join("") + "</div>" +
        '<p class="tk-foot">' + state.tasks.length + " of " + state.limit + " tasks on your plan · Each run uses your daily limit like a chat message.</p>";
    }
    root.querySelector(".tk-body").innerHTML = body;
    const add = root.querySelector(".tk-add");
    add.hidden = !(state.loaded && !state.error && state.tasks.length);
  }

  function ideaBtn(title, prompt, schedule, time, web) {
    return '<button type="button" class="tk-idea" data-act="idea" data-title="' + esc(title) + '" data-prompt="' + esc(prompt) +
      '" data-schedule="' + schedule + '" data-time="' + time + '" data-web="' + (web ? 1 : 0) + '">' +
      "<b>" + esc(title) + "</b><span>" + esc(SCHEDULE_LABELS[schedule]) + " at " + esc(clock(time)) + "</span></button>";
  }

  /* ---------------- actions ---------------- */

  function taskById(id) { return state.tasks.find(function (t) { return t.id === id; }); }

  async function act(name, el) {
    const card = el.closest(".tk-card");
    const task = card ? taskById(card.dataset.id) : null;
    try {
      if (name === "new") return openEditor(null);
      if (name === "idea") {
        return openEditor({ title: el.dataset.title, prompt: el.dataset.prompt, schedule: el.dataset.schedule, at_time: el.dataset.time, web_search: el.dataset.web === "1" });
      }
      if (name === "reload") { state.loaded = false; render(); return load(); }
      if (name === "push") return enablePush(true);
      if (!task) return;
      if (name === "open") return openHistory(task);
      if (name === "edit") return openEditor(task);
      if (name === "toggle") {
        const on = el.checked;
        const d = await call("PATCH", API + "?id=" + encodeURIComponent(task.id), { enabled: on });
        replaceTask(d.task);
        ui.toast(on ? "Task resumed." : "Task paused.", "ok");
        return;
      }
      if (name === "run") {
        const d = await call("POST", API + "?id=" + encodeURIComponent(task.id) + "&run=1");
        replaceTask(d.task);
        ui.toast("Running within a minute. You'll be notified when it's done.", "ok");
        schedulePoll(8000);
        return;
      }
      if (name === "delete") {
        const yes = await ui.modal.confirm({ title: "Delete this task?", body: "“" + task.title + "” and all its results will be deleted.", confirmLabel: "Delete", danger: true });
        if (!yes) return;
        await call("DELETE", API + "?id=" + encodeURIComponent(task.id));
        state.tasks = state.tasks.filter(function (t) { return t.id !== task.id; });
        state.runs = state.runs.filter(function (r) { return r.task_id !== task.id; });
        render();
        updateBadge();
      }
    } catch (e) {
      ui.toast(e.message, "error");
      if (name === "toggle") el.checked = !el.checked;
    }
  }

  function replaceTask(t) {
    if (!t) return;
    const i = state.tasks.findIndex(function (x) { return x.id === t.id; });
    if (i >= 0) state.tasks[i] = t; else state.tasks.push(t);
    render();
  }

  /* ---------------- sheets ---------------- */

  function openSheet(title, html, cls) {
    if (!sheet) {
      sheet = document.createElement("dialog");
      sheet.addEventListener("click", function (e) { if (e.target === sheet) sheet.close(); });
      document.body.appendChild(sheet);
    }
    sheet.className = "acct-sheet tk-sheet" + (cls ? " " + cls : "");
    sheet.innerHTML = '<div class="sheet-inner"><div class="sheet-head"><h2 class="sheet-title">' + esc(title) + "</h2>" +
      '<button type="button" class="icon-btn sheet-close" aria-label="Close">' + ICON.close + "</button></div>" +
      '<div class="sheet-body">' + html + "</div></div>";
    sheet.querySelector(".sheet-close").addEventListener("click", function () { sheet.close(); });
    if (!sheet.open) sheet.showModal();
    return sheet;
  }

  function localDateTime(d) {
    const p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function openEditor(task) {
    const editing = !!(task && task.id);
    const t = Object.assign({ title: "", prompt: "", schedule: "daily", at_time: "09:00", weekday: new Date().getDay(), web_search: false, model: "" }, task || {});
    const models = Object.keys(MODEL_LABELS).filter(function (m) {
      const legacy = m === "lumina-aurora-2" || m === "lumina-eclipse-3";
      return !legacy || m === t.model || showLegacy();
    });
    if (!t.model) t.model = models.find(function (m) { return !LM.account || LM.account.canModel(m); }) || "lumina-flash";
    const soon = new Date(Date.now() + 3600000);
    soon.setMinutes(0, 0, 0);
    const runAt = t.run_at ? localDateTime(new Date(t.run_at)) : localDateTime(soon);

    const html =
      '<form class="tk-form" novalidate>' +
        '<label class="tk-field"><span>Name</span><input name="title" maxlength="80" required placeholder="Morning briefing" value="' + esc(t.title) + '"></label>' +
        '<label class="tk-field"><span>What should Lumina do?</span><textarea name="prompt" rows="5" maxlength="4000" required placeholder="Summarize today\'s top AI news in five bullet points.">' + esc(t.prompt) + "</textarea></label>" +
        '<div class="tk-row">' +
          '<label class="tk-field"><span>Repeat</span><select name="schedule">' +
            Object.keys(SCHEDULE_LABELS).map(function (k) { return '<option value="' + k + '"' + (t.schedule === k ? " selected" : "") + ">" + SCHEDULE_LABELS[k] + "</option>"; }).join("") +
          "</select></label>" +
          '<label class="tk-field" data-show="weekly"><span>Day</span><select name="weekday">' +
            DAYS.map(function (d, i) { return '<option value="' + i + '"' + (Number(t.weekday) === i ? " selected" : "") + ">" + d + "</option>"; }).join("") +
          "</select></label>" +
          '<label class="tk-field" data-show="daily weekdays weekly"><span>Time</span><input type="time" name="at_time" value="' + esc(hhmm(t.at_time)) + '"></label>' +
          '<label class="tk-field" data-show="hourly"><span>Minute past the hour</span><select name="minute">' +
            [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map(function (m) {
              const v = String(m).padStart(2, "0");
              return '<option value="' + v + '"' + (hhmm(t.at_time).slice(3) === v ? " selected" : "") + ">:" + v + "</option>";
            }).join("") +
          "</select></label>" +
          '<label class="tk-field" data-show="once"><span>Date and time</span><input type="datetime-local" name="run_at" value="' + esc(runAt) + '"></label>' +
        "</div>" +
        '<div class="tk-row">' +
          '<label class="tk-field"><span>Model</span><select name="model">' +
            models.map(function (m) {
              const locked = LM.account && !LM.account.canModel(m);
              return '<option value="' + m + '"' + (t.model === m ? " selected" : "") + (locked ? " disabled" : "") + ">" + MODEL_LABELS[m] + (locked ? " (upgrade)" : "") + "</option>";
            }).join("") +
          "</select></label>" +
          '<label class="tk-check"><input type="checkbox" name="web_search"' + (t.web_search ? " checked" : "") + "><span>Search the web first</span></label>" +
        "</div>" +
        '<p class="tk-hint">Times are in your time zone (' + esc(Intl.DateTimeFormat().resolvedOptions().timeZone) + "). Lumina can't ask you questions while a task runs, so say exactly what you want.</p>" +
        '<p class="tk-error" role="alert" hidden></p>' +
        '<div class="tk-form-actions">' +
          '<button type="button" class="btn btn-ghost" data-cancel>Cancel</button>' +
          '<button type="submit" class="btn btn-primary">' + (editing ? "Save" : "Create task") + "</button>" +
        "</div>" +
      "</form>";

    const s = openSheet(editing ? "Edit task" : "New task", html, "tk-editor");
    const form = s.querySelector("form");
    const sync = function () {
      const v = form.schedule.value;
      form.querySelectorAll("[data-show]").forEach(function (el) { el.hidden = el.dataset.show.split(" ").indexOf(v) < 0; });
    };
    form.schedule.addEventListener("change", sync);
    sync();
    s.querySelector("[data-cancel]").addEventListener("click", function () { s.close(); });
    if (!(LM.device && LM.device.mobile)) setTimeout(function () { (t.title ? form.prompt : form.title).focus(); }, 50);

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      const errEl = form.querySelector(".tk-error");
      const sched = form.schedule.value;
      const body = {
        title: form.title.value,
        prompt: form.prompt.value,
        model: form.model.value,
        web_search: form.web_search.checked,
        schedule: sched,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone
      };
      if (sched === "hourly") body.at_time = "00:" + form.minute.value;
      else if (sched !== "once") body.at_time = form.at_time.value || "09:00";
      if (sched === "weekly") body.weekday = Number(form.weekday.value);
      if (sched === "once") {
        const d = new Date(form.run_at.value);
        if (isNaN(d)) { errEl.textContent = "Pick a date and time."; errEl.hidden = false; return; }
        body.run_at = d.toISOString();
      }
      if (editing && !task.enabled && sched !== "once") body.enabled = task.enabled;
      if (editing && sched === "once" && body.run_at !== task.run_at) body.enabled = true;
      const btn = form.querySelector("[type=submit]");
      btn.disabled = true;
      errEl.hidden = true;
      try {
        const d = editing
          ? await call("PATCH", API + "?id=" + encodeURIComponent(task.id), body)
          : await call("POST", API, body);
        replaceTask(d.task);
        s.close();
        ui.toast(editing ? "Task saved." : "Task created. " + (d.task.next_run_at ? "First run " + relative(d.task.next_run_at) + "." : ""), "ok");
        if (!editing && pushStatus() === "default") enablePush(false);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
        if (err.code === "plan_required" && LM.account && LM.account.upgrade) { s.close(); LM.account.upgrade(err.message); }
      } finally {
        btn.disabled = false;
      }
    });
  }

  function openHistory(task) {
    const runs = runsOf(task.id);
    const list = runs.length
      ? '<ul class="tk-runs">' + runs.map(function (r) {
          const cls = r.status === "ok" ? "ok" : r.status === "error" ? "err" : "run";
          return '<li><button type="button" class="tk-run ' + cls + '" data-run="' + esc(r.id) + '"' + (r.status === "running" ? " disabled" : "") + ">" +
            (cls === "ok" ? ICON.ok : cls === "err" ? ICON.err : '<i class="tk-spin"></i>') +
            "<span>" + esc(when(r.started_at)) + "</span>" +
            "<em>" + esc(r.status === "running" ? "Running…" : r.status === "ok" ? "View result" : (r.error || "Failed")) + "</em>" +
            (!r.seen && r.status !== "running" ? '<b class="tk-dot" aria-label="new"></b>' : "") +
            "</button></li>";
        }).join("") + "</ul>"
      : '<p class="sheet-lead">No results yet. ' + (task.next_run_at ? "The first run is " + esc(relative(task.next_run_at)) + "." : "") + "</p>";
    const html = '<p class="tk-hsched">' + esc(describe(task)) + " · " + esc(MODEL_LABELS[task.model] || task.model) + "</p>" +
      '<div class="tk-prompt">' + esc(task.prompt) + "</div>" + list;
    const s = openSheet(task.title, html, "tk-history");
    s.querySelectorAll("[data-run]").forEach(function (b) {
      b.addEventListener("click", function () { openRun(b.dataset.run); });
    });
  }

  async function openRun(runId) {
    const s = openSheet("Result", '<div class="tk-loading"><i class="tk-spin"></i></div>', "tk-result");
    let run;
    try { run = (await call("GET", API + "?run=" + encodeURIComponent(runId))).run; }
    catch (e) { s.querySelector(".sheet-body").innerHTML = '<p class="sheet-lead">' + esc(e.message) + "</p>"; return; }
    const task = taskById(run.task_id) || { title: "Scheduled task", prompt: "", model: "lumina-flash" };
    s.querySelector(".sheet-title").textContent = task.title;
    const body = s.querySelector(".sheet-body");
    if (run.status === "error") {
      body.innerHTML = '<p class="tk-hsched">' + esc(when(run.started_at)) + '</p><div class="tk-fail">' + ICON.err + "<p>" + esc(run.error || "This run failed.") + "</p></div>";
    } else {
      body.innerHTML = '<p class="tk-hsched">' + esc(when(run.started_at)) + " · " + esc(MODEL_LABELS[task.model] || "") + "</p>" +
        '<div class="tk-output msg-content markdown-body">' + LM.markdown.render(run.output || "") + "</div>" +
        '<div class="tk-form-actions">' +
          '<button type="button" class="btn btn-ghost" data-copy>' + ICON.copy + " Copy</button>" +
          '<button type="button" class="btn btn-primary" data-continue>' + ICON.chat + " Continue in chat</button>" +
        "</div>";
      body.querySelector("[data-copy]").addEventListener("click", async function () {
        await ui.copyText(run.output || "");
        ui.toast("Copied.", "ok");
      });
      body.querySelector("[data-continue]").addEventListener("click", function () { continueInChat(task, run); s.close(); });
    }
    const local = state.runs.find(function (r) { return r.id === run.id; });
    if (local && !local.seen) { local.seen = true; updateBadge(); if (state.visible) render(); }
  }

  /* the run becomes an ordinary chat (prompt + answer) you can reply to */
  function continueInChat(task, run) {
    const id = "task-" + run.id;
    let conv = LM.storage.getConversation(id);
    if (!conv) {
      const names = LM.config && LM.config.models ? LM.config.models : {};
      const modelName = Object.keys(names).find(function (n) { return names[n] === task.model; }) || undefined;
      const at = new Date(run.started_at).getTime();
      conv = {
        id: id,
        title: task.title,
        createdAt: at,
        updatedAt: Date.now(),
        model: modelName,
        pinned: false,
        messages: [
          { id: ui.uid(), role: "user", content: task.prompt, createdAt: at },
          { id: ui.uid(), role: "assistant", content: run.output || "", createdAt: new Date(run.finished_at || run.started_at).getTime() }
        ]
      };
      if (!conv.model) delete conv.model;
      LM.storage.saveConversation(conv);
    }
    LM.app.switchView("chat");
    LM.chat.openConversation(id);
    LM.app.refreshSidebar();
  }

  /* ---------------- push notifications ---------------- */

  function b64ToBytes(b64) {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  /* ask: true when the user tapped "Turn on" (iOS only shows the prompt
     in response to a tap); false re-syncs silently when already allowed */
  async function enablePush(ask) {
    try {
      if (pushStatus() === "unsupported" || pushStatus() === "ios-install") return;
      let perm = Notification.permission;
      if (perm === "default" && ask) perm = await Notification.requestPermission();
      if (perm !== "granted") { if (state.visible) render(); return; }
      const reg = await navigator.serviceWorker.ready;
      const key = (await call("GET", PUSH_API)).publicKey;
      let sub = await reg.pushManager.getSubscription();
      if (sub) {
        /* subscribed with an older server key: start over */
        const cur = sub.options && sub.options.applicationServerKey;
        if (cur && btoa(String.fromCharCode.apply(null, new Uint8Array(cur))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") !== key) {
          await sub.unsubscribe();
          sub = null;
        }
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      await call("POST", PUSH_API, sub.toJSON());
      if (ask) ui.toast("Notifications are on.", "ok");
    } catch (e) {
      if (ask) ui.toast(e.message || "Couldn't turn on notifications.", "error");
    }
    if (state.visible) render();
  }

  /* ---------------- visibility, polling, deep links ---------------- */

  function schedulePoll(ms) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(async function () {
      if (document.hidden) return;
      await load();
      if (state.visible || state.runs.some(function (r) { return r.status === "running"; })) schedulePoll(POLL_MS);
    }, ms);
  }

  function markSeenSoon() {
    if (!unseen()) return;
    setTimeout(function () {
      if (!state.visible) return;
      call("POST", API + "?seen=1").then(function () {
        state.runs.forEach(function (r) { if (r.status !== "running") r.seen = true; });
        updateBadge();
      }).catch(function () { /* next load retries */ });
    }, 4000);
  }

  function onVisible() {
    state.visible = true;
    render();
    load().then(markSeenSoon);
    schedulePoll(POLL_MS);
  }
  function onHidden() {
    state.visible = false;
    clearTimeout(pollTimer);
  }

  function openFromLink(runId) {
    LM.app.switchView("tasks");
    openRun(runId);
  }

  function checkHash() {
    const m = /^#task-run=([0-9a-f-]{36})$/i.exec(location.hash);
    if (!m) return false;
    history.replaceState(null, "", location.pathname + location.search);
    openFromLink(m[1]);
    return true;
  }

  async function init() {
    root = document.getElementById("view-tasks");
    if (!root) return;
    root.innerHTML =
      '<div class="tk-wrap">' +
        '<header class="tk-head"><div><h1>Scheduled</h1><p>Tasks Lumina runs for you on a schedule, even when the app is closed.</p></div>' +
        '<button type="button" class="btn btn-primary tk-add" data-act="new" hidden>' + ICON.plus + "<span>New task</span></button></header>" +
        '<div class="tk-body"></div>' +
      "</div>";
    root.addEventListener("click", function (e) {
      const el = e.target.closest("[data-act]");
      if (!el || el.dataset.act === "toggle") return;
      act(el.dataset.act, el);
    });
    root.addEventListener("change", function (e) {
      if (e.target.dataset && e.target.dataset.act === "toggle") act("toggle", e.target);
    });

    const btn = document.getElementById("tasks-btn");
    if (btn) btn.addEventListener("click", function () { LM.app.switchView("tasks"); LM.app.closeDrawer(); });

    if (navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener("message", function (e) {
        if (e.data && e.data.type === "lumina-task-run" && e.data.id) openFromLink(e.data.id);
      });
    }
    window.addEventListener("hashchange", checkHash);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && (state.visible || state.loaded)) load();
    });

    if (!checkHash() && LM.auth && LM.auth.isConfigured() && (await token())) {
      load();
      if (pushStatus() === "granted") enablePush(false);
    }
  }

  LM.tasks = { init: init, onVisible: onVisible, onHidden: onHidden, reload: load };
})();
