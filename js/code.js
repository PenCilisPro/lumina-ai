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
  const MAX_MESSAGES = 60;    // per session, as before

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
    { cmd: "/help", args: "", desc: "Show commands and shortcuts" }
  ];

  function models() { return LM.config.codeModels; }
  function activeKey() {
    const k = settings().code.model;
    return Object.prototype.hasOwnProperty.call(models(), k) ? k : Object.keys(models())[0];
  }
  function activeModel() { return models()[activeKey()]; }
  function activeModelId() { return activeModel().id; }
  function activeModelName() { return activeModel().name; }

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
      localStorage.setItem(K_SESSIONS, JSON.stringify(sessions));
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
    const first = s.messages.find(function (m) { return m.role === "user"; });
    if (!first) return "New session";
    const text = first.content || (first.attachments && first.attachments[0] && first.attachments[0].name) || "";
    return text ? LM.markdown.titleFrom(text, 48) : "New session";
  }

  function rememberPrompts() {
    code.history = code.session.messages
      .filter(function (m) { return m.role === "user"; })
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
      if (m.role === "user") appendUser(m.content, m);
      else if (m.role === "assistant") appendAssistant(m);
    });
    renderWelcome();
    refreshContext();
    scrollBottom();
  }

  function show(s) {
    /* a reply still streaming keeps going into its own session */
    if (code.generating) stop();
    code.session = s;
    code.histIdx = -1;
    rememberPrompts();
    persistAll();
    replay();
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
    if (LM.app && LM.app.closeDrawer) LM.app.closeDrawer();
    if (code.visible && !(LM.device && LM.device.mobile)) els.input.focus();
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
    div.innerHTML =
      '<span class="term-prompt">❯</span>' +
      '<span class="term-user-text">' + esc(text || "") +
        (msg && msg.attachments ? LM.attach.renderInMessage(msg) : "") +
      "</span>";
    els.output.appendChild(div);
    scrollBottom();
    return div;
  }

  function appendAssistant(msg) {
    const div = document.createElement("div");
    div.className = "term-msg";
    div.innerHTML = '<div class="term-msg-content"></div>';
    els.output.appendChild(div);
    renderInto(div, msg);
    scrollBottom();
    return div;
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
      html += LM.markdown.render(msg.content);
      if (msg.streaming) html += '<span class="stream-cursor" aria-hidden="true"></span>';
    }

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
    scrollBottom();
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

  function renderWelcome() {
    if (code.session.messages.length) return;
    els.output.innerHTML =
      '<div class="term-welcome">' +
        '<div class="term-welcome-title">✻ Welcome to Lumina Code</div>' +
        '<div class="term-welcome-sub">Your agentic coding assistant — build, debug, refactor, explain.</div>' +
        '<div class="term-welcome-sub">Type <b>/</b> for commands · switch models from the status bar below.</div>' +
      "</div>";
  }

  code.contextEstimate = function () {
    return LM.context.estimate(code.session.messages, activeModelId());
  };

  /* status bar: "≈3% context", the way a terminal agent shows it */
  function refreshContext() {
    if (!els.ctx) return;
    const c = code.contextEstimate();
    els.ctx.textContent = c.tokens ? "≈" + LM.context.fmtPct(c.pct) + " context" : "";
    els.ctx.title = c.tokens
      ? "About " + LM.context.fmtTokens(c.tokens) + " of " + LM.context.fmtTokens(c.window) + " tokens" +
        (c.dropped ? " · oldest " + c.dropped + " messages no longer sent" : "")
      : "";
  }

  function refreshModel() {
    refreshContext();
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
    } else {
      sysLine("Unknown command " + cmd + " — try /help");
    }
  }

  function buildPayload(sess) {
    const cap = LM.config.contextMessages || 30;
    return LM.attach.buildMessages(sess.messages
      .filter(function (m) {
        return !m.error && ((typeof m.content === "string" && m.content.trim() !== "") ||
          (m.attachments && m.attachments.length));
      })
      .slice(-cap));
  }

  async function send(text) {
    if (code.generating) return;

    if (text.charAt(0) === "/") { handleCommand(text); return; }
    if (code.tray.busy()) { sysLine("Still reading your files — one moment."); return; }

    if (text) code.history.push(text);
    code.histIdx = -1;
    const sess = code.session;
    const userMsg = { id: ui.uid(), role: "user", content: text };
    const atts = await code.tray.take();
    if (atts.length) userMsg.attachments = atts;
    sess.messages.push(userMsg);
    appendUser(text, userMsg);
    save(sess);

    const msg = { role: "assistant", content: "", streaming: true };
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
        signal: code.controller.signal,
        onDelta: function (t) {
          if (!msg.content && msg.reasoning) {
            msg.thinkMs = Date.now() - (msg.thinkStart || Date.now());
          }
          msg.content += t;
          schedule(el, msg);
        },
        onReason: function (t) {
          if (!msg.reasoning) msg.thinkStart = Date.now();
          msg.reasoning = (msg.reasoning || "") + t;
          schedule(el, msg);
        },
        onStatus: function (s) {
          if (s === "upstream_error") msg.upstreamError = true;
        }
      });
      if (LM.account) LM.account.noteMessage(activeModelId());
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
      save(sess);
      if (code.session === sess) scrollBottom();
    }
  }

  function stop() {
    if (code.controller) code.controller.abort();
  }

  function setGenerating(on) {
    code.generating = on;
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
      clear: document.getElementById("code-clear"),
      cmds: document.getElementById("code-cmds"),
      tagline: document.getElementById("code-tagline"),
      modelMount: document.getElementById("code-model"),
      ctx: document.getElementById("code-ctx")
    };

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

    code.tray = LM.attach.create({
      mount: document.getElementById("code-attach"),
      tray: document.getElementById("code-attach-tray"),
      input: els.input,
      dropZone: document.getElementById("code-term"),
      onChange: function () { refreshSend(); }
    });
    els.output.addEventListener("click", function (e) {
      const b = e.target.closest("[data-att-open]");
      if (!b) return;
      const m = code.session.messages.find(function (x) { return x.id === b.dataset.msg; });
      LM.attach.openViewer(m && (m.attachments || []).find(function (a) { return a.id === b.dataset.attOpen; }));
    });

    rememberPrompts();
    refreshModel();
    if (narrow.addEventListener) narrow.addEventListener("change", refreshModel);
    replay();

    els.send.addEventListener("click", function () {
      if (code.generating) stop();
      else submit();
    });

    els.clear.addEventListener("click", function () { handleCommand("/clear"); els.input.focus(); });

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
      if (e.key === "Escape" && code.visible && code.generating && !e.defaultPrevented) {
        e.preventDefault();
        stop();
      }
    });
  }

  code.init = init;
  code.setVisible = setVisible;
  code.focusInput = focusInput;
  code.stop = stop;

  LM.code = code;
})();
