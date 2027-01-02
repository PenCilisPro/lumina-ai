/* Lumina AI — "My computer": send Lumina Code work to your own computer.

   The Lumina desktop app (kept in the tray) or `lumina serve` registers
   the computer in Supabase (supabase/migrations/20261212000000_lumina_
   remote.sql) with the folders it allows. From the Code tab on the web
   you pick "Runs on: <computer> · <folder>"; a prompt becomes a task row,
   the computer runs Lumina Code in that folder, and this page shows its
   events as they come: text, tool steps, and questions that need your
   OK (Allow / Always / Deny). Everything goes through Row Level Security
   with your own session, so only your own devices and tasks are visible.

   The agent loop runs on the computer, so closing this page doesn't stop
   the work; opening the session again picks up where the events are.   */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K_TARGET = "lumina.remote.target.v1";
  const ONLINE_MS = 45000;
  const POLL_MS = 1500;
  const DEVICES_MS = 20000;
  const IN_APP = !!window.luminaDesktop;      /* the desktop app runs Lumina Code itself */

  let devices = [];
  let loaded = false;
  let lastLoad = 0;
  let loadErr = "";
  let chip = null;
  let menu = null;
  const listeners = [];

  function esc(s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); }
  /* a promise for the signed-in client, or null */
  function client() { return LM.auth && LM.auth.isConfigured && LM.auth.isConfigured() ? LM.auth.getClient() : Promise.resolve(null); }
  function online(d) { return !!d && d.accepting && Date.now() - Date.parse(d.last_seen) < ONLINE_MS; }

  /* ---------------- where Code runs ---------------- */

  function target() {
    if (IN_APP) return null;
    try {
      const t = JSON.parse(localStorage.getItem(K_TARGET) || "null");
      return t && t.deviceId && t.folderId ? t : null;
    } catch (e) { return null; }
  }
  function setTarget(t) {
    if (t) localStorage.setItem(K_TARGET, JSON.stringify({ deviceId: t.deviceId, folderId: t.folderId }));
    else localStorage.removeItem(K_TARGET);
    paintChip();
    listeners.forEach(function (f) { try { f(target()); } catch (e) { /* ignore */ } });
  }
  function deviceOf(t) { return t ? devices.find(function (d) { return d.id === t.deviceId; }) : null; }
  function folderOf(d, id) { return d ? (d.folders || []).find(function (f) { return f.id === id; }) : null; }

  async function loadDevices(force) {
    const c = await client();
    if (!c) { loadErr = "Sign in to see your computers."; return devices; }
    if (!force && Date.now() - lastLoad < 5000) return devices;
    lastLoad = Date.now();
    const r = await c.from("lumina_devices").select("id,name,kind,platform,folders,accepting,last_seen").order("last_seen", { ascending: false });
    if (r.error) {
      loadErr = /lumina_devices|relation|schema cache/i.test(r.error.message || "")
        ? "Remote work isn't set up on this Lumina server yet."
        : (r.error.message || "Couldn't load your computers.");
      return devices;
    }
    loadErr = "";
    devices = r.data || [];
    loaded = true;
    paintChip();
    return devices;
  }

  /* ---------------- the "Runs on" chip in the Code footer ---------------- */

  function chipText() {
    const t = target();
    if (!t) return { text: "Runs on: this browser", cls: "" };
    const d = deviceOf(t);
    if (!d) return { text: loaded ? "Runs on: a removed computer" : "Runs on: your computer", cls: loaded ? "is-off" : "" };
    const f = folderOf(d, t.folderId);
    return { text: d.name + " · " + (f ? f.name : "folder removed"), cls: online(d) && f ? "is-on" : "is-off" };
  }

  function paintChip() {
    if (!chip) return;
    const c = chipText();
    chip.className = "term-where " + c.cls;
    chip.innerHTML = '<span class="tw-dot" aria-hidden="true"></span><span class="tw-txt">' + esc(c.text) + "</span>";
    chip.title = target() ? "Lumina Code runs on your computer. Click to change." : "Run Lumina Code on your own computer";
  }

  function closeMenu() {
    if (!menu) return;
    menu.remove();
    menu = null;
    document.removeEventListener("mousedown", outside, true);
    document.removeEventListener("keydown", escKey, true);
  }
  function outside(e) { if (menu && !menu.contains(e.target) && e.target !== chip && !chip.contains(e.target)) closeMenu(); }
  function escKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeMenu(); } }

  function paintMenu() {
    if (!menu) return;
    const t = target();
    let html = '<div class="tw-h">Where Lumina Code runs</div>' +
      '<button type="button" class="tw-opt' + (!t ? " is-sel" : "") + '" data-local="1">' +
        '<span class="tw-name">This browser</span><span class="tw-sub">Answers only, no files</span></button>';
    if (!loaded && !loadErr) html += '<div class="tw-note">Loading your computers…</div>';
    devices.forEach(function (d) {
      const on = online(d);
      html += '<div class="tw-dev"><span class="tw-dot ' + (on ? "is-on" : "is-off") + '"></span>' + esc(d.name) +
        '<span class="tw-state">' + (on ? "online" : d.accepting ? "offline" : "paused") + "</span></div>";
      if (!(d.folders || []).length) html += '<div class="tw-note">No folders allowed yet. Add one in the desktop app\'s Settings.</div>';
      (d.folders || []).forEach(function (f) {
        const sel = t && t.deviceId === d.id && t.folderId === f.id;
        html += '<button type="button" class="tw-opt tw-folder' + (sel ? " is-sel" : "") + '" data-dev="' + esc(d.id) + '" data-folder="' + esc(f.id) + '">' +
          '<span class="tw-name">' + esc(f.name) + "</span>" + '<span class="tw-sub">' + esc(f.path || "") + "</span></button>";
      });
    });
    if (loadErr) html += '<div class="tw-note">' + esc(loadErr) + "</div>";
    else if (loaded && !devices.length) {
      html += '<div class="tw-note">No computers yet. In the Lumina desktop app, open Settings → Background &amp; remote and turn on “Take work from my phone”, or run <code>lumina serve</code> in a folder.</div>';
    }
    menu.innerHTML = html;
  }

  async function toggleMenu() {
    if (menu) { closeMenu(); return; }
    menu = document.createElement("div");
    menu.className = "term-where-menu";
    menu.setAttribute("role", "menu");
    (chip.closest(".term") || chip.parentNode).appendChild(menu);
    paintMenu();
    menu.addEventListener("click", function (e) {
      const b = e.target.closest(".tw-opt");
      if (!b) return;
      if (b.dataset.local) setTarget(null);
      else setTarget({ deviceId: b.dataset.dev, folderId: b.dataset.folder });
      closeMenu();
    });
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("keydown", escKey, true);
    await loadDevices(true);
    paintMenu();
  }

  function mount(el) {
    if (IN_APP || !el) return;
    chip = el;
    chip.hidden = false;
    chip.setAttribute("role", "button");
    chip.tabIndex = 0;
    chip.addEventListener("click", toggleMenu);
    chip.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleMenu(); } });
    paintChip();
    loadDevices(true).catch(function () { /* shown when the menu opens */ });
    setInterval(function () { if (!document.hidden && target()) loadDevices(true).catch(function () {}); }, DEVICES_MS);
  }

  /* ---------------- tool steps, as the computer reports them ---------------- */

  function diffHtml(preview) {
    return '<div class="tl-diff">' + String(preview || "").split("\n").slice(0, 60).map(function (l) {
      const k = l.charAt(0) === "+" ? "add" : l.charAt(0) === "-" ? "del" : "ctx";
      return '<div class="tl-d tl-d-' + k + '">' + esc(l) + "</div>";
    }).join("") + "</div>";
  }

  function renderSteps(steps) {
    return (steps || []).map(function (t) {
      const label = String(t.label || t.name || "Tool");
      const sp = label.indexOf(" ");
      const name = sp > 0 ? label.slice(0, sp) : label, arg = sp > 0 ? label.slice(sp + 1) : "";
      const st = t.status === "blocked" ? "error" : t.status;
      let out = "";
      if (t.status === "running") out = '<div class="tl-out">⎿ <span class="tl-run-txt">Running…</span></div>';
      else if (t.status === "denied") out = '<div class="tl-out tl-out-err">⎿ ' + esc(t.summary || "Denied") + "</div>";
      else if (t.status === "blocked") out = '<div class="tl-out tl-out-err">⎿ Blocked: ' + esc(t.summary || "outside the allowed folder") + "</div>";
      else if (t.status === "done" || t.status === "error") {
        let body = esc(t.summary || (t.status === "error" ? "Error" : "Done"));
        if (t.preview && t.status === "done") body += diffHtml(t.preview);
        else if (t.output) {
          const lines = String(t.output).split("\n");
          body += '<pre class="tl-pre">' + esc(lines.slice(0, 8).join("\n")) + (lines.length > 8 ? "\n… +" + (lines.length - 8) + " lines" : "") + "</pre>";
        }
        out = '<div class="tl-out' + (t.status === "error" ? " tl-out-err" : "") + '">⎿ ' + body + "</div>";
      }
      return '<div class="tl tl-' + esc(st || "pending") + '"><div class="tl-head"><span class="tl-dot">⏺</span> <b>' + esc(name) + "</b>" +
        (arg ? "(" + esc(arg) + ")" : "") + "</div>" + out + "</div>";
    }).join("");
  }

  /* ---------------- approvals ---------------- */

  function askBox(output, a, onPick) {
    const box = document.createElement("div");
    box.className = "tl-ask";
    const always = a.risk === "exec" ? "Yes, and don't ask again for commands in this task"
      : a.risk === "edit" ? "Yes, and don't ask again for edits in this task" : "Yes, and don't ask again in this task";
    box.innerHTML =
      '<div class="tl-ask-title">' + esc(a.title || "Allow this?") + "</div>" +
      '<div class="tl-ask-detail">' + esc(a.detail || "") + "</div>" +
      (a.preview ? diffHtml(a.preview) : "") +
      '<div class="tl-ask-q">Your computer is waiting. Do you want to proceed?</div>' +
      '<button type="button" class="tl-opt is-on" data-v="allow"><span>❯</span> 1. Yes</button>' +
      '<button type="button" class="tl-opt" data-v="always"><span>❯</span> 2. ' + esc(always) + "</button>" +
      '<button type="button" class="tl-opt" data-v="deny"><span>❯</span> 3. No, and stop here</button>';
    output.appendChild(box);
    box.scrollIntoView({ block: "end" });
    let done = false;
    function pick(v) {
      if (done) return;
      done = true;
      document.removeEventListener("keydown", key, true);
      box.remove();
      onPick(v);
    }
    function key(e) {
      if (/^[1-3]$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); pick(["allow", "always", "deny"][Number(e.key) - 1]); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); pick("deny"); }
    }
    document.addEventListener("keydown", key, true);
    box.addEventListener("click", function (e) { const b = e.target.closest(".tl-opt"); if (b) pick(b.dataset.v); });
    return { close: function () { if (!done) { done = true; document.removeEventListener("keydown", key, true); box.remove(); } } };
  }

  /* ---------------- sending a task and following it ---------------- */

  function sleep(ms, signal) {
    return new Promise(function (resolve) {
      const id = setTimeout(resolve, ms);
      if (signal) signal.addEventListener("abort", function () { clearTimeout(id); resolve(); }, { once: true });
    });
  }

  /* o: { sess, text, model, mode, output, appendAssistant, schedule, renderInto, save, sysLine, signal } */
  async function run(o) {
    const c = await client();
    if (!c) throw new Error("Sign in to send work to your computer.");
    const t = target();
    await loadDevices(true);
    const d = deviceOf(t);
    if (!d) { o.sysLine("That computer isn't in your list any more. Pick another under “Runs on”."); return; }
    const f = folderOf(d, t.folderId);
    if (!f) { o.sysLine("“" + d.name + "” no longer allows that folder. Pick another under “Runs on”."); return; }
    if (!d.accepting) { o.sysLine("“" + d.name + "” has background work paused. Turn on “Take work from my phone” there."); return; }
    if (!online(d)) o.sysLine("“" + d.name + "” looks offline. The task waits up to an hour for it to come back.");

    /* a follow-up continues the computer's own history of the last task here */
    const prev = o.sess.remote && o.sess.remote.deviceId === d.id && o.sess.remote.folderId === f.id ? o.sess.remote.taskId : null;
    const ins = await c.from("lumina_remote_tasks").insert({
      device_id: d.id, folder_id: f.id, parent_id: prev, prompt: String(o.text).slice(0, 20000),
      model: o.model, mode: o.mode === "edits" ? "edits" : "ask", title: String(o.text).split("\n")[0].slice(0, 120)
    }).select("id").single();
    if (ins.error) throw new Error(ins.error.message || "Couldn't send the task.");
    const taskId = ins.data.id;
    o.sess.remote = { deviceId: d.id, folderId: f.id, taskId: taskId, device: d.name, folder: f.name };
    o.save(o.sess);
    return follow(Object.assign({}, o, { taskId: taskId, where: d.name + " · " + f.name }));
  }

  /* follows one task's events until it ends, or until o.detach fires (another
     session was opened: the computer keeps working, and opening this session
     again picks the task back up). o.signal stops the work itself.        */
  async function follow(o) {
    const c = await client();
    /* reattaching: drop what was drawn last time, the events replay from the start */
    o.sess.messages = o.sess.messages.filter(function (m) { return !(m.remoteTask === o.taskId && m.detached); });
    const msg = { role: "assistant", content: "", streaming: true, remoteTask: o.taskId, steps: [] };
    o.sess.messages.push(msg);
    const el = o.appendAssistant(msg);
    let after = 0, ask = null, final = null, stopSent = false, quietSince = Date.now();
    const byId = {};
    function paint() { o.schedule(el, msg); }

    function stopNow() {
      if (stopSent) return;
      stopSent = true;
      c.from("lumina_remote_events").insert({ task_id: o.taskId, kind: "stop", data: {} }).then(function () {}, function () {});
      if (ask) ask.close();
    }
    if (o.signal) o.signal.addEventListener("abort", stopNow, { once: true });
    let detached = false;
    if (o.detach) o.detach.addEventListener("abort", function () { detached = true; }, { once: true });

    while (!final && !detached) {
      const r = await c.from("lumina_remote_events").select("id,kind,data")
        .eq("task_id", o.taskId).gt("id", after).in("kind", ["text", "tool", "ask", "status"]).order("id").limit(200);
      if (r.error) {
        await sleep(POLL_MS * 2, o.detach);
        continue;
      }
      for (const ev of r.data || []) {
        after = ev.id;
        quietSince = Date.now();
        const v = ev.data || {};
        if (ev.kind === "text") { msg.content += String(v.delta || ""); }
        else if (ev.kind === "tool") {
          if (v.name === "checklist") { if (Array.isArray(v.plan)) { msg.plan = v.plan; msg.planLive = true; } continue; }
          const key = v.id || ("s" + v.step + v.label);
          if (byId[key]) Object.assign(byId[key], v);
          else { byId[key] = Object.assign({}, v); msg.steps.push(byId[key]); }
        } else if (ev.kind === "ask") {
          if (ask) ask.close();
          if (stopSent) continue;
          ask = askBox(o.output, v, function (choice) {
            ask = null;
            c.from("lumina_remote_events").insert({ task_id: o.taskId, kind: "answer", data: { askId: v.askId, choice: choice } })
              .then(function (x) { if (x.error) o.sysLine("Couldn't send your answer: " + x.error.message); });
          });
        } else if (ev.kind === "status") {
          final = v;
        }
      }
      paint();
      if (final) break;
      /* nothing for a while: check the task row (it may have failed before writing an event) */
      if (Date.now() - quietSince > 20000) {
        quietSince = Date.now();
        const tr = await c.from("lumina_remote_tasks").select("status,error").eq("id", o.taskId).maybeSingle();
        if (tr.data && ["done", "failed", "stopped"].indexOf(tr.data.status) >= 0) final = { status: tr.data.status, error: tr.data.error };
        if (!tr.data && !tr.error) final = { status: "failed", error: "This task was removed." };
      }
      if (stopSent && Date.now() - quietSince > 15000) final = { status: "stopped", error: "" };
      if (!final) await sleep(POLL_MS, o.detach);
    }
    if (ask) ask.close();
    if (!final) {                       /* detached: still running on the computer */
      msg.streaming = false;
      msg.detached = true;
      o.save(o.sess);
      return null;
    }
    msg.streaming = false;
    delete msg.planLive;
    if (final.status === "stopped") msg.stopped = true;
    if (final.status === "failed") msg.error = { title: "Your computer couldn't finish this", detail: final.error || "" };
    if (!msg.content && final.summary) msg.content = final.summary;
    msg.createdAt = Date.now();
    o.renderInto(el, msg);
    o.save(o.sess);
    return final;
  }

  /* a session whose last remote task may still be running when the page opens */
  async function pending(sess) {
    if (!sess || !sess.remote || !sess.remote.taskId) return false;
    const last = sess.messages[sess.messages.length - 1];
    if (last && last.role === "assistant" && last.remoteTask === sess.remote.taskId && !last.streaming && !last.detached) return false;
    const c = await client();
    if (!c) return false;
    const r = await c.from("lumina_remote_tasks").select("status").eq("id", sess.remote.taskId).maybeSingle();
    return !!(r.data && ["queued", "running", "waiting"].indexOf(r.data.status) >= 0);
  }

  /* desktop app: the tray's "Background & remote settings…" */
  if (IN_APP && window.luminaDesktop.remote && window.luminaDesktop.remote.onOpenSettings) {
    window.luminaDesktop.remote.onOpenSettings(function () {
      if (/settings\.html$/.test(location.pathname)) location.hash = "#sec-computer";
      else location.href = "settings.html#sec-computer";
    });
  }

  LM.remotePC = {
    available: function () { return !IN_APP; },
    target: target,
    setTarget: setTarget,
    devices: function () { return devices; },
    loadDevices: loadDevices,
    online: online,
    mount: mount,
    run: run,
    follow: follow,
    pending: pending,
    renderSteps: renderSteps,
    onChange: function (f) { listeners.push(f); },
    describe: function () { return chipText().text; }
  };
})();
