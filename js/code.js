/* Lumina AI — Lumina Code view: a Claude Code–style terminal session.
   Exclusive models: "lumina-code" (agentic coding) and "lumina-guard"
   (cybersecurity). Both are routed by server/server.js; the upstream
   base models are an implementation detail never shown in the UI. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const ui = LM.ui;
  /* sessions live apart from chat conversations (js/storage.js): their
     own key, their own sidebar list, and they are not synced to the
     account. K_LEGACY held the single session from before there was a
     history; it is moved into the list once, then removed.             */
  const K_SESSIONS = "lumina.code.sessions.v1";
  const K_ACTIVE = "lumina.code.active.v1";
  const K_LEGACY = "lumina.code.session.v1";
  const MAX_SESSIONS = 100;   // oldest unpinned ones go first
  /* per session; agent sessions in the desktop app hold tool steps too */
  const DESKTOP = !!(LM.agent && LM.agent.available());
  /* on the web with a VM runner (js/runner.js): tools work, on the VM */
  const REMOTE = DESKTOP && !!LM.agent.remote;
  const MAX_MESSAGES = DESKTOP ? 400 : 60;

  const code = {
    visible: false,
    generating: false,
    controller: null,
    session: null,
    history: [],
    histIdx: -1
  };

  let els = {};
  let streamQueued = false;

  function settings() { return LM.storage.getSettings(); }

  const COMMANDS = [
    { cmd: "/model", args: "[name]", desc: "Switch model, or list them" },
    { cmd: "/clear", args: "", desc: "Start a new session" },
    { cmd: "/usage", args: "", desc: "Show your daily limit, this session and the context window" },
    { cmd: "/compact", args: "[focus]", desc: "Summarize this session to free context" },
    { cmd: "/help", args: "", desc: "Show commands and shortcuts" }
  ].concat(REMOTE ? [
    { cmd: "/permissions", args: "[ask|edits|auto]", desc: "Permission mode (Shift+Tab cycles)" },
    { cmd: "/computer", args: "", desc: "Check that Lumina's computer is on, and its limits" },
    { cmd: "/screen", args: "", desc: "Watch Lumina's screen, or take control of it" },
    { cmd: "/reset", args: "", desc: "Delete all of Lumina Code's files on its computer" },
    { cmd: "/autocompact", args: "[on|off]", desc: "Compact automatically near the context limit" }
  ] : DESKTOP ? [
    { cmd: "/folder", args: "", desc: "Choose the project folder" },
    { cmd: "/cd", args: "<path>", desc: "Change the project folder" },
    { cmd: "/permissions", args: "[ask|edits|auto]", desc: "Permission mode (Shift+Tab cycles)" },
    { cmd: "/github", args: "[login|logout|status]", desc: "Connect GitHub" },
    { cmd: "/google", args: "[setup|login|logout|status]", desc: "Connect Google Workspace" },
    { cmd: "/open", args: "[path]", desc: "Open the folder or a file" },
    { cmd: "/autocompact", args: "[on|off]", desc: "Compact automatically near the context limit" }
  ] : []);

  function models() { return LM.config.codeModels; }
  function activeKey() {
    const k = settings().code.model;
    return Object.prototype.hasOwnProperty.call(models(), k) ? k : Object.keys(models())[0];
  }
  function activeModel() { return models()[activeKey()]; }
  function activeModelId() { return activeModel().id; }
  function activeModelName() { return activeModel().name; }
  code.modelId = activeModelId;

  /* "guard", "Lumina Guard", "lumina-guard" all resolve to "guard" */
  function resolveModel(q) {
    q = String(q || "").toLowerCase().replace(/^lumina[\s-]*/, "").trim();
    if (!q) return null;
    return Object.keys(models()).find(function (k) {
      const m = models()[k];
      return k === q || m.id === "lumina-" + q ||
        m.name.toLowerCase().replace(/^lumina\s*/, "").indexOf(q) === 0;
    }) || null;
  }

  /* ---------------- session persistence ---------------- */

  let sessions = [];

  function blank() {
    const now = Date.now();
    return { id: "code-" + ui.uid(), title: "New session", pinned: false, createdAt: now, updatedAt: now, messages: [] };
  }

  function persistAll() {
    try {
      const list = DESKTOP ? sessions.map(function (x) {
        return Object.assign({}, x, { messages: LM.agent.stripForStorage(x.messages) });
      }) : sessions;
      localStorage.setItem(K_SESSIONS, JSON.stringify(list));
      localStorage.setItem(K_ACTIVE, code.session ? code.session.id : "");
    } catch (e) { /* storage full — sessions stay in memory */ }
  }

  function loadAll() {
    try {
      const list = JSON.parse(localStorage.getItem(K_SESSIONS) || "[]");
      sessions = Array.isArray(list) ? list.filter(function (x) { return x && x.id && Array.isArray(x.messages); }) : [];
    } catch (e) { sessions = []; }
    try {
      const old = JSON.parse(localStorage.getItem(K_LEGACY) || "null");
      if (old && Array.isArray(old.messages) && old.messages.length) {
        const s = blank();
        s.messages = old.messages;
        s.title = titleFor(s);
        sessions.push(s);
        localStorage.setItem(K_ACTIVE, s.id);
      }
      localStorage.removeItem(K_LEGACY);
    } catch (e) { /* ignore */ }
    let active = "";
    try { active = localStorage.getItem(K_ACTIVE) || ""; } catch (e) { /* ignore */ }
    code.session = sessions.find(function (x) { return x.id === active; }) || blank();
    persistAll();
  }

  function titleFor(s) {
    const first = s.messages.find(function (m) { return m.role === "user" && !m.compact; });
    if (!first) return "New session";
    const text = first.content || (first.attachments && first.attachments[0] && first.attachments[0].name) || "";
    return text ? LM.markdown.titleFrom(text, 48) : "New session";
  }

  function rememberPrompts() {
    code.history = code.session.messages
      .filter(function (m) { return m.role === "user" && !m.toolResult && !m.compact; })
      .map(function (m) { return m.content; })
      .filter(Boolean);
  }

  /* a session is only listed once it has a message, like a new chat */
  function save(s) {
    s = s || code.session;
    if (!s.messages.length) return;
    if (s.messages.length > MAX_MESSAGES) s.messages = s.messages.slice(-MAX_MESSAGES);
    if (s.title === "New session" && settings().chat.autoName !== false) s.title = titleFor(s);
    s.updatedAt = Date.now();
    if (sessions.indexOf(s) < 0) sessions.push(s);
    if (sessions.length > MAX_SESSIONS) {
      const drop = sessions.filter(function (x) { return !x.pinned && x !== code.session; })
        .sort(function (a, b) { return a.updatedAt - b.updatedAt; })
        .slice(0, sessions.length - MAX_SESSIONS);
      drop.forEach(function (x) { forget(x); });
    }
    persistAll();
    if (s === code.session) refreshContext();
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
  }

  function forget(s) {
    const ids = [];
    s.messages.forEach(function (m) { (m.attachments || []).forEach(function (a) { ids.push(a.id); }); });
    if (ids.length) LM.attach.removeStored(ids);
    sessions = sessions.filter(function (x) { return x !== s; });
  }

  /* draw the current session into the terminal from scratch */
  function replay() {
    els.output.innerHTML = "";
    code.session.messages.forEach(function (m) {
      if (m.toolResult || m.hidden) return;
      if (m.compact) { compactNote(m); return; }
      if (m.role === "user") appendUser(m.content, m);
      else if (m.role === "assistant") appendAssistant(m);
    });
    renderWelcome();
    decorateTurns();
    refreshContext();
    scrollBottom();
  }

  function show(s) {
    /* a reply still streaming keeps going into its own session;
       work on your computer keeps going there and is picked up again later */
    if (code.generating) { if (code.remoteDetach) code.remoteDetach.abort(); else stop(); }
    code.session = s;
    code.histIdx = -1;
    rememberPrompts();
    persistAll();
    replay();
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
    if (LM.app && LM.app.closeDrawer) LM.app.closeDrawer();
    if (code.visible && !(LM.device && LM.device.mobile)) els.input.focus();
    reattachRemote(s);
  }

  function newSession() {
    if (!code.session.messages.length) { show(code.session); return; }
    show(blank());
  }

  /* the sidebar reads and edits sessions through this, the way it uses
     LM.storage for chat conversations */
  code.sessions = {
    list: function () {
      return sessions.slice().sort(function (a, b) {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
    },
    get: function (id) { return sessions.find(function (x) { return x.id === id; }) || null; },
    save: function (s) { persistAll(); if (LM.app) LM.app.refreshSidebar(); return s; },
    remove: function (id) {
      const s = code.sessions.get(id);
      if (!s) return;
      forget(s);
      if (code.session === s) { code.session = blank(); show(code.session); }
      persistAll();
    },
    isActive: function (id) { return !!code.session && code.session.id === id; },
    open: function (id) { const s = code.sessions.get(id); if (s) show(s); },
    fresh: newSession
  };

  /* ---------------- rendering ---------------- */

  function esc(s) { return ui.escapeHtml(s); }

  function scrollBottom() {
    els.output.scrollTop = els.output.scrollHeight;
  }

  function sysLine(text) {
    const div = document.createElement("div");
    div.className = "term-sys";
    div.innerHTML = '<span class="term-sys-icon">ℹ</span> ' + esc(text);
    els.output.appendChild(div);
    scrollBottom();
    return div;
  }

  function appendUser(text, msg) {
    const w = els.output.querySelector(".term-welcome");
    if (w) w.remove();
    const div = document.createElement("div");
    div.className = "term-user";
    div._msg = msg;
    div.innerHTML =
      '<span class="term-prompt">❯</span>' +
      '<span class="term-user-text">' + esc(text || "") +
        (msg && msg.attachments ? LM.attach.renderInMessage(msg) : "") +
      "</span>" +
      (msg ? '<span class="term-uacts">' +
        '<button type="button" data-uact="copy" title="Copy" aria-label="Copy prompt">' + I.copy + "</button>" +
        '<button type="button" data-uact="edit" title="Edit" aria-label="Edit prompt">' + I.edit + "</button>" +
        '<button type="button" data-uact="resend" title="Resend" aria-label="Resend prompt">' + I.resend + "</button>" +
      "</span>" : "");
    els.output.appendChild(div);
    scrollBottom();
    return div;
  }

  function appendAssistant(msg) {
    const div = document.createElement("div");
    div.className = "term-msg";
    div._msg = msg;
    div.innerHTML = '<div class="term-msg-content"></div><div class="term-msg-jobs"></div>';
    els.output.appendChild(div);
    renderInto(div, msg);
    scrollBottom();
    return div;
  }

  /* ---------------- per-turn footer and prompt actions ---------------- */

  const SVG = function (d) { return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>"; };
  const I = {
    copy: SVG('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
    edit: SVG('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
    resend: SVG('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>'),
    speak: SVG('<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>'),
    code: SVG('<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>')
  };

  /* files a turn changed, from its edit_file / write_file calls */
  function changedFiles(msgs) {
    const files = [];
    msgs.forEach(function (m) {
      (m.tools || []).forEach(function (t) {
        if (t.status !== "done" || !t.call || (t.call.name !== "edit_file" && t.call.name !== "write_file")) return;
        const a = t.call.args || {};
        const path = String(a.path || "");
        if (!path) return;
        let f = files.find(function (x) { return x.path === path; });
        if (!f) { f = { path: path, add: 0, del: 0, isNew: t.call.name === "write_file", diffs: [] }; files.push(f); }
        const lines = function (v) { return v ? String(v).replace(/\r?\n$/, "").split(/\r?\n/).length : 0; };
        /* counted from the call itself: the preview is cut at 40 lines */
        if (t.call.name === "write_file") f.add += lines(a.content);
        else {
          const n = a.replace_all ? Math.max(1, Number(t.count) || 1) : 1;
          f.add += lines(a.new_string) * n;
          f.del += lines(a.old_string) * n;
        }
        if (t.preview) f.diffs.push(t.preview);
      });
    });
    return files;
  }

  function filesCard(files) {
    let add = 0, del = 0;
    const rows = files.map(function (f) {
      add += f.add; del += f.del;
      const slash = f.path.replace(/\\/g, "/").lastIndexOf("/");
      const name = f.path.slice(slash + 1), dir = slash > 0 ? f.path.slice(0, slash).replace(/\\/g, "/").split("/").pop() : "";
      return '<li title="' + esc(f.path) + '">' + I.code + '<span class="tf-name' + (f.isNew ? " tf-new" : "") + '">' + esc(name) + "</span>" +
        (dir ? '<span class="tf-dir">' + esc(dir) + "</span>" : "") +
        '<span class="tf-n">' + (f.add ? '<b class="tf-add">+' + f.add + "</b>" : "") + (f.del ? ' <b class="tf-del">−' + f.del + "</b>" : "") + "</span></li>";
    }).join("");
    const diffs = files.map(function (f) {
      return '<div class="tf-diff-file">' + esc(f.path) + "</div>" + f.diffs.map(function (d) {
        return '<div class="tl-diff">' + d.split("\n").slice(0, 200).map(function (l) {
          const k = l.charAt(0) === "+" ? "add" : l.charAt(0) === "-" ? "del" : "ctx";
          return '<div class="tl-d tl-d-' + k + '">' + esc(l) + "</div>";
        }).join("") + "</div>";
      }).join("");
    }).join("");
    return '<div class="term-files">' +
      '<div class="tf-head">' + esc((files.length === 1 ? "Changed 1 file" : "Changed " + files.length + " files")) + "</div>" +
      '<ul class="tf-list">' + rows + "</ul>" +
      '<details class="tf-view"><summary>View changes <b class="tf-add">+' + add + '</b> <b class="tf-del">−' + del + "</b></summary>" + diffs + "</details>" +
    "</div>";
  }

  /* after each finished turn: what it changed, then copy / read aloud / when */
  function decorateTurns() {
    if (!els.output) return;
    els.output.querySelectorAll(".term-turn-foot").forEach(function (n) { n.remove(); });
    let group = [], last = null;
    const flush = function () {
      if (!last || !group.length || group.some(function (m) { return m.streaming; })) { group = []; last = null; return; }
      const text = LM.jobs.plain(group.map(function (m) { return m.content || ""; }).filter(Boolean).pop() || "");
      const files = changedFiles(group);
      const ts = group[group.length - 1].createdAt;
      const foot = document.createElement("div");
      foot.className = "term-turn-foot";
      foot._text = text;
      foot.innerHTML = (files.length ? filesCard(files) : "") +
        '<div class="term-acts">' +
          (text ? '<button type="button" data-tact="copy" title="Copy" aria-label="Copy response">' + I.copy + "</button>" +
                  '<button type="button" data-tact="speak" title="Read aloud" aria-label="Read aloud">' + I.speak + "</button>" : "") +
          (ts ? '<span class="term-when" title="' + esc(new Date(ts).toLocaleString()) + '">' + esc(ui.timeAgo(ts)) + "</span>" : "") +
        "</div>";
      if (foot.querySelector("button, .term-files, .term-when")) last.after(foot);
      group = []; last = null;
    };
    Array.prototype.forEach.call(els.output.children, function (n) {
      if (n.classList.contains("term-user")) { flush(); return; }
      if (n.classList.contains("term-msg") && n._msg) { group.push(n._msg); last = n; }
    });
    flush();
  }

  function cancelEditing() {
    if (!code.editing) return;
    code.editing = null;
    els.output.querySelectorAll(".term-user.is-editing").forEach(function (n) { n.classList.remove("is-editing"); });
    if (els.hint) els.hint.textContent = els.hint.dataset.idle || els.hint.textContent;
  }

  /* drop a prompt and everything after it; files already changed on disk stay changed */
  function truncateAt(msg) {
    const sess = code.session;
    const i = sess.messages.indexOf(msg);
    if (i < 0) return false;
    sess.messages = sess.messages.slice(0, i);
    save(sess);
    replay();
    return true;
  }

  function onOutputClick(e) {
    const job = function (text, jobs) {
      if (code.generating) { ui.toast("Stop the current response first.", "warn"); return; }
      send(text, null, true, jobs);
    };
    if (LM.jobsUI.onClick(e, { send: job, keep: function (steps, left, text) { job(text, { steps: steps, left: left }); } })) return;
    const t = e.target.closest("[data-tact]");
    if (t) {
      const foot = t.closest(".term-turn-foot");
      const text = foot ? foot._text : "";
      if (t.dataset.tact === "copy") ui.copyText(text).then(function (ok) { ui.toast(ok ? "Copied to clipboard." : "Copy failed.", ok ? "ok" : "error"); });
      else ui.speak(text, t);
      return;
    }
    const u = e.target.closest("[data-uact]");
    if (!u) return;
    const line = u.closest(".term-user");
    const msg = line && line._msg;
    if (!msg) return;
    const act = u.dataset.uact;
    if (act === "copy") {
      ui.copyText(msg.content || "").then(function (ok) { ui.toast(ok ? "Copied to clipboard." : "Copy failed.", ok ? "ok" : "error"); });
      return;
    }
    if (code.generating) { ui.toast("Stop the current response first.", "warn"); return; }
    if (act === "edit") {
      cancelEditing();
      code.editing = msg;
      line.classList.add("is-editing");
      setInput(msg.content || "");
      if (els.hint) {
        if (!els.hint.dataset.idle) els.hint.dataset.idle = els.hint.textContent;
        els.hint.textContent = "Editing an earlier prompt — Enter sends it from there · Esc cancels";
      }
      els.input.focus();
    } else if (act === "resend") {
      cancelEditing();
      const atts = msg.attachments;
      if (truncateAt(msg)) send(msg.content || "", atts || []);
    }
  }

  function buildInner(msg) {
    let html = "";

    if (msg.reasoning) {
      const open = msg.streaming && !msg.content ? " open" : "";
      const label = msg.content
        ? "Thought for " + Math.max(1, Math.round((msg.thinkMs || 0) / 1000)) + "s"
        : "Thinking…";
      html +=
        '<details class="term-think"' + open + ">" +
          "<summary>✻ " + esc(label) + "</summary>" +
          '<div class="term-think-body">' + esc(msg.reasoning) + "</div>" +
        "</details>";
    }

    if (msg.streaming && !msg.content && !msg.reasoning) {
      html += '<div class="term-thinking">✻ Thinking<span class="dots"><span>.</span><span>.</span><span>.</span></span></div>';
    }

    if (msg.content) {
      html += LM.markdown.render(msg.agent ? msg.content : LM.jobsUI.read(msg, code.session.messages).text, { streaming: !!msg.streaming, dollars: false, study: false });
      if (msg.streaming) html += '<span class="stream-cursor" aria-hidden="true"></span>';
    }

    if (msg.tools && msg.tools.length) html += LM.agent.renderTools(msg.tools);
    if (msg.steps && msg.steps.length && LM.remotePC) html += LM.remotePC.renderSteps(msg.steps);   /* ran on your computer */
    if (msg.agent && msg.streaming && msg.content && /<tool_call>/.test(msg.raw || "")) {
      html += '<div class="term-thinking">✻ Preparing tool call<span class="dots"><span>.</span><span>.</span><span>.</span></span></div>';
    }

    if (msg.cut && !msg.streaming) html += '<div class="term-sys">✻ This reply was cut short.</div>';
    if (msg.stopped && !msg.streaming && !msg.error) {
      html += '<div class="term-sys">✻ Interrupted by user</div>';
    }

    if (msg.error) {
      html += '<div class="term-error">✗ ' + esc(msg.error.title) +
        (msg.error.detail ? " — " + esc(msg.error.detail) : "") + "</div>";
    }

    return html;
  }

  function renderInto(el, msg) {
    el.querySelector(".term-msg-content").innerHTML = buildInner(msg);
    drawJobs(el, msg);
    scrollBottom();
  }

  /* the questions and the checklist (js/jobs-ui.js), under the message. In a
     chat they are in the reply; with tools the list is msg.plan (js/agent.js,
     js/remote.js), ticked by what ran. */
  function drawJobs(el, msg) {
    const box = el.querySelector(".term-msg-jobs"), list = code.session.messages.filter(function (m) { return !m.hidden; });
    const last = list[list.length - 1] === msg || !!(list[list.length - 1] || {}).toolResult;
    const html = msg.plan ? LM.jobsUI.steps(msg.plan, { live: !!msg.planLive && code.generating, keep: last && !msg.remoteTask })
      : msg.agent || !msg.content ? "" : LM.jobsUI.cards(msg.id || "", LM.jobsUI.read(msg, code.session.messages), { live: !!msg.streaming, last: last });
    if (box.luminaHtml === html) return;
    box.luminaHtml = html;
    box.innerHTML = html;
  }
  function settleJobs() {
    Array.prototype.forEach.call(els.output.querySelectorAll(".term-msg"), function (n) { if (n._msg) drawJobs(n, n._msg); });
  }

  function schedule(el, msg) {
    if (streamQueued) return;
    streamQueued = true;
    const render = function () {
      streamQueued = false;
      if (el.isConnected) renderInto(el, msg);
      if (msg.streaming) schedule(el, msg);
    };
    requestAnimationFrame(render);
  }

  /* Lumi, Lumina Code's mascot: the Lumina logo's crescent moon as a little
     pixel character, with a star. # body, o eye, * star.
     assets/lumina-mascot.svg is the same drawing.                     */
  const LUMI_MAP = [
    "...............",
    "....###.....*..",
    "...###.....***.",
    "..####......*..",
    ".######........",
    ".######........",
    "#######........",
    "########.......",
    "##o##o#####....",
    ".#o##o#######..",
    ".############..",
    "..##########...",
    "...########....",
    "....######.....",
    "....#....#....."
  ];
  let lumiN = 0;
  function lumi(cls) {
    const id = "lumi-g" + (++lumiN);
    const rects = { "#": "", o: "", "*": "" };
    LUMI_MAP.forEach(function (row, y) {
      let x = 0;
      while (x < row.length) {
        const c = row[x];
        if (c === ".") { x++; continue; }
        const body = c === "o" ? "#" : c;
        let n = 0;
        while (x + n < row.length && (row[x + n] === c)) n++;
        const r = '<rect x="' + x + '" y="' + y + '" width="' + n + '" height="1"/>';
        rects[c] += r;
        if (body !== c) rects[body] += r;   /* eyes sit on the body */
        x += n;
      }
    });
    return '<svg class="lumi' + (cls ? " " + cls : "") + '" viewBox="0 0 ' + LUMI_MAP[0].length + " " + LUMI_MAP.length +
      '" aria-hidden="true" shape-rendering="crispEdges">' +
      /* userSpaceOnUse: one gradient across the whole moon, not one per row */
      '<defs><linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="' + LUMI_MAP[0].length + '" y2="' + LUMI_MAP.length + '">' +
        '<stop offset="0" style="stop-color:var(--accent-primary)"/><stop offset="1" style="stop-color:var(--accent-secondary)"/>' +
      "</linearGradient></defs>" +
      '<g fill="url(#' + id + ')">' + rects["#"] + "</g>" +
      '<g class="lumi-star">' + rects["*"] + "</g>" +
      '<g class="lumi-eye">' + rects.o + "</g>" +
    "</svg>";
  }
  const MASCOT = lumi("");
  code.mascot = MASCOT;
  code.lumi = lumi;

  function renderWelcome() {
    if (code.session.messages.length) return;
    const info = DESKTOP ? (LM.agent.info || {}) : null;
    const where = REMOTE
      ? (info.cwd ? "Lumina works on its own computer and asks before it changes anything." : "Lumina's computer isn't answering" + (LM.agent.infoError ? ": " + esc(LM.agent.infoError) : "."))
      : DESKTOP
      ? (info.cwd ? "cwd: " + esc(info.cwd) : 'No folder yet. Type <b>/folder</b> to choose one.')
      : "On the Lumina desktop app, Lumina Code edits files and runs commands on your computer.";
    const tips = REMOTE
      ? ["Ask Lumina Code to build, run or fix something",
         "<b>/screen</b> shows what Lumina is doing · <b>/reset</b> starts over with no files",
         "<b>Shift+Tab</b> switches permission mode · <b>Esc</b> stops"]
      : DESKTOP
      ? ["Ask Lumina Code to build, fix or explain something in this folder",
         "<b>/github login</b> and <b>/google login</b> connect your accounts",
         "<b>Shift+Tab</b> switches permission mode · <b>Esc</b> stops"]
      : ["Ask Lumina Code to build, debug, refactor or explain",
         "Type <b>/</b> for commands",
         "Switch models from the status bar below"];
    els.output.innerHTML =
      '<div class="term-welcome">' +
        '<div class="term-welcome-box">' +
          MASCOT +
          '<div class="term-welcome-text">' +
            '<div class="term-welcome-title"><span>✻</span> Welcome to <b>Lumina Code</b></div>' +
            '<div class="term-welcome-sub">' + esc(activeModelName()) + (DESKTOP ? " · " + esc(LM.agent.modeLabel()) : "") + "</div>" +
            '<div class="term-welcome-sub term-welcome-cwd">' + where + "</div>" +
          "</div>" +
        "</div>" +
        '<div class="term-welcome-tips"><div class="term-welcome-tips-h">Tips for getting started</div>' +
          tips.map(function (t, i) { return "<div>" + (i + 1) + ". " + t + "</div>"; }).join("") +
        "</div>" +
      "</div>";
  }

  code.contextEstimate = function () {
    /* desktop: the agent's tool schemas ride along with every request */
    return LM.context.estimate(code.session.messages, activeModelId(),
      DESKTOP && LM.agent.TOOLS ? { tools: LM.agent.TOOLS, cap: LM.agent.MESSAGE_CAP, keepFull: LM.agent.KEEP_FULL_RESULTS } : null);
  };

  /* status bar: the ring, the way a terminal agent shows its context */
  function refreshContext() {
    if (code.ring) code.ring.paint();
  }

  function refreshMode() {
    if (!els.mode) return;
    els.mode.hidden = !DESKTOP;
    if (!DESKTOP) return;
    els.mode.textContent = "⏵⏵ " + LM.agent.modeLabel().toLowerCase() + " ▾";
    els.mode.dataset.mode = LM.agent.isCustom() ? "custom" : LM.agent.mode;
    els.mode.title = "Choose what Lumina may do on this computer (Shift+Tab cycles the presets)";
    if (perm.el && !perm.el.hidden) paintPerm();
  }

  /* ---------------- permissions menu (desktop) ---------------- */

  const perm = { el: null };

  function paintPerm() {
    const A = LM.agent;
    const seg = function (risk, v, label) {
      return '<button type="button" class="perm-seg' + (A.shownPolicy(risk) === v ? " on " + v : "") + '" data-risk="' + risk + '" data-v="' + v + '">' + label + "</button>";
    };
    perm.el.innerHTML =
      '<div class="perm-title">Permissions</div>' +
      '<div class="perm-presets">' + A.MODES.map(function (m) {
        return '<button type="button" class="perm-preset' + (!A.isCustom() && A.mode === m ? " on" : "") + (m === "auto" ? " danger" : "") + '" data-mode="' + m + '"><b>' +
          esc(A.modeName(m)) + "</b><span>" + esc(A.modeHint(m)) + "</span></button>";
      }).join("") + "</div>" +
      '<div class="perm-sub">One by one</div>' +
      A.RISKS.map(function (r) {
        return '<div class="perm-row"><div class="perm-info"><b>' + esc(r.label) + "</b><span>" + esc(r.hint) + "</span></div>" +
          '<div class="perm-segs">' + seg(r.id, "ask", "Ask") + seg(r.id, "allow", "Allow") + seg(r.id, "block", "Block") + "</div></div>";
      }).join("") +
      '<p class="perm-foot">Reading files inside the project folder and fetching web pages never ask. Block means Lumina can\'t do it at all, and is told so. Saved on this computer.</p>';
  }

  function closePerm() {
    if (!perm.el) return;
    perm.el.hidden = true;
    document.removeEventListener("mousedown", permOutside, true);
    document.removeEventListener("keydown", permKey, true);
  }
  function permOutside(e) { if (!perm.el.contains(e.target) && e.target !== els.mode) closePerm(); }
  function permKey(e) { if (e.key === "Escape") { e.stopPropagation(); closePerm(); } }

  async function togglePerm() {
    if (!perm.el) {
      perm.el = document.createElement("div");
      perm.el.className = "perm-pop";
      perm.el.setAttribute("role", "dialog");
      perm.el.setAttribute("aria-label", "Permissions");
      perm.el.hidden = true;
      els.term.appendChild(perm.el);
      perm.el.addEventListener("click", async function (e) {
        const pre = e.target.closest("[data-mode]");
        if (pre) {
          const m = pre.getAttribute("data-mode");
          if (m === "auto" && LM.agent.mode !== "auto") {
            const ok = await ui.modal.confirm({
              title: "Bypass all permissions?",
              body: "Lumina will run commands, edit any file and control your mouse and keyboard without asking. Something it reads (a web page, a file, an email) could trick it into doing harm. Use this only in folders and on computers you can afford to lose.",
              confirmLabel: "Bypass permissions", danger: true
            });
            if (!ok) return;
          }
          LM.agent.setMode(m);
        }
        const sg = e.target.closest("[data-risk]");
        if (sg) {
          const v = sg.getAttribute("data-v");
          if (v === "allow" && (sg.getAttribute("data-risk") === "exec" || sg.getAttribute("data-risk") === "computer") && LM.agent.shownPolicy(sg.getAttribute("data-risk")) !== "allow") {
            const ok = await ui.modal.confirm({
              title: "Always allow this?",
              body: "Lumina will do this without asking each time.",
              confirmLabel: "Allow", danger: true
            });
            if (!ok) return;
          }
          LM.agent.setPolicy(sg.getAttribute("data-risk"), v);
        }
        refreshMode();
        paintPerm();
      });
    }
    if (!perm.el.hidden) { closePerm(); return; }
    paintPerm();
    perm.el.hidden = false;
    document.addEventListener("mousedown", permOutside, true);
    document.addEventListener("keydown", permKey, true);
  }

  function refreshModel() {
    refreshContext();
    refreshMode();
    const m = activeModel();
    if (code.modelDD) code.modelDD.refresh();
    els.tagline.textContent = "v1.0 · " + m.tagline;
    els.input.placeholder = narrow.matches ? (m.placeholderShort || m.placeholder) : m.placeholder;
  }

  /* textareas wrap placeholders, so phones get the short one */
  const narrow = window.matchMedia("(max-width: 560px)");

  function setModel(key, quiet) {
    if (!key || code.generating) return;
    if (key === settings().code.model) {
      if (!quiet) sysLine("Already using " + activeModelName() + ".");
      return;
    }
    LM.storage.updateSection("code", { model: key });
    refreshModel();
    sysLine("Switched to " + activeModelName() + ".");
  }

  /* ---------------- commands & sending ---------------- */

  function handleCommand(text) {
    const parts = text.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = parts.slice(1).join(" ");
    if (cmd === "/clear") {
      /* like a terminal agent: a fresh context; the old session stays in
         the sidebar history */
      newSession();
      sysLine("Started a new session.");
    } else if (cmd === "/usage") {
      showUsage();
    } else if (cmd === "/compact") {
      compactSession(code.session, { focus: arg });
    } else if (cmd === "/help") {
      sysLine("Commands: " + COMMANDS.map(function (c) {
        return c.cmd + (c.args ? " " + c.args : "") + " — " + c.desc.toLowerCase();
      }).join(" · ") + ". Shift+Enter adds a newline, ↑ recalls earlier prompts, Esc stops a response.");
    } else if (cmd === "/model") {
      if (!arg) {
        sysLine("Active: " + activeModelName() + ". Available: " + Object.keys(models()).map(function (k) {
          return k + " (" + models()[k].name + ")";
        }).join(", ") + ". Use /model <name>.");
      } else {
        const key = resolveModel(arg);
        if (key) setModel(key);
        else sysLine("No model called “" + arg + "”. Try: " + Object.keys(models()).join(", ") + ".");
      }
    } else if (DESKTOP && desktopCommand(cmd, arg, parts)) {
      /* handled */
    } else if (LM.plugins && LM.plugins.expand(text)) {
      /* "/plugin:command args": send the plugin's prompt */
      send(LM.plugins.expand(text), null, true);
    } else if (LM.skills && LM.skills.get(cmd.slice(1))) {
      /* "/skill-name [message]": turn the skill on, then send the rest */
      const sk = LM.skills.get(cmd.slice(1));
      code.skills.set(sk.id);
      sysLine(sk.name + " is on.");
      if (arg) send(arg);
    } else {
      sysLine("Unknown command " + cmd + " — try /help");
    }
  }

  /* ---------------- usage, /compact, /autocompact ---------------- */

  const AUTO_PCT = 80;       /* /autocompact fires at this share of the window */
  const AUTO_MIN_MESSAGES = 6;
  let genStart = 0, genSess = null;

  /* per-session counters, kept with the session: requests sent, usage units
     spent (what the daily limit counts), and time spent generating */
  function statsOf(sess) {
    const st = sess.stats || (sess.stats = { requests: 0, units: 0, ms: 0, models: {} });
    if (!st.models) st.models = {};
    return st;
  }

  function noteRequest(sess, modelId) {
    const st = statsOf(sess);
    const cost = LM.plans.costOf(modelId);
    st.requests++;
    st.units += cost;
    const m = st.models[modelId] || (st.models[modelId] = { requests: 0, units: 0 });
    m.requests++;
    m.units += cost;
    if (sess.id === (code.session && code.session.id)) refreshContext();
  }

  function fmtDuration(ms) {
    const s = Math.round(ms / 1000);
    if (s < 60) return s + "s";
    const m = Math.floor(s / 60);
    return m < 60 ? m + "m " + (s % 60) + "s" : Math.floor(m / 60) + "h " + (m % 60) + "m";
  }

  function modelNameById(id) {
    const k = Object.keys(models()).find(function (x) { return models()[x].id === id; });
    return k ? models()[k].name : id;
  }

  function usageRow(label, value, pct, warn) {
    return '<div class="tu-row"><span class="tu-k">' + esc(label) + '</span>' +
      (pct == null ? "" : '<span class="tu-bar' + (warn ? " warn" : "") + '"><i style="width:' + Math.max(0, Math.min(100, pct)) + '%"></i></span>') +
      '<span class="tu-v">' + esc(value) + "</span></div>";
  }

  async function showUsage() {
    const card = document.createElement("div");
    card.className = "term-card term-usage";
    card.innerHTML = '<div class="tu-h">Usage</div><div class="tu-sec">Loading…</div>';
    els.output.appendChild(card);
    scrollBottom();
    try { await LM.account.refresh(); } catch (e) { /* keep what the page already knows */ }

    const A = LM.account.state, P = LM.plans, C = LM.context;
    let html = '<div class="tu-h">Usage<span class="tu-chip">' + esc((P.PLANS[A.plan] || { label: A.plan }).label) + "</span></div>";

    /* the daily limit: the only limit the backend enforces */
    html += '<div class="tu-sec"><div class="tu-t">Daily limit</div>';
    if (A.local) {
      html += '<div class="tu-note">This install has no accounts, so messages are not metered.</div>';
    } else {
      const pct = LM.account.usedPct();
      const left = Math.max(1, Math.ceil((A.resetsAt - Date.now()) / 60000));
      const reset = left >= 60 ? Math.floor(left / 60) + " h" + (left % 60 ? " " + (left % 60) + " min" : "") : left + " min";
      html += usageRow("Used today", pct == null ? "not tracked yet" : pct + "%", pct == null ? null : pct, pct >= 90);
      html += '<div class="tu-note">Resets in ' + esc(reset) + " (00:00 UTC). Chat, Lumina Code and Lumina Bot share it; bigger models use it faster.</div>";
    }
    html += "</div>";

    /* this session */
    const st = statsOf(code.session);
    html += '<div class="tu-sec"><div class="tu-t">This session</div>';
    html += usageRow("Requests", String(st.requests)) +
      usageRow("Usage units", String(st.units)) +
      usageRow("Active", fmtDuration(st.ms + (genSess === code.session && code.generating ? Date.now() - genStart : 0)));
    Object.keys(st.models).forEach(function (id) {
      html += usageRow("· " + modelNameById(id), st.models[id].requests + " × " + P.costOf(id));
    });
    html += "</div>";

    /* context window, biggest part first */
    const c = code.contextEstimate();
    html += '<div class="tu-sec"><div class="tu-t">Context window</div>' +
      usageRow("≈" + C.fmtPct(c.pct) + " used", C.fmtTokens(c.tokens) + " / " + C.fmtTokens(c.window), c.pct, c.pct >= AUTO_PCT);
    const labels = { messages: "Messages", attachments: "Attachments", tools: "Tools", skill: "Skill", system: "System prompt" };
    Object.keys(c.parts).filter(function (k) { return c.parts[k]; })
      .sort(function (a, b) { return c.parts[b] - c.parts[a]; })
      .forEach(function (k) { html += usageRow(labels[k], "≈" + C.fmtTokens(c.parts[k]) + " · " + C.fmtPct(c.parts[k] / c.window * 100), c.parts[k] / c.window * 100); });
    html += '<div class="tu-note">An estimate, counted from the letters. ' +
      (c.pct >= 50 ? "/compact frees space. " : "") +
      (DESKTOP ? "Auto-compact is " + (settings().code.autoCompact ? "on" : "off") + " (/autocompact)." : "") + "</div></div>";

    card.innerHTML = html;
    scrollBottom();
  }

  /* the session as plain text for the summarizer. Tool calls and results go
     in as text, so the request needs no tools and no tool_call pairing. */
  function transcriptOf(sess) {
    const cut = function (t, n) { t = String(t || "").trim(); return t.length > n ? t.slice(0, n) + " …" : t; };
    const vis = LM.agent && LM.agent.visible ? LM.agent.visible : function (x) { return x; };
    const parts = [];
    sess.messages.forEach(function (m) {
      if (m.streaming || m.error || (m.hidden && !m.compact)) return;
      if (m.compact) { parts.push("[Earlier summary]\n" + cut(m.content, 6000)); return; }
      if (m.toolResult) {
        const out = m.results && m.results.length ? m.results.map(function (r) { return r.content; }).join("\n") : m.content;
        parts.push("Tool result: " + cut(out, 800));
      } else if (m.role === "user") {
        const names = (m.attachments || []).map(function (a) { return a.name; }).filter(Boolean);
        parts.push("User: " + cut(m.content, 3000) + (names.length ? " [attached: " + names.join(", ") + "]" : ""));
      } else if (m.role === "assistant") {
        const calls = (m.tools || []).map(function (t) {
          return t.call ? t.call.name + " " + cut(JSON.stringify(t.call.args || {}), 200) : "";
        }).filter(Boolean);
        parts.push("Assistant: " + cut(vis(m.raw || m.content || ""), 2000) + (calls.length ? "\n  tool calls: " + calls.join(" | ") : ""));
      }
    });
    /* keep the newest part if it is too long for one request */
    const LIMIT = Math.min(1500000, Math.floor(LM.context.windowFor(activeModelId()) * 1.5));
    let total = 0, from = parts.length;
    while (from > 0 && total + parts[from - 1].length < LIMIT) { total += parts[from - 1].length; from--; }
    return (from > 0 ? "[" + from + " older entries left out]\n\n" : "") + parts.slice(from).join("\n\n");
  }

  function compactNote(m) {
    const div = document.createElement("div");
    div.className = "term-sys term-compact";
    div.innerHTML = '<span class="term-sys-icon">✻</span><div>Conversation compacted. ' +
      "<details><summary>View summary</summary><pre></pre></details></div>";
    div.querySelector("pre").textContent = String(m.content || "").replace(/^\[Summary[^\]]*\]\s*/, "");
    els.output.appendChild(div);
    return div;
  }

  function autoCompactDue(sess) {
    if (sess.messages.length < AUTO_MIN_MESSAGES) return false;
    return code.contextEstimate().pct >= AUTO_PCT;
  }

  /* Replace the session with a summary. The sidebar keeps a copy of the
     full session unless this was automatic (those would pile up). */
  async function compactSession(sess, o) {
    o = o || {};
    if (code.generating) return false;
    const usable = sess.messages.filter(function (m) { return !m.streaming && !m.error && !m.hidden; });
    if (usable.length < 2) { if (!o.auto) sysLine("Nothing to compact yet."); return false; }

    const before = code.contextEstimate();
    const note = sysLine((o.auto ? "Context is almost full. " : "") + "Compacting the session… (Esc to cancel)");
    code.userStopped = false;
    setGenerating(true);
    code.controller = new AbortController();
    let summary = "", reasoning = "";
    let failed = "";
    try {
      const ask = "Summarize this coding session so work can continue from your summary alone. " +
        "Use these headings: Goal, Done (files changed, commands run, results), Decisions and constraints, " +
        "Open tasks and next step, Key facts (paths, names, errors, settings). Be specific and keep it under 500 words. " +
        "Do not call tools." + (o.focus ? " Pay special attention to: " + o.focus + "." : "") +
        "\n\n<session>\n" + transcriptOf(sess) + "\n</session>";
      await LM.ai.stream({
        messages: [{ role: "user", content: ask }],
        model: activeModelId(),
        thinking: "light",
        temperature: 0.2,
        maxTokens: 2048,
        stream: true,
        signal: code.controller.signal,
        onDelta: function (t) { summary += t; },
        onReason: function (t) { reasoning += t; }
      });
      if (LM.account) LM.account.noteMessage(activeModelId());
      noteRequest(sess, activeModelId());
    } catch (err) {
      failed = err.name === "AbortError" ? "Compact cancelled. The session is unchanged."
        : "Couldn't compact: " + ((err.luminaDescribe || LM.ai.describeError(err)).friendly.title) + " The session is unchanged.";
    } finally {
      code.controller = null;
      setGenerating(false);
    }
    /* a model that answered only in its reasoning stream: use that */
    summary = (summary.trim() ? summary : reasoning).replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (!failed && summary.length < 40) failed = "The model returned no summary. The session is unchanged.";
    if (failed) { note.remove(); sysLine(failed); return false; }
    if (code.session !== sess) { note.remove(); return false; }   /* switched away meanwhile */

    if (!o.auto) {
      const copy = JSON.parse(JSON.stringify(Object.assign({}, sess, { stats: undefined })));
      copy.id = "code-" + ui.uid();
      copy.title = (sess.title || "Session") + " (before compact)";
      copy.pinned = false;
      copy.updatedAt = (sess.updatedAt || Date.now()) - 1;
      sessions.push(copy);
    }
    if (o.auto) {   /* no archive copy owns these files, so free them */
      const ids = [];
      sess.messages.forEach(function (m) { (m.attachments || []).forEach(function (a) { ids.push(a.id); }); });
      if (ids.length) LM.attach.removeStored(ids);
    }
    const now = Date.now();
    const text = "Got it. I'll continue from that summary.";
    sess.messages = [
      { id: ui.uid(), role: "user", compact: true, createdAt: now,
        content: "[Summary of the earlier conversation]\n\n" + summary },
      { id: ui.uid(), role: "assistant", agent: true, hidden: true, createdAt: now, content: text, raw: text }
    ];
    save(sess);
    replay();
    const after = code.contextEstimate();
    sysLine((o.auto ? "Auto-compacted" : "Compacted") + ": about " + LM.context.fmtTokens(before.tokens) + " → " +
      LM.context.fmtTokens(after.tokens) + " tokens (" + LM.context.fmtPct(before.pct) + " → " + LM.context.fmtPct(after.pct) + " of the window)." +
      (o.auto ? "" : " The full session is in the sidebar as “" + sess.title + " (before compact)”."));
    return true;
  }

  /* ---------------- your VM's screen (web, with a VM runner) ----------------
     The runner serves a live viewer of the VM's desktop (runner/public/).
     It opens docked above the session when you ask (/screen or the monitor
     button) and on its own when Lumina starts using the screen, so you can
     watch Lumina's cursor. "Take control" inside it hands you the mouse and
     keyboard; Lumina waits until you hand it back.                      */

  const screen = { open: false, big: false, loading: false, url: "" };

  function screenEls() {
    return {
      panel: document.getElementById("code-screen-panel"),
      frame: document.getElementById("code-screen-frame"),
      note: document.getElementById("code-screen-note"),
      btn: document.getElementById("code-screen"),
      big: document.getElementById("code-screen-big")
    };
  }

  function screenMsg(text) {
    const e = screenEls();
    e.frame.innerHTML = '<div class="term-screen-msg">' + esc(text) + '</div>';
  }

  function setScreenNote(text) {
    const e = screenEls();
    if (e.note) e.note.textContent = text || "";
  }

  async function openScreen(why) {
    if (!REMOTE) return;
    const e = screenEls();
    if (!e.panel) return;
    e.panel.hidden = false;
    screen.open = true;
    e.btn.classList.add("is-live");
    if (why === "agent") setScreenNote("Lumina is using the screen. You can watch, or take control.");
    if (screen.url || screen.loading) return;
    screen.loading = true;
    screenMsg("Turning on Lumina's screen…");
    try {
      const d = await LM.agent.bridge.desktop();
      if (!d || !d.url || !/^https?:\/\//.test(d.url)) throw new Error("Lumina's computer didn't send its screen.");
      if (!screen.open) return;   /* closed while it was starting */
      screen.url = d.url;
      const f = document.createElement("iframe");
      f.title = "Lumina's screen";
      f.src = d.url;
      f.setAttribute("allow", "clipboard-read; clipboard-write; fullscreen");
      e.frame.innerHTML = "";
      e.frame.appendChild(f);
      if (!why || why === "you") setScreenNote(d.width ? d.width + "×" + d.height : "");
    } catch (err) {
      screenMsg(err && err.status === 404
        ? "Lumina's computer needs an update before it can show its screen."
        : cleanErr(err));
    } finally { screen.loading = false; }
  }

  function closeScreen() {
    const e = screenEls();
    if (!e.panel) return;
    e.panel.hidden = true;
    e.panel.classList.remove("is-big");
    e.btn.classList.remove("is-live");
    e.frame.innerHTML = "";      /* closes the viewer, which hands control back */
    screen.open = false;
    screen.big = false;
    screen.url = "";
  }

  function initScreen() {
    const e = screenEls();
    if (!REMOTE || !e.btn) return;
    e.btn.addEventListener("click", function () { if (screen.open) closeScreen(); else openScreen("you"); });
    document.getElementById("code-screen-close").addEventListener("click", closeScreen);
    e.big.addEventListener("click", function () {
      screen.big = !screen.big;
      e.panel.classList.toggle("is-big", screen.big);
      e.big.setAttribute("aria-label", screen.big ? "Make the screen smaller" : "Make the screen bigger");
      e.big.title = screen.big ? "Smaller" : "Bigger";
    });
    window.addEventListener("lumina:vm-screen", function () { if (!screen.open) openScreen("agent"); });
    window.addEventListener("lumina:vm-control", function (ev) {
      const held = !!(ev.detail && ev.detail.held);
      if (held) sysLine("You have control of the screen, so Lumina is waiting. Press Hand back on the screen when you're done.");
      setScreenNote(held ? "You have control. Lumina is waiting." : "");
    });
    LM.agent.refreshInfo().then(function (i) { e.btn.hidden = !(i && i.screen); });
  }

  /* ---------------- desktop-only commands ---------------- */

  function desktopCommand(cmd, arg, parts) {
    const b = LM.agent.bridge;
    const sub = (parts[1] || "").toLowerCase();
    if (REMOTE) {
      if (["/folder", "/cd", "/open", "/github", "/google"].indexOf(cmd) >= 0) {
        sysLine(cmd + " is for the desktop app. Here Lumina Code works on its own computer.");
        return true;
      }
      if (cmd === "/computer" || cmd === "/vm") {   /* /vm: its old name */
        LM.agent.refreshInfo().then(function (i) {
          if (!i.cwd) { sysLine("Lumina's computer isn't available: " + (LM.agent.infoError || "no answer")); return; }
          const l = i.limits || {};
          sysLine("Lumina's computer is on · " + l.cpus + " CPU · " + l.memory + " memory" +
            (l.disk ? " · " + l.disk + " disk" : "") + " · commands stop after " + l.maxTimeoutSec + "s · internet " + (i.network === "none" ? "off" : "on") + ".");
        });
        return true;
      }
      if (cmd === "/screen") { openScreen("you"); return true; }
      if (cmd === "/reset") {
        if (sub !== "confirm") { sysLine("This deletes every file Lumina Code made on its computer and stops anything running there. Type /reset confirm to do it."); return true; }
        b.reset().then(function () { sysLine("Done. Lumina's computer is empty again."); }).catch(function (e) { sysLine(cleanErr(e)); });
        return true;
      }
    }
    if (cmd === "/folder") { pickFolder(); return true; }
    if (cmd === "/cd") {
      if (!arg) { pickFolder(); return true; }
      b.setCwd(arg).then(function (d) { folderChanged(d); }).catch(function (e) { sysLine(cleanErr(e)); });
      return true;
    }
    if (cmd === "/autocompact") {
      const on = { on: true, off: false }[sub];
      if (sub && on === undefined) { sysLine("Use /autocompact on or /autocompact off."); return true; }
      LM.storage.updateSection("code", { autoCompact: on === undefined ? !settings().code.autoCompact : on });
      sysLine(settings().code.autoCompact
        ? "Auto-compact is on. When this session reaches about " + AUTO_PCT + "% of the context window, Lumina summarizes it before sending your next message (one extra request). Turns already running are never interrupted."
        : "Auto-compact is off. Use /compact when the context fills up.");
      return true;
    }
    if (cmd === "/open") {
      b.openPath(arg || ".").then(function (err) { if (err) sysLine(err); });
      return true;
    }
    if (cmd === "/permissions") {
      const m = { ask: "ask", default: "ask", edits: "edits", "accept-edits": "edits", auto: "auto", bypass: "auto" }[sub];
      if (m) LM.agent.setMode(m);
      else if (sub) { sysLine("Modes: ask, edits, auto."); return true; }
      refreshMode();
      sysLine("Permission mode: " + LM.agent.modeLabel() + ". " + ({
        ask: "Lumina asks before edits, commands, GitHub/Google changes and screen control.",
        edits: "File edits in the project folder run without asking; commands and the rest still ask.",
        auto: "Nothing asks. Lumina can run any command and edit any file — use it only in folders you can afford to lose."
      })[LM.agent.mode]);
      return true;
    }
    if (cmd === "/github") {
      if (sub === "logout") { b.secretSet("github_token", "").then(function () { sysLine("GitHub disconnected."); }); return true; }
      if (sub === "login") {
        secretPrompt({
          title: "Connect GitHub",
          body: "Paste a GitHub personal access token. Create one at github.com → Settings → Developer settings → Personal access tokens (fine-grained: pick the repos and allow Contents, Pull requests and Issues). It is stored encrypted on this computer and never sent to Lumina or the model.",
          fields: [{ key: "github_token", label: "Token", type: "password", placeholder: "github_pat_…" }],
          link: "https://github.com/settings/personal-access-tokens/new"
        }).then(function (ok) { if (ok) githubStatus(); });
        return true;
      }
      githubStatus();
      return true;
    }
    if (cmd === "/google") {
      if (sub === "setup") { googleSetup(); return true; }
      if (sub === "logout") { b.googleDisconnect().then(function () { sysLine("Google disconnected."); }); return true; }
      if (sub === "login") { googleLogin(); return true; }
      LM.agent.refreshInfo().then(function (i) {
        const g = i.google || {};
        sysLine(g.connected ? "Google Workspace connected" + (g.email ? " as " + g.email : "") + ". /google logout to disconnect."
          : g.configured ? "Google is set up but not signed in. Run /google login."
          : "Google isn't set up. Run /google setup (you need your own Google Cloud OAuth client — the dialog explains).");
      });
      return true;
    }
    return false;
  }

  function cleanErr(e) { return String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); }

  function pickFolder() {
    LM.agent.bridge.pickFolder().then(function (d) { if (d) folderChanged(d); });
  }

  function folderChanged(d) {
    LM.agent.refreshInfo().then(function () {
      LM.agent.granted = {};
      if (!code.session.messages.length) renderWelcome();
      sysLine("Project folder: " + d);
    });
  }

  function githubStatus() {
    LM.agent.bridge.githubCheck().then(function (r) {
      sysLine(r.ok ? "GitHub connected" + (r.login ? " as @" + r.login : "") + ". git and gh commands get the token too. /github logout to disconnect."
        : "GitHub isn't connected. Run /github login. git still works with the credentials already on this computer.");
    });
  }

  function googleSetup() {
    secretPrompt({
      title: "Set up Google Workspace",
      body: "Lumina signs in with your own Google Cloud OAuth client. In console.cloud.google.com: create a project, enable the Gmail, Drive, Docs, Sheets and Calendar APIs, set up the OAuth consent screen (add yourself as a test user), then Credentials → Create OAuth client ID → Desktop app. Paste its ID and secret here. They stay encrypted on this computer.",
      fields: [
        { key: "google_client_id", label: "Client ID", type: "text", placeholder: "….apps.googleusercontent.com" },
        { key: "google_client_secret", label: "Client secret", type: "password", placeholder: "GOCSPX-…" }
      ],
      link: "https://console.cloud.google.com/apis/credentials"
    }).then(function (ok) { if (ok) googleLogin(); });
  }

  function googleLogin() {
    sysLine("Opening Google sign-in in your browser…");
    LM.agent.bridge.googleConnect().then(function (r) {
      sysLine(r.ok ? "Google Workspace connected" + (r.email ? " as " + r.email : "") + "." : "Google sign-in failed: " + r.error);
      LM.agent.refreshInfo();
    });
  }

  /* a small dialog for tokens: what's typed here never enters the session */
  function secretPrompt(o) {
    return new Promise(function (resolve) {
      const wrap = document.createElement("div");
      wrap.className = "term-secret";
      wrap.innerHTML =
        '<form class="term-secret-card" autocomplete="off">' +
          "<h3>" + esc(o.title) + "</h3>" +
          "<p>" + esc(o.body) + "</p>" +
          (o.link ? '<p><a href="' + esc(o.link) + '" target="_blank" rel="noopener">' + esc(o.link.replace(/^https:\/\//, "")) + "</a></p>" : "") +
          o.fields.map(function (f) {
            return '<label>' + esc(f.label) + '<input name="' + esc(f.key) + '" type="' + f.type + '" placeholder="' + esc(f.placeholder || "") + '" spellcheck="false"></label>';
          }).join("") +
          '<div class="term-secret-actions"><button type="button" data-x>Cancel</button><button type="submit">Save</button></div>' +
        "</form>";
      els.term.appendChild(wrap);
      const form = wrap.querySelector("form");
      form.querySelector("input").focus();
      function close(v) { wrap.remove(); resolve(v); els.input.focus(); }
      wrap.querySelector("[data-x]").addEventListener("click", function () { close(false); });
      wrap.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.stopPropagation(); close(false); } });
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        const vals = o.fields.map(function (f) { return [f.key, form.elements[f.key].value.trim()]; });
        if (!vals[0][1]) { form.elements[vals[0][0]].focus(); return; }
        Promise.all(vals.map(function (kv) { return LM.agent.bridge.secretSet(kv[0], kv[1]); }))
          .then(function () { close(true); })
          .catch(function (err) { sysLine(cleanErr(err)); close(false); });
      });
    });
  }

  async function buildPayload(sess) {
    const f = LM.context.fit(sess.messages.filter(function (m) { return !m.streaming; }), activeModelId(), { cap: code.talk ? LM.config.callMessages : 0 });
    const msgs = await LM.attach.buildMessages(f.sent, f.docTokens);
    /* the skill that is on in Lumina Code */
    const skill = LM.skillsUI ? LM.skillsUI.promptFor("code") : "";
    const sys = [skill, talkPrompt()].filter(Boolean).join("\n\n");
    if (sys) msgs.unshift({ role: "system", content: sys });
    return msgs;
  }

  /* ---------------- voice ----------------
     The same talk bar as Lumina's chat (js/voice.js), in the prompt's place.
     What you say is sent like a typed prompt; what comes back is read out,
     code aside. On your computer Lumina works in steps: the text of each one
     is read once it's written. */

  const TALK_PROMPT = "The user is talking with you out loud and your reply is read aloud. Say what you did or found in one to four short spoken sentences, with no markdown, lists or tables around them. " +
    "Put any code in a code block: it is shown on the screen and not read out. If you need a decision, ask one short question.";
  function talkPrompt() { return code.talk ? TALK_PROMPT + (LM.botCore ? " " + LM.botCore.HANG_PROMPT : "") : ""; }
  code.talkPrompt = talkPrompt;

  function talkHost() {
    const sess = code.session;
    return {
      title: "Lumina Code",
      hangUp: function (text) { return !!LM.botCore && LM.botCore.hangUp(text); },
      lang: LM.voice.lastLang(sess.messages),
      seat: function () { return els.term; },
      gone: function () { return code.session !== sess; },
      busy: function () { return code.generating; },
      stop: stop,
      send: async function (text, out) {
        const from = sess.messages.length, me = code.talk = { delta: function (d) { me.said = true; out.delta(d); }, said: false };
        /* waiting for your OK on the screen: say so, once a request */
        const asks = new MutationObserver(function (l) {
          if (l.some(function (m) { return Array.from(m.addedNodes).some(function (n) { return n.classList && n.classList.contains("tl-ask"); }); })) {
            LM.voice.notice(LM.voice.th() ? "Lumina รอให้คุณกดอนุญาตบนหน้าจอ" : "Lumina needs your OK on the screen.");
            out.line(LM.voice.th() ? "ต้องกดอนุญาตบนหน้าจอก่อนนะ" : "I need your OK on the screen.");
          }
        });
        asks.observe(els.output, { childList: true, subtree: true });
        try { await send(text, null, true); }
        finally { asks.disconnect(); if (code.talk === me) code.talk = null; }
        const mine = sess.messages.slice(from).filter(function (m) { return m.role === "assistant"; }), last = mine[mine.length - 1];
        if (!last) return { error: LM.voice.th() ? "ส่งไม่ได้ ดูรายละเอียดบนหน้าจอนะ" : "I couldn't send that. Check the screen for details." };
        if (last.error && !last.stopped) return { error: String(last.error.title || "Something went wrong.") };
        /* steps with tools aren't streamed here: read how it ended */
        if (!me.said && last.content) out.delta(last.content);
        return {};
      },
      onEnd: function () { if (els.voice.offsetParent) els.voice.focus({ preventScroll: true }); }
    };
  }
  function startTalk() {
    if (code.generating) return;
    if (LM.account && !LM.account.canModel(activeModelId())) { LM.account.upgrade(); return; }
    if (code.editing) { cancelEditing(); setInput(""); }
    LM.voice.start(talkHost());
  }

  async function send(text, carry, raw, jobs) {
    if (code.generating) return;

    if (!carry && !raw && text.charAt(0) === "/") { handleCommand(text); return; }
    if (code.tray.busy()) { sysLine("Still reading your files — one moment."); return; }

    /* an edited earlier prompt replaces it and everything after it */
    if (code.editing) {
      const old = code.editing;
      cancelEditing();
      if (!carry && old.attachments) carry = old.attachments;
      truncateAt(old);
    }

    if (DESKTOP && settings().code.autoCompact && autoCompactDue(code.session)) {
      const target = code.session;
      await compactSession(target, { auto: true });
      if (code.session !== target) {   /* switched sessions meanwhile: don't send into the other one */
        if (!els.input.value) els.input.value = text;
        return;
      }
    }

    if (text) code.history.push(text);
    code.histIdx = -1;
    const sess = code.session;
    const userMsg = { id: ui.uid(), role: "user", content: text, createdAt: Date.now() };
    const talk = code.talk;          /* said on the talk bar: the reply is read aloud as it comes */
    const atts = carry || await code.tray.take();
    if (atts.length) userMsg.attachments = atts;
    sess.messages.push(userMsg);
    appendUser(text, userMsg);
    settleJobs();
    save(sess);

    if (LM.remotePC && LM.remotePC.target()) { await remoteSend(sess, text); return; }
    if (DESKTOP) { await agentSend(sess); return; }

    const msg = { id: ui.uid(), role: "assistant", content: "", streaming: true };
    sess.messages.push(msg);
    const el = appendAssistant(msg);
    setGenerating(true);

    code.controller = new AbortController();
    try {
      const payload = await buildPayload(sess);
      const via = LM.attach.describeReaders(userMsg, payload);
      if (via) el.before(sysLine(via));
      await LM.ai.stream({
        messages: payload,
        model: activeModelId(),
        thinking: settings().ai.thinking,
        temperature: settings().ai.temperature,
        maxTokens: LM.config.maxTokens,
        stream: true,
        /* questions before a job, a checklist for a long one (server/jobs.js) */
        jobs: !talk && (jobs || true),
        signal: code.controller.signal,
        onDelta: function (t) {
          if (!msg.content && msg.reasoning) {
            msg.thinkMs = Date.now() - (msg.thinkStart || Date.now());
          }
          msg.content += t;
          if (talk) talk.delta(t);
          schedule(el, msg);
        },
        onReason: function (t) {
          if (!msg.reasoning) msg.thinkStart = Date.now();
          msg.reasoning = (msg.reasoning || "") + t;
          schedule(el, msg);
        },
        onStatus: function (s) {
          if (s === "upstream_error") msg.upstreamError = true;
          if (s === "length") msg.cut = true;
        }
      });
      if (LM.account) LM.account.noteMessage(activeModelId());
      noteRequest(sess, activeModelId());
      msg.streaming = false;
      if (!msg.content && msg.upstreamError) {
        msg.error = {
          title: "The backend reported an error mid-request.",
          detail: "The AI provider failed while streaming. Try again."
        };
      } else if (!msg.content) {
        msg.error = { title: "Empty response", detail: "The model returned an empty response. Try again." };
      }
    } catch (err) {
      msg.streaming = false;
      if (err.name === "AbortError") {
        msg.stopped = true;
        if (!msg.content && !msg.reasoning) {
          msg.error = { title: "Interrupted", detail: "stopped before any output." };
        }
      } else {
        const d = err.luminaDescribe || LM.ai.describeError(err);
        msg.error = d.friendly;
      }
    } finally {
      code.controller = null;
      setGenerating(false);
      if (msg.reasoning && !msg.thinkMs) {
        msg.thinkMs = Date.now() - (msg.thinkStart || Date.now());
      }
      renderInto(el, msg);
      msg.createdAt = Date.now();
      save(sess);
      if (code.session === sess) { decorateTurns(); scrollBottom(); }
    }
  }

  /* desktop: the model works in steps, using tools (js/agent.js) */
  async function agentSend(sess) {
    if (!(LM.agent.info && LM.agent.info.cwd)) await LM.agent.refreshInfo();
    if (LM.agent.remote && !LM.agent.info.cwd) {
      sysLine("Lumina's computer isn't available: " + (LM.agent.infoError || "no answer"));
      return;
    }
    if (!LM.agent.info.cwd) {
      sysLine("Choose a project folder first — Lumina Code works inside it.");
      const d = await LM.agent.bridge.pickFolder();
      if (!d) { sysLine("No folder chosen. Type /folder when you're ready."); return; }
      await LM.agent.refreshInfo();
      sysLine("Project folder: " + d);
    }
    code.userStopped = false;
    setGenerating(true);
    try {
      await LM.agent.turn({
        sess: sess,
        output: els.output,
        input: els.input,
        appendAssistant: appendAssistant,
        schedule: schedule,
        renderInto: renderInto,
        save: save,
        model: activeModelId,
        settings: settings,
        onRequest: function (id) { noteRequest(sess, id); },
        setController: function (c) { code.controller = c; },
        stopped: function () { return code.userStopped; }
      });
    } catch (err) {
      const msg = err.agentMsg;
      if (msg) {
        if (err.name === "AbortError") {
          msg.stopped = true;
          msg.content = LM.agent.visible(msg.raw || "");
          if (!msg.content && !msg.reasoning) msg.error = { title: "Interrupted", detail: "stopped before any output." };
        } else {
          msg.error = (err.luminaDescribe || LM.ai.describeError(err)).friendly;
        }
        renderInto(err.agentEl, msg);
      } else {
        sysLine(cleanErr(err));
      }
    } finally {
      code.controller = null;
      setGenerating(false);
      const lastA = sess.messages.slice().reverse().find(function (m) { return m.role === "assistant"; });
      if (lastA && !lastA.createdAt) lastA.createdAt = Date.now();
      save(sess);
      if (code.session === sess) { decorateTurns(); scrollBottom(); }
      if (!(LM.device && LM.device.mobile)) els.input.focus();
    }
  }

  /* web: "Runs on: <your computer>" sends the prompt there (js/remote.js) */
  function remoteHooks(sess) {
    return {
      sess: sess, output: els.output, appendAssistant: appendAssistant, schedule: schedule,
      renderInto: renderInto, save: save, sysLine: sysLine
    };
  }
  async function remoteWatch(fn) {
    code.controller = new AbortController();
    code.remoteDetach = new AbortController();
    setGenerating(true);
    try { await fn(code.controller.signal, code.remoteDetach.signal); }
    catch (err) { sysLine(cleanErr(err)); }
    finally {
      code.controller = null;
      code.remoteDetach = null;
      setGenerating(false);
    }
  }
  async function remoteSend(sess, text) {
    if (!text) { sysLine("Your computer takes text prompts. Attached files stay in this browser."); return; }
    const last = sess.messages[sess.messages.length - 1];
    if (last && last.attachments && last.attachments.length) sysLine("Attached files stay in this browser. Your computer gets the text and works with the files in its folder.");
    await remoteWatch(function (signal, detach) {
      return LM.remotePC.run(Object.assign(remoteHooks(sess), {
        text: text, model: activeModelId(), mode: "ask", signal: signal, detach: detach
      }));
    });
    if (code.session === sess) { decorateTurns(); scrollBottom(); }
  }
  async function reattachRemote(sess) {
    if (!LM.remotePC || code.generating) return;
    let busy = false;
    try { busy = await LM.remotePC.pending(sess); } catch (e) { return; }
    if (!busy || code.session !== sess || code.generating) return;
    sess.messages = sess.messages.filter(function (m) { return !(m.remoteTask === sess.remote.taskId && m.detached); });
    replay();
    await remoteWatch(function (signal, detach) {
      return LM.remotePC.follow(Object.assign(remoteHooks(sess), { taskId: sess.remote.taskId, signal: signal, detach: detach }));
    });
    if (code.session === sess) { decorateTurns(); scrollBottom(); }
  }

  function stop() {
    code.userStopped = true;
    if (code.controller) code.controller.abort();
  }

  function setGenerating(on) {
    if (on && !code.generating) { genStart = Date.now(); genSess = code.session; }
    if (!on && code.generating && genSess) { statsOf(genSess).ms += Date.now() - genStart; genSess = null; }
    code.generating = on;
    if (code.skills) code.skills.render();
    els.term.classList.toggle("generating", on);
    els.hint.textContent = on ? "Esc to stop" : HINT;
    if (code.modelDD) code.modelDD.disable(on);
    els.clear.disabled = on;
    if (code.tray) code.tray.disable(on);
    refreshSend();
  }

  const HINT = "Enter to send · Shift+Enter for newline · / for commands";

  function canSend() {
    return !!(els.input.value.trim() || (code.tray && code.tray.count()));
  }

  function refreshSend() {
    const b = els.send;
    b.classList.toggle("stop", code.generating);
    b.disabled = !code.generating && !canSend();
    b.setAttribute("aria-label", code.generating ? "Stop response" : "Send");
    b.title = code.generating ? "Stop (Esc)" : "Send (Enter)";
    els.voice.disabled = code.generating;
  }

  function autosize() {
    /* an empty box stays one row even when the placeholder would wrap */
    els.input.style.height = "";
    if (els.input.value) {
      els.input.style.height = "auto";
      els.input.style.height = Math.min(els.input.scrollHeight, 200) + "px";
    }
  }

  function setInput(v) {
    els.input.value = v;
    autosize();
    refreshSend();
    updateCmds();
    const n = v.length;
    els.input.setSelectionRange(n, n);
  }

  function submit() {
    const text = els.input.value.trim();
    if ((!text && !code.tray.count()) || code.generating) return;
    setInput("");
    send(text);
  }

  /* ---------------- slash-command menu ---------------- */

  let cmdMatches = [];
  let cmdIdx = 0;

  function updateCmds() {
    const v = els.input.value;
    const m = /^\/(\S*)$/.exec(v);
    cmdMatches = m ? COMMANDS.filter(function (c) { return c.cmd.indexOf("/" + m[1].toLowerCase()) === 0; }) : [];
    /* plugin commands (desktop app), then skills; a built-in command wins a name clash */
    if (m && LM.plugins) {
      const pq = m[1].toLowerCase();
      LM.plugins.commands().forEach(function (c) {
        if (c.cmd.slice(1).indexOf(pq) !== 0 && c.name.indexOf(pq) !== 0) return;
        cmdMatches.push({ cmd: c.cmd, args: c.argumentHint, desc: "Plugin · " + c.description, run: false });
      });
    }
    if (m && LM.skills) {
      const q = m[1].toLowerCase();
      LM.skills.list().forEach(function (s) {
        if (s.id.indexOf(q) !== 0 || COMMANDS.some(function (c) { return c.cmd === "/" + s.id; })) return;
        cmdMatches.push({ cmd: "/" + s.id, args: "", desc: "Skill · " + (s.description || s.name), run: true });
      });
    }
    /* "/model " → offer model names */
    const mm = /^\/model\s+(\S*)$/i.exec(v);
    if (mm) {
      cmdMatches = Object.keys(models()).filter(function (k) {
        return k.indexOf(mm[1].toLowerCase()) === 0;
      }).map(function (k) {
        return { cmd: "/model " + k, args: "", desc: models()[k].name + (k === activeKey() ? " · current" : ""), run: true };
      });
    }
    if (!cmdMatches.length) { els.cmds.hidden = true; els.cmds.innerHTML = ""; return; }
    cmdIdx = Math.min(cmdIdx, cmdMatches.length - 1);
    els.cmds.innerHTML = cmdMatches.map(function (c, i) {
      return '<button type="button" role="option" tabindex="-1" class="term-cmd' + (i === cmdIdx ? " active" : "") +
        '" aria-selected="' + (i === cmdIdx) + '" data-i="' + i + '">' +
        '<span class="term-cmd-name">' + esc(c.cmd) + (c.args ? ' <i>' + esc(c.args) + "</i>" : "") + "</span>" +
        '<span class="term-cmd-desc">' + esc(c.desc) + "</span></button>";
    }).join("");
    els.cmds.hidden = false;
  }

  function pickCmd(i) {
    const c = cmdMatches[i];
    if (!c) return;
    if (c.run || !c.args) {
      setInput("");
      handleCommand(c.cmd);
    } else {
      setInput(c.cmd + " ");
    }
    els.input.focus();
  }

  /* ---------------- init ---------------- */

  function setVisible(v) {
    code.visible = v;
    if (v) {
      renderWelcome();
      if (DESKTOP) LM.agent.refreshInfo().then(function () { if (!code.session.messages.length) renderWelcome(); });
      refreshModel();
      scrollBottom();
      /* phones: no keyboard until the user taps the prompt */
      if (!(LM.device && LM.device.mobile)) setTimeout(function () { els.input.focus(); }, 50);
    }
  }

  function focusInput() { els.input.focus(); }
  code.openFiles = function () { if (code.tray) code.tray.open(); };

  function init() {
    loadAll();   /* first: the model picker below reads the session */
    els = {
      view: document.getElementById("view-code"),
      term: document.querySelector(".term"),
      output: document.getElementById("code-output"),
      input: document.getElementById("code-input"),
      hint: document.getElementById("code-hint"),
      send: document.getElementById("code-send"),
      voice: document.getElementById("code-voice"),
      clear: document.getElementById("code-clear"),
      cmds: document.getElementById("code-cmds"),
      tagline: document.getElementById("code-tagline"),
      modelMount: document.getElementById("code-model"),
      ctx: document.getElementById("code-ctx"),
      mode: document.getElementById("code-mode")
    };
    if (els.mode && DESKTOP) {
      els.mode.setAttribute("role", "button");
      els.mode.tabIndex = 0;
      els.mode.addEventListener("click", togglePerm);
      els.mode.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); togglePerm(); } });
    }
    if (LM.remotePC && LM.remotePC.available()) LM.remotePC.mount(document.getElementById("code-where"));
    const brandMark = document.getElementById("code-lumi");
    if (brandMark) brandMark.innerHTML = lumi("lumi-sm");

    code.modelDD = ui.modelPicker(els.modelMount, {
      className: "mp-term",
      direction: "up",
      models: function () {
        return Object.keys(models()).map(function (k) {
          return { value: k, label: models()[k].name, desc: models()[k].desc, cost: LM.plans.costOf(models()[k].id) };
        });
      },
      getModel: activeKey,
      context: function () { return code.contextEstimate(); },
      onModel: function (k) { setModel(k, true); },
      getEffort: function () { return settings().ai.thinking || LM.config.defaults.thinking; },
      onEffort: function (k) { LM.storage.updateSection("ai", { thinking: k }); }
    });

    code.ring = LM.sidepane.ring(els.ctx, {
      host: els.ctx.parentElement, tools: "Tools",
      estimate: function () { return code.session && code.session.messages.length ? code.contextEstimate() : null; },
      compact: function () { compactSession(code.session, {}); }, busy: function () { return code.generating; }
    });

    code.skills = LM.skillsUI.create({
      section: "code",
      mount: document.getElementById("code-attach"),
      input: els.input,
      chip: document.getElementById("code-skill-chip"),
      busy: function () { return code.generating; }
    });
    code.tray = LM.attach.create({
      mount: document.getElementById("code-attach"),
      tray: document.getElementById("code-attach-tray"),
      input: els.input,
      dropZone: document.getElementById("code-term"),
      onChange: function () { refreshSend(); },
      extras: [code.skills.extra]
    });
    els.output.addEventListener("click", onOutputClick);
    els.output.addEventListener("click", function (e) {
      const b = e.target.closest("[data-att-open]");
      if (!b) return;
      const m = code.session.messages.find(function (x) { return x.id === b.dataset.msg; });
      LM.attach.openViewer(m && (m.attachments || []).find(function (a) { return a.id === b.dataset.attOpen; }));
    });

    rememberPrompts();
    refreshModel();
    if (DESKTOP) LM.agent.refreshInfo().then(function () { if (!code.session.messages.length) renderWelcome(); });
    if (narrow.addEventListener) narrow.addEventListener("change", refreshModel);
    replay();
    reattachRemote(code.session);   /* work on your computer that was still running */

    els.send.addEventListener("click", function () {
      if (code.generating) stop();
      else submit();
    });

    /* Esc pressed anywhere while Lumina is out of the way during screen control */
    if (DESKTOP && LM.agent.bridge && LM.agent.bridge.onComputerStop) {
      LM.agent.bridge.onComputerStop(function () { if (code.generating) stop(); });
    }

    if (LM.voice && LM.voice.available()) {
      els.voice.innerHTML = LM.voice.icon;
      els.voice.hidden = false;
      els.voice.addEventListener("click", startTalk);
    }

    els.clear.addEventListener("click", function () { handleCommand("/clear"); els.input.focus(); });
    initScreen();

    els.input.addEventListener("input", function () {
      code.histIdx = -1;
      cmdIdx = 0;
      autosize();
      refreshSend();
      updateCmds();
    });

    els.cmds.addEventListener("mousedown", function (e) { e.preventDefault(); });
    els.cmds.addEventListener("click", function (e) {
      const b = e.target.closest(".term-cmd");
      if (b) pickCmd(Number(b.dataset.i));
    });

    els.input.addEventListener("blur", function () {
      setTimeout(function () { els.cmds.hidden = true; }, 120);
    });
    els.input.addEventListener("focus", updateCmds);

    els.input.addEventListener("keydown", function (e) {
      if (DESKTOP && e.key === "Tab" && e.shiftKey) {
        e.preventDefault();
        LM.agent.cycleMode();
        refreshMode();
        return;
      }
      const menuOpen = !els.cmds.hidden && cmdMatches.length;
      if (menuOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const n = cmdMatches.length;
        cmdIdx = (cmdIdx + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        updateCmds();
        return;
      }
      if (menuOpen && e.key === "Tab") {
        e.preventDefault();
        const c = cmdMatches[cmdIdx];
        setInput(c.cmd + (c.args || /^\/model$/.test(c.cmd) ? " " : ""));
        return;
      }
      if (menuOpen && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        els.cmds.hidden = true;
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        /* Enter on a partially typed command completes the highlighted one */
        if (menuOpen && els.input.value.trim() !== cmdMatches[cmdIdx].cmd) {
          pickCmd(cmdIdx);
          return;
        }
        submit();
        return;
      }
      /* history recall only when the caret is on the first / last line */
      const v = els.input.value;
      const pos = els.input.selectionStart;
      if (e.key === "ArrowUp" && code.history.length && v.lastIndexOf("\n", pos - 1) === -1 &&
          (code.histIdx >= 0 || !v)) {
        e.preventDefault();
        code.histIdx = code.histIdx < 0
          ? code.history.length - 1
          : Math.max(0, code.histIdx - 1);
        setInput(code.history[code.histIdx]);
      } else if (e.key === "ArrowDown" && code.histIdx >= 0 && v.indexOf("\n", pos) === -1) {
        e.preventDefault();
        const next = Math.min(code.history.length, code.histIdx + 1);
        setInput(next >= code.history.length ? "" : code.history[next]);
        code.histIdx = next >= code.history.length ? -1 : next;
      }
    });

    /* esc interrupts generation while the terminal is visible */
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && code.visible && code.editing && !code.generating && !e.defaultPrevented) {
        cancelEditing();
        setInput("");
        return;
      }
      if (e.key === "Escape" && code.visible && code.generating && !e.defaultPrevented) {
        e.preventDefault();
        stop();
      }
    });
  }

  code.init = init;
  code.setVisible = setVisible;
  code.focusInput = focusInput;
  /* put a task in the box without sending it (used by Settings → Connectors) */
  code.prefill = function (text) { if (els && els.input) { setInput(String(text || "")); focusInput(); } };
  code.stop = stop;

  LM.code = code;
})();
