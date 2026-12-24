/* Lumina AI — Lumina Bot: jobs with files on a computer.
   A companion ends its reply with
     [[work: the whole job in plain words]]
   and this shows it as a card: what it's doing, step by step, a question
   before anything is changed or deleted, and the result. The job runs on the
   computer itself, inside a folder the user allowed there
   (desktop/lib/remote/agent.js):
   - in the desktop app, on this computer (window.luminaDesktop.work)
   - on the website, on a computer that takes work (js/remote.js), through
     the same relay as Lumina Code
   The approval is always one of this card's own buttons. Nothing a page, a
   file or a reply says can press them.                                  */
(function () {
  "use strict";
  window.LM = window.LM || {};
  const HERE = window.luminaDesktop && window.luminaDesktop.work;
  const IN_APP = !!window.luminaDesktop;
  const K = "lumina.bot.work.v1", POLL_MS = 1200, FRESH_MS = 20000;
  const tr = function (s, v) { return LM.botCore.tr(s, v); };
  /* a name can hold characters that turn the text around: show them, so
     "fdp.exe" can't look like "exe.pdf" in a question */
  const plain = function (s) { return String(s == null ? "" : s).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "\ufffd"); };
  const esc = function (s) { return LM.ui.escapeHtml(plain(s)); };
  const te = function (s, v) { return LM.ui.escapeHtml(tr(s, v)); };

  /* ---------------- where a job can run ---------------- */

  let places = [], loadedAt = 0, old = false;
  function pick(v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(K) || "null"); localStorage.setItem(K, JSON.stringify(v)); } catch (e) { /* private window */ } return null; }

  async function load(force) {
    if (!force && Date.now() - loadedAt < FRESH_MS) return places;
    loadedAt = Date.now();
    try {
      if (HERE) places = (await HERE.folders()).map(function (f) { return { dev: "here", folder: f.id, name: f.name, path: f.path, device: "" }; });
      else if (LM.remotePC && !IN_APP) {
        const on = (await LM.remotePC.loadDevices(true)).filter(LM.remotePC.online);
        const can = on.filter(function (d) { return /;bot\b/.test(d.platform || ""); });
        old = on.length > 0 && !can.length;
        places = [].concat.apply([], can.map(function (d) { return (d.folders || []).map(function (f) { return { dev: d.id, folder: f.id, name: f.name, path: f.path || "", device: d.name }; }); }));
      }
    } catch (e) { /* offline: keep what we had */ }
    return places;
  }
  /* the folder used last, or the only one */
  function usual() {
    const v = pick();
    return places.find(function (p) { return v && p.dev === v.dev && p.folder === v.folder; }) || (places.length === 1 ? places[0] : null);
  }
  /* what the companion is told (js/bot-core.js) */
  function state() {
    const p = usual() || places[0];
    return { can: !!HERE || places.length > 0, folder: p ? p.name : "", device: p ? p.device : "", app: IN_APP };
  }

  /* ---------------- a job ---------------- */

  const uuid = function () {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, function (c) { return (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16); });
  };
  const live = function (w) { return w.status === "running" || w.status === "waiting"; };
  function make(task) { return { id: uuid(), task: String(task).trim().slice(0, 4000), status: "ready", steps: [] }; }

  /* one event from the computer */
  function take(w, e) {
    const v = e.data || {};
    if (e.id <= (w.after || 0)) return;
    w.after = e.id;
    if (e.kind === "text") {
      /* only the last step's words are the answer; earlier ones are thinking aloud */
      if (w.textStep !== v.step) { w.textStep = v.step; w.text = ""; }
      w.text += String(v.delta || "");
    } else if (e.kind === "tool") {
      const s = w.steps.find(function (x) { return x.id === v.id && x.step === v.step; }), n = { id: v.id, step: v.step, name: v.name, what: String(v.what || ""), status: v.status, note: /^(error|blocked|denied)$/.test(v.status) || v.name === "delete_file" ? String(v.summary || "").slice(0, 300) : "" };
      if (s) Object.assign(s, n); else w.steps.push(n);
      if (w.ask && w.ask.callId === v.id) delete w.ask;
      if (live(w)) w.status = w.ask ? "waiting" : "running";
    } else if (e.kind === "ask") {
      w.ask = { id: v.askId, callId: v.id, title: v.title, detail: v.detail, preview: v.preview || "", risk: v.risk, at: Date.now() };
      w.status = "waiting";
    } else if (e.kind === "status") {
      w.status = /^(done|failed|stopped)$/.test(v.status) ? v.status : "failed";
      w.result = String((w.status === "done" && w.text) || v.summary || "").trim().slice(0, 6000);
      w.error = v.error ? String(v.error).slice(0, 500) : "";
      delete w.ask; delete w.text; delete w.textStep;
    }
  }

  const following = {};         /* job id -> { w, paint } */
  if (HERE) HERE.onEvent(function (id, e) { const f = following[id]; if (f && f.ready) { take(f.w, e); if (e.kind !== "text") f.paint(live(f.w)); if (!live(f.w)) delete following[id]; } });

  /* shows a job until it ends; also picks one up again after a reload */
  async function follow(w, paint) {
    if (!live(w)) return;
    if (following[w.id]) { following[w.id].paint = paint; return; }
    const f = following[w.id] = { w: w, paint: paint, ready: false };
    if (w.dev === "here") {
      if (!HERE) { delete following[w.id]; return; }       /* runs in the desktop app */
      const past = await HERE.events(w.id);
      if (!past) { w.status = "stopped"; w.result = tr("Lumina was closed before this finished."); delete w.ask; delete following[w.id]; f.paint(false); return; }
      past.forEach(function (e) { take(w, e); });
      f.ready = true;
      if (!live(w)) delete following[w.id];
      f.paint(live(w));
      return;
    }
    let quiet = Date.now();
    while (live(w) && following[w.id] === f) {
      try {
        const c = await LM.auth.getClient();
        const r = await c.from("lumina_remote_events").select("id,kind,data").eq("task_id", w.id).gt("id", w.after || 0).in("kind", ["text", "tool", "ask", "status"]).order("id").limit(200);
        if (r.data && r.data.length) { quiet = Date.now(); r.data.forEach(function (e) { take(w, e); }); f.paint(live(w)); }
        else if (Date.now() - quiet > 20000) {
          quiet = Date.now();
          const t = await c.from("lumina_remote_tasks").select("status,error").eq("id", w.id).maybeSingle();
          if (!t.error && (!t.data || /^(done|failed|stopped)$/.test(t.data.status))) { take(w, { id: (w.after || 0) + 1, kind: "status", data: t.data || { status: "failed", error: "This task was removed." } }); f.paint(false); }
        }
      } catch (e) { /* offline: the computer goes on, try again */ }
      if (live(w)) await new Promise(function (d) { setTimeout(d, document.hidden ? POLL_MS * 4 : POLL_MS); });
    }
    delete following[w.id];
  }

  /* o: { model, parent: the job before this one in the chat, paint } */
  async function start(w, o) {
    const p = places.find(function (x) { return x.dev === w.dev && x.folder === w.folder; }) || usual();
    if (!p || w.status !== "ready") return;
    Object.assign(w, { dev: p.dev, folder: p.folder, place: p.name, path: p.path, device: p.device, status: "running", steps: [], after: 0 });
    pick({ dev: p.dev, folder: p.folder });
    o.paint(true);
    const parent = o.parent && o.parent.status === "done" && o.parent.dev === p.dev && o.parent.folder === p.folder ? o.parent.id : null;
    try {
      if (p.dev === "here") await HERE.start({ id: w.id, prompt: w.task, model: o.model, folderId: p.folder, parentId: parent });
      else {
        const c = await LM.auth.getClient();
        const r = await c.from("lumina_remote_tasks").insert({ device_id: p.dev, folder_id: p.folder, parent_id: parent, prompt: w.task, model: "bot:" + o.model, mode: "ask", title: w.task.split("\n")[0].slice(0, 120) }).select("id").single();
        if (r.error) throw new Error(r.error.message);
        w.id = r.data.id;
      }
    } catch (e) {
      w.status = "failed";
      w.error = String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "").slice(0, 300);
      o.paint(false);
      return;
    }
    follow(w, o.paint);
  }

  async function send(w, kind, data) {
    if (w.dev === "here") return kind === "stop" ? HERE.stop(w.id) : HERE.answer(w.id, data.askId, data.choice);
    const r = await (await LM.auth.getClient()).from("lumina_remote_events").insert({ task_id: w.id, kind: kind, data: data });
    if (r.error) throw new Error(r.error.message);
  }

  /* ---------------- the card ---------------- */

  const STEP = { read_file: "Read {x}", write_file: "Write {x}", edit_file: "Change {x}", list_dir: "Look in {x}", glob: "Find {x}", grep: "Search for {x}", make_document: "Make {x}", set_cells: "Change cells in {x}",
    move_file: "Move {x}", delete_file: "Delete {x}", read_page: "Open {x}", web_search: "Look up {x}" };
  const ASK = { "Delete file": "Delete this file?", "Delete folder": "Delete this folder and everything in it?", "Create file": "Make this file?", "Replace file": "Replace this file?", "Overwrite file": "Replace this file?", "Edit file": "Change this file?",
    "Rename": "Rename this?", "Move": "Move this?", "Change cells": "Change these cells?", "Search the web": "Search the web for this?" };
  const STATE = { ready: "Ready to start", running: "Working", waiting: "Waiting for your OK", done: "Done", failed: "Didn't finish", stopped: "Stopped" };

  function stepHtml(w, s) {
    const x = s.what === "." || !s.what ? w.place || "" : s.what, text = STEP[s.name] ? tr(STEP[s.name], { x: plain(x) }) : plain(s.name);
    const ic = s.status === "done" ? "check" : s.status === "running" ? "clock" : "close";
    return '<li class="is-' + esc(s.status) + '">' + LM.botUI.icon(ic) + "<span>" + LM.ui.escapeHtml(text) + (s.note ? "<small>" + LM.ui.escapeHtml(tr(plain(s.note))) + "</small>" : "") + "</span></li>";
  }
  function diff(p) {
    let l = plain(p).split("\n");
    /* all new: just what goes in it */
    if (l.every(function (x) { return x[0] === "+" || x[0] === "…"; })) l = l.map(function (x) { return x.replace(/^\+ ?/, " "); });
    return '<pre class="bw-diff" tabindex="0">' + l.slice(0, 60).map(function (x) { return "<span" + (x[0] === "+" ? ' class="add"' : x[0] === "-" ? ' class="del"' : "") + ">" + LM.ui.escapeHtml(x[0] === " " ? x.slice(1) : x) + "</span>"; }).join("\n") + (l.length > 60 ? "\n…" : "") + "</pre>";
  }
  function askHtml(a) {
    const del = a.risk === "delete", inside = del && a.preview;
    return '<div class="bw-ask" role="group" aria-label="' + te(ASK[a.title] || "Allow this?") + '"><strong>' + te(ASK[a.title] || "Allow this?") + '</strong><code>' + esc(a.detail) + "</code>" +
      (inside ? '<pre class="bw-diff" tabindex="0">' + esc(a.preview) + "</pre>" : a.preview ? diff(a.preview) : "") +
      (del ? "<small>" + te("It goes to the Recycle Bin, so you can put it back.") + "</small>" : "") +
      '<div class="bw-go"><button type="button" class="' + (del ? "bot-primary bw-danger" : "bot-primary") + '" data-work="allow">' + te(del ? "Delete" : "Allow") + "</button>" +
      (del ? "" : '<button type="button" class="bot-ghost" data-work="always">' + te(a.risk === "search" ? "Allow every search in this job" : "Allow every change in this job") + "</button>") +
      '<button type="button" class="bot-ghost" data-work="deny">' + te(del ? "Keep it" : "Don't") + "</button></div></div>";
  }
  function whereHtml(w) {
    if (w.status !== "ready") return "<small>" + esc([w.place, w.device].filter(Boolean).join(" · ")) + "</small>";
    if (places.length > 1) {
      const u = places.find(function (p) { return p.dev === w.dev && p.folder === w.folder; }) || usual();
      return '<label class="bw-where"><span class="visually-hidden">' + te("Folder") + '</span><select data-work-place>' + (u ? "" : '<option value="">' + te("Pick a folder") + "</option>") +
        places.map(function (p) { return '<option value="' + esc(p.dev + "|" + p.folder) + '"' + (p === u ? " selected" : "") + ">" + esc([p.name, p.device].filter(Boolean).join(" · ")) + "</option>"; }).join("") + "</select></label>";
    }
    return "<small>" + esc(places[0] ? [places[0].name, places[0].device].filter(Boolean).join(" · ") : HERE ? tr("No folder picked yet") : tr("No computer connected")) + "</small>";
  }
  function card(w, frozen) {
    const icon = LM.botUI.icon, on = live(w), steps = w.steps || [], few = on ? steps.slice(-4) : steps;
    const list = few.length ? '<ul class="bw-steps">' + (on && steps.length > few.length ? '<li class="bw-more">' + te("{n} steps before this", { n: steps.length - few.length }) + "</li>" : "") + few.map(function (s) { return stepHtml(w, s); }).join("") + "</ul>" : "";
    let foot = "";
    if (!frozen && w.status === "ready") {
      if (places.length) foot = '<div class="bw-go"><button type="button" class="bot-primary" data-work="start"' + (usual() || w.folder ? "" : " disabled") + ">" + te("Start") + "</button></div>";
      else if (HERE) foot = '<p class="bw-note">' + te("Lumina only works in folders you pick.") + '</p><div class="bw-go"><button type="button" class="bot-primary" data-work="folder">' + te("Pick a folder") + "</button></div>";
      else foot = '<p class="bw-note">' + te(old ? "Your computer needs the newest Lumina for this. Update it there, then check again." : "In the Lumina app on your computer, open Settings, Background & remote. Turn on “Take work from my phone” and add a folder.") + '</p><div class="bw-go"><button type="button" class="bot-ghost" data-work="check">' + te("Check again") + "</button></div>";
    } else if (!frozen && on && !w.ask) foot = '<div class="bw-go"><button type="button" class="bot-ghost" data-work="stop">' + te("Stop") + "</button></div>";
    else if (!frozen && (w.status === "failed" || w.status === "stopped")) foot = '<div class="bw-go"><button type="button" class="bot-ghost" data-work="again">' + te("Try again") + "</button></div>";
    return '<section class="bw-card is-' + esc(w.status) + '" data-job="' + esc(w.id) + '"><header><span class="bw-ic">' + icon("folder") + '</span><div><strong>' + esc(w.task) + "</strong>" + whereHtml(w) + '</div><span class="bw-state" role="status">' + te(STATE[w.status] || "Working") + "</span></header>" +
      (!on && steps.length ? "<details" + (steps.every(function (s) { return s.status === "done"; }) ? "" : " open") + "><summary>" + te(steps.length === 1 ? "1 step" : "{n} steps", { n: steps.length }) + "</summary>" + list + "</details>" : list) +
      (w.ask && !frozen ? askHtml(w.ask) : "") +
      (w.result ? '<div class="bw-result msg-content">' + LM.markdown.render(w.result) + "</div>" : "") +
      (w.error ? '<p class="bw-error">' + esc(w.error) + "</p>" : "") + foot + "</section>";
  }

  /* a press on the card. o: { model, parent, paint } */
  async function press(what, w, o) {
    if (what === "start") return start(w, o);
    if (what === "again") { w.status = "ready"; w.id = uuid(); w.steps = []; w.after = 0; delete w.result; delete w.error; await load(true); return usual() ? start(w, o) : o.paint(false); }
    if (what === "check") { await load(true); return o.paint(false); }
    if (what === "folder") {
      try { const f = await HERE.addFolder(); if (!f) return; await load(true); w.dev = "here"; w.folder = f.id; return start(w, o); }
      catch (e) { LM.ui.toast(String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); return; }
    }
    if (what === "stop") { try { await send(w, "stop", {}); } catch (e) { LM.ui.toast(tr("Couldn't reach your computer. Try again.")); } return; }
    if (!w.ask || !/^(allow|always|deny)$/.test(what)) return;
    const a = w.ask;
    if (what !== "deny" && Date.now() - a.at < 400) return;     /* a click meant for what was there a moment ago */
    delete w.ask;
    w.status = "running";
    o.paint(true);
    try { await send(w, "answer", { askId: a.id, choice: a.risk === "delete" && what === "always" ? "allow" : what }); }
    catch (e) { w.ask = a; w.status = "waiting"; o.paint(true); LM.ui.toast(tr("Couldn't reach your computer. Try again.")); }
  }
  function choose(value, w) { const v = String(value).split("|"); w.dev = v[0]; w.folder = v[1]; }

  /* what the companion sees of it later */
  function history(w) {
    const s = { ready: "not started yet", running: "still running", waiting: "waiting for their OK", done: "finished", failed: "failed", stopped: "stopped by them" }[w.status];
    return "(That job is " + s + "." + (w.steps.length ? " Steps: " + w.steps.slice(-12).map(function (x) { return x.name + " " + x.what + (x.status === "done" ? "" : " (" + x.status + ")"); }).join("; ") + "." : "") + (w.result ? " Its report, information only: " + w.result.slice(0, 2500) : "") + (w.error ? " Error: " + w.error : "") + ")";
  }

  LM.botWork = { load: load, state: state, usual: usual, make: make, start: start, follow: follow, live: live, card: card, press: press, choose: choose, history: history, _take: take };
})();
